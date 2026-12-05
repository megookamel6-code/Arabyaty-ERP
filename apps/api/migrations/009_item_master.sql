-- Phase 2: extend the existing product master without changing order snapshots.
CREATE TABLE item_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name_ar TEXT NOT NULL,
  name_en TEXT,
  parent_id UUID REFERENCES item_categories(id) ON DELETE RESTRICT,
  code_prefix TEXT,
  description TEXT,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK(parent_id IS NULL OR parent_id <> id),
  CHECK(code_prefix IS NULL OR (length(code_prefix) BETWEEN 1 AND 12 AND code_prefix !~ '[^A-Za-z0-9_-]'))
);
CREATE INDEX item_categories_parent_idx ON item_categories(parent_id,active,name_ar);

CREATE OR REPLACE FUNCTION prevent_item_category_cycle() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE cycle_found BOOLEAN;
BEGIN
  IF NEW.parent_id IS NULL THEN RETURN NEW; END IF;
  WITH RECURSIVE descendants(id) AS (
    SELECT NEW.parent_id
    UNION ALL
    SELECT c.id FROM item_categories c JOIN descendants d ON c.parent_id=d.id
  ) SELECT EXISTS(SELECT 1 FROM descendants WHERE id=NEW.id) INTO cycle_found;
  IF cycle_found THEN RAISE EXCEPTION 'item category cycle is not allowed' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER item_categories_no_cycle BEFORE INSERT OR UPDATE OF parent_id ON item_categories
FOR EACH ROW EXECUTE FUNCTION prevent_item_category_cycle();

-- Preserve legacy text categories while linking each existing product to a category.
INSERT INTO item_categories(code,name_ar)
SELECT 'LEGACY-'||row_number() OVER(ORDER BY category),category
FROM (SELECT DISTINCT category FROM products WHERE category IS NOT NULL AND btrim(category)<>'') c
ON CONFLICT(code) DO NOTHING;

ALTER TABLE products ADD COLUMN category_id UUID REFERENCES item_categories(id) ON DELETE RESTRICT;
UPDATE products p SET category_id=c.id FROM item_categories c WHERE c.name_ar=p.category;
ALTER TABLE products ADD COLUMN name_en TEXT;
ALTER TABLE products ADD COLUMN barcode TEXT;
ALTER TABLE products ADD COLUMN base_unit_code TEXT NOT NULL DEFAULT 'kg';
ALTER TABLE products ADD COLUMN reorder_level NUMERIC(14,3) NOT NULL DEFAULT 0 CHECK(reorder_level>=0);
ALTER TABLE products ADD COLUMN net_weight_kg NUMERIC(12,3) CHECK(net_weight_kg IS NULL OR net_weight_kg>=0);
ALTER TABLE products ADD COLUMN gross_weight_kg NUMERIC(12,3) CHECK(gross_weight_kg IS NULL OR gross_weight_kg>=0);
ALTER TABLE products ADD COLUMN notes TEXT;
ALTER TABLE products ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
CREATE UNIQUE INDEX products_barcode_unique ON products(barcode) WHERE barcode IS NOT NULL;
CREATE INDEX products_catalog_search_idx ON products(active,category_id,name,product_code);
CREATE INDEX products_name_en_search_idx ON products(name_en) WHERE name_en IS NOT NULL;

CREATE TABLE item_code_settings (
  id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK(id),
  global_prefix TEXT NOT NULL DEFAULT 'ITM',
  sequence_length SMALLINT NOT NULL DEFAULT 6 CHECK(sequence_length BETWEEN 3 AND 12),
  barcode_prefix TEXT NOT NULL DEFAULT '200',
  barcode_sequence_length SMALLINT NOT NULL DEFAULT 10 CHECK(barcode_sequence_length BETWEEN 8 AND 12),
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK(length(global_prefix) BETWEEN 1 AND 12 AND global_prefix !~ '[^A-Za-z0-9_-]'),
  CHECK(barcode_prefix ~ '^[0-9]{1,5}$')
);
INSERT INTO item_code_settings(id) VALUES(TRUE);
CREATE SEQUENCE item_code_sequence START WITH 1 INCREMENT BY 1 NO CYCLE;
CREATE SEQUENCE product_barcode_sequence START WITH 1 INCREMENT BY 1 NO CYCLE;

CREATE TABLE product_units (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  unit_code TEXT NOT NULL CHECK(unit_code IN ('kg','sack','ton')),
  unit_name_ar TEXT NOT NULL,
  conversion_to_kg NUMERIC(14,6) NOT NULL CHECK(conversion_to_kg>0),
  is_sales_unit BOOLEAN NOT NULL DEFAULT FALSE,
  integer_quantity BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(product_id,unit_code)
);
INSERT INTO product_units(product_id,unit_code,unit_name_ar,conversion_to_kg,is_sales_unit,integer_quantity)
SELECT id,'kg','كيلوجرام',1,FALSE,FALSE FROM products
UNION ALL SELECT id,'sack','شكارة',sack_weight_kg,sell_by_sack,TRUE FROM products
UNION ALL SELECT id,'ton','طن',1000,sell_by_ton,FALSE FROM products;

CREATE TABLE product_base_prices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  unit TEXT NOT NULL CHECK(unit IN ('sack','ton')),
  unit_price NUMERIC(14,4) NOT NULL CHECK(unit_price>=0),
  valid_from DATE NOT NULL DEFAULT CURRENT_DATE,
  valid_to DATE,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK(valid_to IS NULL OR valid_to>=valid_from)
);
CREATE INDEX product_base_prices_current_idx ON product_base_prices(product_id,unit,valid_from DESC,valid_to);
INSERT INTO product_base_prices(product_id,unit,unit_price)
SELECT id,'sack',unit_price FROM products WHERE sell_by_sack;
INSERT INTO product_base_prices(product_id,unit,unit_price)
SELECT id,'ton',round(unit_price*1000/sack_weight_kg,4) FROM products WHERE sell_by_ton;

CREATE TABLE product_attachments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  file_name TEXT NOT NULL,
  file_url TEXT NOT NULL,
  mime_type TEXT,
  notes TEXT,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX product_attachments_product_idx ON product_attachments(product_id,created_at DESC);

-- Compatibility roles receive regular catalog privileges; code override stays privileged.
INSERT INTO permissions(code,module,action,description,sensitive)
VALUES ('products.change_code','products','change_code','تغيير كود الصنف',TRUE),
 ('products.manage_categories','products','manage_categories','إدارة مجموعات الأصناف',FALSE)
ON CONFLICT(code) DO NOTHING;
INSERT INTO role_permissions(role_id,permission_id,data_scope)
SELECT r.id,p.id,'all_company' FROM roles r JOIN permissions p ON
  (r.code='admin' AND p.code='products.manage_categories') OR
  (r.code='super_admin' AND p.code='products.change_code')
ON CONFLICT DO NOTHING;
