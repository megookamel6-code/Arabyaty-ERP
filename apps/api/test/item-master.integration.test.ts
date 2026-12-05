import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import pg from 'pg';

const enabled=process.env.RUN_ITEM_MASTER_INTEGRATION==='1';
test('item master acceptance runs only against isolated arabyaty_test', {skip:!enabled}, async()=>{
  const appUrl=new URL(process.env.DATABASE_URL||'postgres://arabyaty_test_app@127.0.0.1:55432/arabyaty_test');
  const adminUrl=new URL(process.env.TEST_ADMIN_DATABASE_URL||'postgres://arabyaty_test_admin@127.0.0.1:55432/arabyaty_test');
  for(const url of [appUrl,adminUrl]){assert.equal(url.pathname,'/arabyaty_test');assert.ok(['127.0.0.1','localhost'].includes(url.hostname));assert.equal(url.port,'55432');}
  process.env.DATABASE_URL=appUrl.toString();process.env.DATABASE_SSL='false';process.env.JWT_SECRET=randomBytes(48).toString('base64url');process.env.JWT_EXPIRES_IN='30m';
  const {Pool}=pg;const adminDb=new Pool({connectionString:adminUrl.toString()});
  let server:any;let apiPool:pg.Pool|undefined;let marker='';const testEmails:string[]=[];const fixtureCategoryIds:string[]=[];const fixtureProductIds:string[]=[];
  try{
    marker=randomBytes(7).toString('hex');const password=`${randomBytes(36).toString('base64url')}Aa7!`;const email=`item-master-${marker}@test.invalid`;testEmails.push(email);
    const hash=await bcrypt.hash(password,10);const user=await adminDb.query(`INSERT INTO users(full_name,email,password_hash,role) VALUES($1,$2,$3,'admin') RETURNING id`,[`Item Master Test ${marker}`,email,hash]);
    await adminDb.query(`INSERT INTO user_roles(user_id,role_id) SELECT $1,id FROM roles WHERE code='super_admin'`,[user.rows[0].id]);
    const limitedPassword=`${randomBytes(36).toString('base64url')}Bb8!`;const limitedEmail=`item-limited-${marker}@test.invalid`;testEmails.push(limitedEmail);
    const limited=await adminDb.query(`INSERT INTO users(full_name,email,password_hash,role) VALUES($1,$2,$3,'admin') RETURNING id`,[`Limited Item Test ${marker}`,limitedEmail,await bcrypt.hash(limitedPassword,10)]);
    await adminDb.query(`INSERT INTO user_roles(user_id,role_id) SELECT $1,id FROM roles WHERE code='admin'`,[limited.rows[0].id]);
    const {app}=await import('../src/app.js');const db=await import('../src/db/pool.js');apiPool=db.pool;
    server=app.listen(0);await new Promise<void>(resolve=>server.once('listening',resolve));const origin=`http://127.0.0.1:${server.address().port}`;
    const api=async(path:string,token='',method='GET',body?:unknown)=>{const response=await fetch(`${origin}/api${path}`,{method,headers:{...(body===undefined?{}:{'Content-Type':'application/json'}),...(token?{Authorization:`Bearer ${token}`}:{})},body:body===undefined?undefined:JSON.stringify(body)});return{status:response.status,data:await response.json() as any};};
    const login=async(whoEmail:string,whoPassword:string)=>{const r=await api('/auth/login','', 'POST',{email:whoEmail,password:whoPassword});assert.equal(r.status,200,JSON.stringify(r.data));return r.data.token as string;};
    const adminToken=await login(email,password);const limitedToken=await login(limitedEmail,limitedPassword);
    const limitedIdentity=await api('/auth/me',limitedToken);assert.equal(limitedIdentity.status,200);assert.equal(limitedIdentity.data.permissions.some((p:any)=>p.code==='products.change_code'),false,'legacy admin must not receive code-change privilege by default');

    const root=await api('/item-categories',adminToken,'POST',{code:`T-${marker}-ROOT`,nameAr:`مجموعة اختبار ${marker}`,codePrefix:`T${marker.slice(0,4)}`});assert.equal(root.status,201,JSON.stringify(root.data));fixtureCategoryIds.push(root.data.id);
    const child=await api('/item-categories',adminToken,'POST',{code:`T-${marker}-CHILD`,nameAr:`فرعية ${marker}`,parentId:root.data.id});assert.equal(child.status,201,JSON.stringify(child.data));fixtureCategoryIds.push(child.data.id);
    const cycle=await api(`/item-categories/${root.data.id}`,adminToken,'PUT',{code:root.data.code,nameAr:root.data.name_ar,parentId:child.data.id,active:true});assert.equal(cycle.status,400,'category cycle must be rejected');

    const base={name:`صنف اختبار ${marker}`,nameEn:`Test item ${marker}`,description:'integration fixture',categoryId:child.data.id,feedType:'علف اختبار',sackWeightKg:37.525,sellBySack:true,sellByTon:true,unitPrice:123.4567,generateBarcode:true};
    for(const sackWeightKg of [0,-1]){const invalid=await api('/products',adminToken,'POST',{...base,sackWeightKg,generateBarcode:false});assert.equal(invalid.status,400);assert.equal(invalid.data.details.find((x:any)=>x.field==='sackWeightKg')?.message,'يجب أن يكون وزن الشيكارة أكبر من صفر');}
    const created=await Promise.all(Array.from({length:10},()=>api('/products',adminToken,'POST',base)));
    assert.ok(created.every(r=>r.status===201),`concurrent item creates: ${created.filter(r=>r.status!==201).map(r=>JSON.stringify(r.data)).join('; ')}`);
    fixtureProductIds.push(...created.map(r=>r.data.id));
    const codes=created.map(r=>r.data.product_code);assert.equal(new Set(codes).size,10,'sequential item codes must be unique under concurrency');
    const product=created[0].data;assert.equal(product.category_id,child.data.id);assert.ok(product.barcode);const units=await adminDb.query('SELECT unit_code,conversion_to_kg FROM product_units WHERE product_id=$1',[product.id]);assert.equal(Number(units.rows.find(x=>x.unit_code==='sack').conversion_to_kg),37.525);assert.equal(Number(units.rows.find(x=>x.unit_code==='ton').conversion_to_kg),1000);
    const duplicateBarcode=await api('/products',adminToken,'POST',{...base,name:`Duplicate barcode ${marker}`,generateBarcode:false,barcode:product.barcode});assert.equal(duplicateBarcode.status,409,'duplicate barcodes must be rejected');
    const noCodeGrant=await api('/products',limitedToken,'POST',{...base,name:`No override ${marker}`,productCode:`MANUAL-${marker}`,generateBarcode:false});assert.equal(noCodeGrant.status,403,'manual code assignment requires explicit privilege');
    const barcodeSearch=await api(`/products?q=${encodeURIComponent(product.barcode)}&pageSize=10`,adminToken);assert.equal(barcodeSearch.status,200);assert.ok(barcodeSearch.data.items.some((p:any)=>p.id===product.id));
    const paged=await api('/products?page=1&pageSize=2&sort=product_code&direction=desc',adminToken);assert.equal(paged.status,200);assert.equal(paged.data.items.length,2);assert.ok(paged.data.pageCount>=1);

    const customer=await adminDb.query(`INSERT INTO customers(name,phone,address) VALUES($1,$2,'test address') RETURNING id`,[`Item customer ${marker}`,`+2010${String(Math.floor(Math.random()*1e8)).padStart(8,'0')}`]);
    const order=await api('/orders',adminToken,'POST',{customerId:customer.rows[0].id,deliveryAddress:'test delivery address',items:[{productId:product.id,quantity:2,unit:'sack'}]});assert.equal(order.status,201,JSON.stringify(order.data));
    const snapshotBefore=await adminDb.query('SELECT product_name,product_code_snapshot,description_snapshot,sack_weight_kg_snapshot,unit_price FROM order_items WHERE order_id=$1',[order.data.id]);assert.equal(snapshotBefore.rowCount,1);
    const edit=await api(`/products/${product.id}`,adminToken,'PUT',{name:`Updated ${marker}`,nameEn:'Updated test item',productCode:`MANUAL-${marker}`,codeChangeReason:'Acceptance test of privileged code change',description:'changed description',imageUrl:'',barcode:product.barcode,categoryId:child.data.id,feedType:'علف اختبار',sackWeightKg:40,sellBySack:true,sellByTon:true,unitPrice:200,reorderLevel:12,netWeightKg:36,grossWeightKg:38,notes:'updated',active:true});assert.equal(edit.status,200,JSON.stringify(edit.data));assert.equal(edit.data.product_code,`MANUAL-${marker}`);
    const snapshotAfter=await adminDb.query('SELECT product_name,product_code_snapshot,description_snapshot,sack_weight_kg_snapshot,unit_price FROM order_items WHERE order_id=$1',[order.data.id]);assert.deepEqual(snapshotAfter.rows,snapshotBefore.rows,'editing product must not mutate historical order snapshots');
    const futureDate=(await adminDb.query("SELECT to_char(CURRENT_DATE+1,'YYYY-MM-DD') d")).rows[0].d as string;
    const futurePrice=await api(`/products/${product.id}`,adminToken,'PUT',{name:`Updated ${marker}`,nameEn:'Updated test item',productCode:`MANUAL-${marker}`,codeChangeReason:'Acceptance test of privileged code change',description:'changed description',imageUrl:'',barcode:product.barcode,categoryId:child.data.id,feedType:'علف اختبار',sackWeightKg:40,sellBySack:true,sellByTon:true,unitPrice:250,validFrom:futureDate,reorderLevel:12,netWeightKg:36,grossWeightKg:38,notes:'updated',active:true});assert.equal(futurePrice.status,200,JSON.stringify(futurePrice.data));assert.equal(Number(futurePrice.data.unit_price),200,'future effective price must not replace current fallback early');
    const adminList=await api(`/products?q=${encodeURIComponent(`MANUAL-${marker}`)}`,adminToken);assert.equal(Number(adminList.data.items[0].effective_unit_price),200,'admin catalog should show the price effective today');
    const currentOrder=await api('/orders',adminToken,'POST',{customerId:customer.rows[0].id,deliveryAddress:'test delivery address',items:[{productId:product.id,quantity:1,unit:'sack'}]});assert.equal(currentOrder.status,201);assert.equal(Number(currentOrder.data.total_amount),200,'orders must select price effective today, not a future price');
    const fractionalSack=await api('/catalog/quote','', 'POST',{items:[{productId:product.id,quantity:1.5,unit:'sack'}]});assert.equal(fractionalSack.status,400,'fractional sack quantities must be rejected by quote API');
    const catalog=await api('/catalog');assert.equal(catalog.status,200);assert.ok(catalog.data.some((p:any)=>p.id===product.id),'customer catalog should expose active items');
    const customerEmail=`item-customer-${marker}@test.invalid`;testEmails.push(customerEmail);const customerPassword=`${randomBytes(36).toString('base64url')}Cc9!`;const registered=await api('/auth/customer/register','', 'POST',{name:`Portal customer ${marker}`,phone:`+2012${String(Math.floor(Math.random()*1e8)).padStart(8,'0')}`,email:customerEmail,password:customerPassword});assert.equal(registered.status,201,JSON.stringify(registered.data));const customerToken=await login(customerEmail,customerPassword);const customerCatalog=await api('/customer/catalog',customerToken);assert.equal(customerCatalog.status,200);assert.ok(customerCatalog.data.some((p:any)=>p.id===product.id),'registered customer portal should still receive active catalog items');
    const guest=await api('/orders/guest','', 'POST',{name:`Guest ${marker}`,phone:`+2011${String(Math.floor(Math.random()*1e8)).padStart(8,'0')}`,deliveryAddress:'synthetic guest delivery',items:[{productId:product.id,quantity:1,unit:'sack'}]});assert.equal(guest.status,201,JSON.stringify(guest.data));
    const distribution=await api('/distribution',adminToken);assert.equal(distribution.status,200,'distribution listing should remain available');
    const archived=await api(`/products/${product.id}/archive`,adminToken,'PATCH',{reason:'acceptance test'});assert.equal(archived.status,200);
    const rejectedOrder=await api('/orders',adminToken,'POST',{customerId:customer.rows[0].id,deliveryAddress:'test delivery address',items:[{productId:product.id,quantity:1,unit:'sack'}]});assert.equal(rejectedOrder.status,400,'archived products must not enter new orders');
    const catalogAfterArchive=await api('/catalog');assert.ok(!catalogAfterArchive.data.some((p:any)=>p.id===product.id),'archived items should disappear from current customer catalog');
    const archivedCategory=await api(`/item-categories/${child.data.id}`,adminToken,'PUT',{code:child.data.code,nameAr:child.data.name_ar,parentId:root.data.id,active:false});assert.equal(archivedCategory.status,200,'categories used by products are archived rather than deleted');
    const audit=await api('/audit?module=products&limit=200',adminToken);assert.equal(audit.status,200);const actions=audit.data.filter((x:any)=>x.record_id===product.id).map((x:any)=>x.action);assert.ok(actions.includes('create'));assert.ok(actions.includes('update'));assert.ok(actions.includes('change_code'));assert.ok(actions.includes('archive'));
    assert.ok(codes.every(c=>/^T[0-9a-f]{4}-\d{6}$/.test(c)),'category prefix and padded global sequence should be used');
  }finally{if(server)await new Promise<void>(resolve=>server.close(()=>resolve()));if(apiPool)await apiPool.end();if(testEmails.length)await adminDb.query('UPDATE users SET active=false,token_version=token_version+1 WHERE email=ANY($1::text[])',[testEmails]);if(fixtureProductIds.length)await adminDb.query('UPDATE products SET active=false,updated_at=now() WHERE id=ANY($1::uuid[])',[fixtureProductIds]);if(fixtureCategoryIds.length)await adminDb.query('UPDATE item_categories SET active=false,updated_at=now() WHERE id=ANY($1::uuid[])',[fixtureCategoryIds]);await adminDb.end();}
});
