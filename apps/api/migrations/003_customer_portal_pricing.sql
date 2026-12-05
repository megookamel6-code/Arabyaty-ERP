ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'customer';
ALTER TABLE users ALTER COLUMN email DROP NOT NULL;

ALTER TABLE customers ADD COLUMN user_id UUID UNIQUE REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE customers ADD COLUMN business_name TEXT;
ALTER TABLE customers ADD COLUMN tax_number TEXT;
CREATE UNIQUE INDEX customers_registered_phone_unique ON customers(phone) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX users_email_unique_present ON users(email) WHERE email IS NOT NULL;

CREATE TABLE customer_addresses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  label TEXT NOT NULL DEFAULT 'عنوان التوصيل',
  recipient_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  address TEXT NOT NULL,
  city TEXT,
  area TEXT,
  notes TEXT,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX customer_addresses_customer_idx ON customer_addresses(customer_id, is_default DESC);
INSERT INTO customer_addresses(customer_id,label,recipient_name,phone,address,is_default)
SELECT id,'العنوان الأساسي',name,phone,address,TRUE FROM customers WHERE address IS NOT NULL AND address<>'';

ALTER TABLE products ADD COLUMN product_code TEXT;
UPDATE products SET product_code='SKU-'||upper(substr(replace(id::text,'-',''),1,10)) WHERE product_code IS NULL;
ALTER TABLE products ALTER COLUMN product_code SET NOT NULL;
ALTER TABLE products ADD CONSTRAINT products_product_code_unique UNIQUE(product_code);
ALTER TABLE products ADD COLUMN description TEXT;
ALTER TABLE products ADD COLUMN image_url TEXT;
ALTER TABLE products ADD COLUMN category TEXT NOT NULL DEFAULT 'أعلاف';
ALTER TABLE products ADD COLUMN sell_by_sack BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE products ADD COLUMN sell_by_ton BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE products ALTER COLUMN unit_price TYPE NUMERIC(14,4);
ALTER TABLE products ADD CONSTRAINT products_has_unit CHECK (sell_by_sack OR sell_by_ton);

ALTER TABLE orders ALTER COLUMN customer_id DROP NOT NULL;
ALTER TABLE orders DROP CONSTRAINT orders_status_check;
ALTER TABLE orders ADD CONSTRAINT orders_status_check CHECK (status IN ('new','review','awaiting_customer_price','approved','preparing','ready_for_delivery','assigned','out_for_delivery','delivered','cancelled'));
ALTER TABLE orders ADD COLUMN guest_name TEXT;
ALTER TABLE orders ADD COLUMN guest_phone TEXT;
ALTER TABLE orders ADD COLUMN guest_email TEXT;
ALTER TABLE orders ADD COLUMN tracking_token_hash TEXT UNIQUE;
ALTER TABLE orders ADD COLUMN subtotal NUMERIC(14,2) NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN discount_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (discount_amount>=0);
ALTER TABLE orders ADD COLUMN preliminary_quote BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE orders ADD COLUMN approved_by UUID REFERENCES users(id);
ALTER TABLE orders ADD COLUMN approved_at TIMESTAMPTZ;
ALTER TABLE orders ADD COLUMN customer_price_confirmed_at TIMESTAMPTZ;
ALTER TABLE orders ADD COLUMN reviewed_at TIMESTAMPTZ;
ALTER TABLE orders ADD COLUMN public_track_enabled BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE order_items ADD COLUMN unit TEXT NOT NULL DEFAULT 'sack' CHECK (unit IN ('sack','ton'));
ALTER TABLE order_items ADD COLUMN weight_kg NUMERIC(14,3) NOT NULL DEFAULT 0;
ALTER TABLE order_items ADD COLUMN sack_equivalent NUMERIC(14,6) NOT NULL DEFAULT 0;
ALTER TABLE order_items ADD COLUMN product_code_snapshot TEXT NOT NULL DEFAULT '';
ALTER TABLE order_items ADD COLUMN description_snapshot TEXT NOT NULL DEFAULT '';
ALTER TABLE order_items ADD COLUMN sack_weight_kg_snapshot NUMERIC(8,2) NOT NULL DEFAULT 0;
ALTER TABLE order_items ADD COLUMN discount_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (discount_amount>=0);
UPDATE order_items i SET weight_kg=i.quantity*p.sack_weight_kg,sack_equivalent=i.quantity,
  product_code_snapshot=p.product_code,description_snapshot=COALESCE(p.description,''),sack_weight_kg_snapshot=p.sack_weight_kg
FROM products p WHERE p.id=i.product_id;
ALTER TABLE order_items DROP COLUMN line_total;
ALTER TABLE order_items ADD COLUMN line_total NUMERIC(14,2) GENERATED ALWAYS AS (round(quantity*unit_price-discount_amount,2)) STORED;

CREATE TABLE customer_price_lists (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  valid_from DATE NOT NULL,
  valid_to DATE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (valid_to IS NULL OR valid_to>=valid_from)
);
CREATE INDEX customer_price_lists_active_idx ON customer_price_lists(customer_id,active,valid_from,valid_to);
CREATE TABLE customer_price_tiers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  price_list_id UUID NOT NULL REFERENCES customer_price_lists(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES products(id),
  unit TEXT NOT NULL CHECK (unit IN ('sack','ton')),
  min_quantity NUMERIC(14,3) NOT NULL CHECK (min_quantity>0),
  max_quantity NUMERIC(14,3),
  unit_price NUMERIC(14,4) NOT NULL CHECK (unit_price>=0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (max_quantity IS NULL OR max_quantity>=min_quantity)
);
CREATE INDEX customer_price_tiers_lookup_idx ON customer_price_tiers(price_list_id,product_id,unit,min_quantity,max_quantity);

CREATE TABLE order_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  actor_user_id UUID REFERENCES users(id),
  event_type TEXT NOT NULL,
  from_status TEXT,
  to_status TEXT,
  note TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX order_events_order_idx ON order_events(order_id,created_at DESC);
