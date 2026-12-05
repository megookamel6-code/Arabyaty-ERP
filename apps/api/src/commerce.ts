import type { PoolClient } from 'pg';

export type SellUnit = 'sack' | 'ton';
export type OrderLineInput = { productId: string; quantity: number; unit: SellUnit };

export function calculatePhysicalQuantity(quantity: number, unit: SellUnit, sackWeightKg: number) {
  if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(sackWeightKg) || sackWeightKg <= 0) {
    throw new RangeError('كمية أو وزن غير صالح');
  }
  if (unit === 'sack' && !Number.isInteger(quantity)) throw new RangeError('كمية الشكاير يجب أن تكون عددًا صحيحًا');
  if (unit === 'ton' && Math.round(quantity * 1000) !== quantity * 1000) throw new RangeError('كمية الأطنان تقبل دقة كيلوجرام واحد');
  const weightKg = unit === 'sack' ? quantity * sackWeightKg : quantity * 1000;
  return { weightKg, sackEquivalent: weightKg / sackWeightKg };
}

export async function priceOrderLines(client: PoolClient, customerId: string | null, lines: OrderLineInput[]) {
  const resolved: Array<{ productId: string; product: any; quantity: number; unit: SellUnit; price: string; weightKg: number; sackEquivalent: number; priceListId: string | null; priceTierId: string | null }> = [];
  for (const line of lines) {
    const productResult = await client.query(`SELECT p.id,p.name,p.product_code,p.description,p.sack_weight_kg,p.unit_price,p.sell_by_sack,p.sell_by_ton,
      COALESCE((SELECT b.unit_price FROM product_base_prices b WHERE b.product_id=p.id AND b.unit='sack' AND CURRENT_DATE>=b.valid_from AND (b.valid_to IS NULL OR CURRENT_DATE<=b.valid_to) ORDER BY b.valid_from DESC LIMIT 1),p.unit_price) effective_sack_price,
      COALESCE((SELECT b.unit_price FROM product_base_prices b WHERE b.product_id=p.id AND b.unit='ton' AND CURRENT_DATE>=b.valid_from AND (b.valid_to IS NULL OR CURRENT_DATE<=b.valid_to) ORDER BY b.valid_from DESC LIMIT 1),round(p.unit_price*1000/p.sack_weight_kg,4)) effective_ton_price
      FROM products p WHERE p.id=$1 AND p.active=true FOR SHARE`, [line.productId]);
    if (!productResult.rowCount) throw Object.assign(new Error('أحد المنتجات غير متاح'), { status: 400 });
    const product = productResult.rows[0];
    if ((line.unit === 'sack' && !product.sell_by_sack) || (line.unit === 'ton' && !product.sell_by_ton)) throw Object.assign(new Error('وحدة البيع غير متاحة لهذا المنتج'), { status: 400 });
    const physical = calculatePhysicalQuantity(line.quantity,line.unit,Number(product.sack_weight_kg));
    let tierPrice: string | null = null;
    let priceListId: string | null = null;
    let priceTierId: string | null = null;
    if (customerId) {
      const tier = await client.query(`SELECT t.id tier_id,t.price_list_id,t.unit_price FROM customer_price_tiers t JOIN customer_price_lists l ON l.id=t.price_list_id WHERE l.customer_id=$1 AND l.active=true AND CURRENT_DATE>=l.valid_from AND (l.valid_to IS NULL OR CURRENT_DATE<=l.valid_to) AND t.product_id=$2 AND t.unit=$3 AND $4::numeric>=t.min_quantity AND (t.max_quantity IS NULL OR $4::numeric<=t.max_quantity) ORDER BY l.valid_from DESC LIMIT 1`, [customerId,line.productId,line.unit,line.quantity]);
      tierPrice = tier.rows[0]?.unit_price ?? null;
      priceListId = tier.rows[0]?.price_list_id ?? null;
      priceTierId = tier.rows[0]?.tier_id ?? null;
    }
    const base = tierPrice ?? String(line.unit === 'sack' ? product.effective_sack_price : product.effective_ton_price);
    resolved.push({ productId:line.productId,product,quantity:line.quantity,unit:line.unit,price:base,weightKg:physical.weightKg,sackEquivalent:physical.sackEquivalent,priceListId,priceTierId });
  }
  return resolved;
}

export async function createOrder(client: PoolClient, input: {
  customerId: string | null;
  guest?: { name: string; phone: string; email?: string };
  deliveryAddress: string;
  notes?: string;
  createdBy: string | null;
  lines: OrderLineInput[];
  trackingTokenHash?: string;
  branchId?: string | null;
}) {
  const resolved = await priceOrderLines(client,input.customerId,input.lines);
  const customerBranch=input.branchId===undefined&&input.customerId
    ? (await client.query(`SELECT branch_id FROM customers WHERE id=$1`,[input.customerId])).rows[0]?.branch_id??null
    : input.branchId??null;
  const orderResult = await client.query(`INSERT INTO orders(customer_id,guest_name,guest_phone,guest_email,delivery_address,notes,created_by,tracking_token_hash,status,preliminary_quote,branch_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'new',true,$9) RETURNING id,order_number,created_at,status`,[input.customerId,input.guest?.name??null,input.guest?.phone??null,input.guest?.email??null,input.deliveryAddress,input.notes??null,input.createdBy,input.trackingTokenHash??null,customerBranch]);
  const order=orderResult.rows[0];
  for(const line of resolved) await client.query(`INSERT INTO order_items(order_id,product_id,product_name,quantity,unit_price,unit,weight_kg,sack_equivalent,product_code_snapshot,description_snapshot,sack_weight_kg_snapshot,price_list_id,price_tier_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,[order.id,line.productId,line.product.name,line.quantity,line.price,line.unit,line.weightKg,line.sackEquivalent,line.product.product_code,line.product.description??'',line.product.sack_weight_kg,line.priceListId,line.priceTierId]);
  const totals=await client.query(`SELECT COALESCE(sum(line_total),0) subtotal,COALESCE(sum(weight_kg),0) total_weight_kg FROM order_items WHERE order_id=$1`,[order.id]);
  await client.query(`UPDATE orders SET subtotal=$1,total_amount=$1 WHERE id=$2`,[totals.rows[0].subtotal,order.id]);
  await client.query(`INSERT INTO order_events(order_id,actor_user_id,event_type,to_status,note,metadata) VALUES($1,$2,'created','new',$3,$4)`,[order.id,input.createdBy,input.customerId?'طلب من حساب عميل':'طلب سريع',JSON.stringify({totalWeightKg:totals.rows[0].total_weight_kg})]);
  return { ...order,subtotal:totals.rows[0].subtotal,total_amount:totals.rows[0].subtotal,total_weight_kg:totals.rows[0].total_weight_kg,items:resolved.map(line=>({product_id:line.productId,product_name:line.product.name,product_code:line.product.product_code,description:line.product.description,sack_weight_kg:Number(line.product.sack_weight_kg),quantity:line.quantity,unit:line.unit,unit_price:line.price,weight_kg:line.weightKg,sack_equivalent:line.sackEquivalent})) };
}
