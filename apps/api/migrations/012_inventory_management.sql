-- Phase 3: warehouse, immutable inventory ledger, and transactional balances.
CREATE SEQUENCE inventory_document_sequence START WITH 1 INCREMENT BY 1 NO CYCLE;
CREATE SEQUENCE inventory_movement_sequence START WITH 1 INCREMENT BY 1 NO CYCLE;

CREATE TABLE inventory_warehouses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE CHECK(code ~ '^[A-Za-z0-9_-]{2,32}$'),
  name TEXT NOT NULL CHECK(length(btrim(name)) BETWEEN 2 AND 160),
  warehouse_type TEXT NOT NULL CHECK(warehouse_type IN ('central','branch')),
  branch_id UUID REFERENCES branches(id) ON DELETE RESTRICT,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  address TEXT,
  notes TEXT,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK((warehouse_type='central' AND branch_id IS NULL) OR (warehouse_type='branch' AND branch_id IS NOT NULL))
);
CREATE UNIQUE INDEX inventory_one_central_warehouse ON inventory_warehouses(warehouse_type) WHERE warehouse_type='central';
CREATE UNIQUE INDEX inventory_one_warehouse_per_branch ON inventory_warehouses(branch_id) WHERE warehouse_type='branch';
CREATE INDEX inventory_warehouses_active_branch_idx ON inventory_warehouses(active,branch_id,name);

CREATE TABLE inventory_warehouse_users (
  warehouse_id UUID NOT NULL REFERENCES inventory_warehouses(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  assigned_by UUID REFERENCES users(id) ON DELETE SET NULL,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY(warehouse_id,user_id)
);
CREATE INDEX inventory_warehouse_users_user_idx ON inventory_warehouse_users(user_id,warehouse_id);

CREATE TABLE inventory_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_number TEXT NOT NULL UNIQUE DEFAULT ('IV-' || lpad(nextval('inventory_document_sequence')::text,8,'0')),
  document_type TEXT NOT NULL CHECK(document_type IN ('opening_balance','goods_receipt','issue','adjustment','transfer')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','submitted','approved','posted','dispatched','partially_received','received','closed','cancelled')),
  warehouse_id UUID REFERENCES inventory_warehouses(id) ON DELETE RESTRICT,
  destination_warehouse_id UUID REFERENCES inventory_warehouses(id) ON DELETE RESTRICT,
  branch_id UUID REFERENCES branches(id) ON DELETE RESTRICT,
  supplier_name TEXT,
  external_reference TEXT,
  document_date DATE NOT NULL DEFAULT CURRENT_DATE,
  notes TEXT,
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  submitted_by UUID REFERENCES users(id) ON DELETE RESTRICT,
  submitted_at TIMESTAMPTZ,
  approved_by UUID REFERENCES users(id) ON DELETE RESTRICT,
  approved_at TIMESTAMPTZ,
  posted_by UUID REFERENCES users(id) ON DELETE RESTRICT,
  posted_at TIMESTAMPTZ,
  dispatched_by UUID REFERENCES users(id) ON DELETE RESTRICT,
  dispatched_at TIMESTAMPTZ,
  closed_by UUID REFERENCES users(id) ON DELETE RESTRICT,
  closed_at TIMESTAMPTZ,
  cancelled_by UUID REFERENCES users(id) ON DELETE RESTRICT,
  cancelled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK((document_type='transfer' AND warehouse_id IS NOT NULL AND destination_warehouse_id IS NOT NULL AND warehouse_id<>destination_warehouse_id) OR
        (document_type<>'transfer' AND warehouse_id IS NOT NULL AND destination_warehouse_id IS NULL))
);
CREATE INDEX inventory_documents_listing_idx ON inventory_documents(document_type,status,document_date DESC,created_at DESC);
CREATE INDEX inventory_documents_warehouse_idx ON inventory_documents(warehouse_id,document_date DESC);
CREATE INDEX inventory_documents_destination_idx ON inventory_documents(destination_warehouse_id,document_date DESC) WHERE destination_warehouse_id IS NOT NULL;
CREATE UNIQUE INDEX inventory_opening_external_reference_unique ON inventory_documents(warehouse_id,external_reference)
  WHERE document_type='opening_balance' AND external_reference IS NOT NULL;

CREATE TABLE inventory_document_lines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id UUID NOT NULL REFERENCES inventory_documents(id) ON DELETE RESTRICT,
  line_number INTEGER NOT NULL CHECK(line_number>0),
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  quantity NUMERIC(20,6) NOT NULL CHECK(quantity>0),
  unit_code TEXT NOT NULL CHECK(unit_code IN ('kg','sack','ton')),
  conversion_to_kg NUMERIC(14,6) NOT NULL CHECK(conversion_to_kg>0),
  base_quantity NUMERIC(20,6) NOT NULL CHECK(base_quantity>0),
  sack_weight_kg_snapshot NUMERIC(12,3) NOT NULL CHECK(sack_weight_kg_snapshot>0),
  shipped_base_quantity NUMERIC(20,6) NOT NULL DEFAULT 0 CHECK(shipped_base_quantity>=0),
  received_base_quantity NUMERIC(20,6) NOT NULL DEFAULT 0 CHECK(received_base_quantity>=0),
  damaged_base_quantity NUMERIC(20,6) NOT NULL DEFAULT 0 CHECK(damaged_base_quantity>=0),
  missing_base_quantity NUMERIC(20,6) NOT NULL DEFAULT 0 CHECK(missing_base_quantity>=0),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(document_id,line_number),
  CHECK(received_base_quantity+damaged_base_quantity+missing_base_quantity<=shipped_base_quantity)
);
CREATE INDEX inventory_document_lines_product_idx ON inventory_document_lines(product_id,document_id);

CREATE TABLE inventory_transfer_receipts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id UUID NOT NULL REFERENCES inventory_documents(id) ON DELETE RESTRICT,
  receipt_number TEXT NOT NULL UNIQUE DEFAULT ('IR-' || lpad(nextval('inventory_document_sequence')::text,8,'0')),
  idempotency_key TEXT NOT NULL,
  received_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  notes TEXT,
  UNIQUE(document_id,idempotency_key)
);
CREATE TABLE inventory_transfer_receipt_lines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_id UUID NOT NULL REFERENCES inventory_transfer_receipts(id) ON DELETE RESTRICT,
  document_line_id UUID NOT NULL REFERENCES inventory_document_lines(id) ON DELETE RESTRICT,
  received_base_quantity NUMERIC(20,6) NOT NULL DEFAULT 0 CHECK(received_base_quantity>=0),
  damaged_base_quantity NUMERIC(20,6) NOT NULL DEFAULT 0 CHECK(damaged_base_quantity>=0),
  missing_base_quantity NUMERIC(20,6) NOT NULL DEFAULT 0 CHECK(missing_base_quantity>=0),
  notes TEXT,
  CHECK(received_base_quantity+damaged_base_quantity+missing_base_quantity>0),
  UNIQUE(receipt_id,document_line_id)
);

CREATE TABLE inventory_reservations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reservation_number TEXT NOT NULL UNIQUE DEFAULT ('RS-' || lpad(nextval('inventory_document_sequence')::text,8,'0')),
  warehouse_id UUID NOT NULL REFERENCES inventory_warehouses(id) ON DELETE RESTRICT,
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  quantity NUMERIC(20,6) NOT NULL CHECK(quantity>0),
  unit_code TEXT NOT NULL CHECK(unit_code IN ('kg','sack','ton')),
  conversion_to_kg NUMERIC(14,6) NOT NULL CHECK(conversion_to_kg>0),
  base_quantity NUMERIC(20,6) NOT NULL CHECK(base_quantity>0),
  reference_type TEXT NOT NULL CHECK(length(btrim(reference_type)) BETWEEN 2 AND 60),
  reference_id TEXT NOT NULL CHECK(length(btrim(reference_id)) BETWEEN 1 AND 120),
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','released','consumed','reversed')),
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  released_by UUID REFERENCES users(id) ON DELETE RESTRICT,
  released_at TIMESTAMPTZ,
  UNIQUE(warehouse_id,reference_type,reference_id,product_id)
);
CREATE INDEX inventory_reservations_open_idx ON inventory_reservations(warehouse_id,product_id,status);

CREATE TABLE inventory_balances (
  warehouse_id UUID NOT NULL REFERENCES inventory_warehouses(id) ON DELETE RESTRICT,
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  on_hand NUMERIC(20,6) NOT NULL DEFAULT 0 CHECK(on_hand>=0),
  reserved NUMERIC(20,6) NOT NULL DEFAULT 0 CHECK(reserved>=0 AND reserved<=on_hand),
  in_transit NUMERIC(20,6) NOT NULL DEFAULT 0 CHECK(in_transit>=0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY(warehouse_id,product_id)
);
CREATE INDEX inventory_balances_product_idx ON inventory_balances(product_id,warehouse_id);

CREATE TABLE inventory_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  movement_number BIGINT NOT NULL UNIQUE DEFAULT nextval('inventory_movement_sequence'),
  movement_type TEXT NOT NULL CHECK(movement_type IN ('opening_balance','goods_receipt','reservation','reservation_release','issue','adjustment_increase','adjustment_decrease','transfer_out','transfer_in','reversal')),
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  warehouse_id UUID NOT NULL REFERENCES inventory_warehouses(id) ON DELETE RESTRICT,
  counter_warehouse_id UUID REFERENCES inventory_warehouses(id) ON DELETE RESTRICT,
  quantity NUMERIC(20,6) NOT NULL CHECK(quantity>0),
  unit_code TEXT NOT NULL CHECK(unit_code IN ('kg','sack','ton')),
  conversion_to_kg NUMERIC(14,6) NOT NULL CHECK(conversion_to_kg>0),
  base_quantity NUMERIC(20,6) NOT NULL CHECK(base_quantity>0),
  balance_bucket TEXT NOT NULL DEFAULT 'on_hand' CHECK(balance_bucket IN ('on_hand','in_transit')),
  movement_date TIMESTAMPTZ NOT NULL DEFAULT now(),
  reference_document_type TEXT,
  reference_document_id UUID,
  reference_document_number TEXT,
  document_id UUID REFERENCES inventory_documents(id) ON DELETE RESTRICT,
  document_line_id UUID REFERENCES inventory_document_lines(id) ON DELETE RESTRICT,
  reservation_id UUID REFERENCES inventory_reservations(id) ON DELETE RESTRICT,
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  approved_by UUID REFERENCES users(id) ON DELETE RESTRICT,
  branch_id UUID REFERENCES branches(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'posted' CHECK(status='posted'),
  reversal_of_id UUID UNIQUE REFERENCES inventory_ledger(id) ON DELETE RESTRICT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK((movement_type IN ('transfer_out','transfer_in') AND counter_warehouse_id IS NOT NULL) OR movement_type NOT IN ('transfer_out','transfer_in')),
  CHECK((movement_type='reversal' AND reversal_of_id IS NOT NULL) OR (movement_type<>'reversal' AND reversal_of_id IS NULL)),
  CHECK((movement_type IN ('adjustment_increase','adjustment_decrease','reversal') AND balance_bucket IN ('on_hand','in_transit')) OR (movement_type NOT IN ('adjustment_increase','adjustment_decrease','reversal') AND balance_bucket='on_hand'))
);
CREATE INDEX inventory_ledger_product_date_idx ON inventory_ledger(product_id,movement_date DESC,movement_number DESC);
CREATE INDEX inventory_ledger_warehouse_date_idx ON inventory_ledger(warehouse_id,movement_date DESC,movement_number DESC);
CREATE INDEX inventory_ledger_document_idx ON inventory_ledger(document_id,document_line_id,movement_number);
CREATE INDEX inventory_ledger_opening_once_idx ON inventory_ledger(warehouse_id,product_id) WHERE movement_type='opening_balance';

CREATE FUNCTION guard_inventory_balance_write() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('arabyaty.inventory_ledger_apply',true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'inventory_balances can only be changed by the inventory ledger' USING ERRCODE='55000';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER inventory_balances_ledger_only BEFORE INSERT OR UPDATE OR DELETE ON inventory_balances
FOR EACH ROW EXECUTE FUNCTION guard_inventory_balance_write();

CREATE FUNCTION reject_inventory_ledger_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'posted inventory ledger entries are immutable' USING ERRCODE='55000';
END;
$$;
CREATE TRIGGER inventory_ledger_immutable BEFORE UPDATE OR DELETE ON inventory_ledger
FOR EACH ROW EXECUTE FUNCTION reject_inventory_ledger_mutation();

CREATE FUNCTION apply_inventory_balance_delta(p_warehouse UUID,p_product UUID,p_on_hand NUMERIC,p_reserved NUMERIC,p_transit NUMERIC) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('arabyaty.inventory_ledger_apply','on',true);
  INSERT INTO inventory_balances(warehouse_id,product_id,on_hand,reserved,in_transit,updated_at)
  VALUES(p_warehouse,p_product,0,0,0,now()) ON CONFLICT(warehouse_id,product_id) DO NOTHING;
  UPDATE inventory_balances SET on_hand=on_hand+p_on_hand,reserved=reserved+p_reserved,in_transit=in_transit+p_transit,updated_at=now()
  WHERE warehouse_id=p_warehouse AND product_id=p_product;
END;
$$;

CREATE FUNCTION post_inventory_ledger_balance() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  src_on NUMERIC:=0; src_res NUMERIC:=0; src_tr NUMERIC:=0;
  ctr_on NUMERIC:=0; ctr_res NUMERIC:=0; ctr_tr NUMERIC:=0;
  original inventory_ledger%ROWTYPE;
  kind TEXT; bucket TEXT; qty NUMERIC; reserved_issue BOOLEAN:=FALSE;
BEGIN
  IF NEW.status<>'posted' THEN RAISE EXCEPTION 'only posted inventory movements affect balances' USING ERRCODE='23514'; END IF;
  kind:=NEW.movement_type; bucket:=NEW.balance_bucket; qty:=NEW.base_quantity;
  IF kind='reversal' THEN
    SELECT * INTO original FROM inventory_ledger WHERE id=NEW.reversal_of_id FOR UPDATE;
    IF NOT FOUND OR original.movement_type='reversal' OR original.product_id<>NEW.product_id OR original.warehouse_id<>NEW.warehouse_id OR original.base_quantity<>NEW.base_quantity THEN
      RAISE EXCEPTION 'invalid inventory movement reversal' USING ERRCODE='23514';
    END IF;
    kind:=original.movement_type; bucket:=original.balance_bucket;
    NEW.counter_warehouse_id:=original.counter_warehouse_id;
    NEW.reservation_id:=original.reservation_id;
  END IF;
  IF kind IN ('opening_balance','goods_receipt','adjustment_increase','transfer_in') THEN src_on:=qty;
  ELSIF kind IN ('issue','adjustment_decrease') THEN
    IF kind='adjustment_decrease' AND bucket='in_transit' THEN src_tr:=-qty;
    ELSE src_on:=-qty; END IF;
    IF kind='issue' AND NEW.reservation_id IS NOT NULL THEN src_res:=-qty; END IF;
  ELSIF kind='reservation' THEN src_res:=qty;
  ELSIF kind='reservation_release' THEN src_res:=-qty;
  ELSIF kind='transfer_out' THEN src_on:=-qty;src_res:=-qty;src_tr:=qty;
  END IF;
  IF kind='adjustment_increase' AND bucket='in_transit' THEN src_on:=0;src_tr:=qty; END IF;
  IF kind='transfer_in' THEN ctr_tr:=-qty; END IF;
  IF kind='transfer_out' THEN src_res:=-qty; END IF;
  IF NEW.movement_type='reversal' THEN
    src_on:=-src_on;src_res:=-src_res;src_tr:=-src_tr;ctr_on:=-ctr_on;ctr_res:=-ctr_res;ctr_tr:=-ctr_tr;
  END IF;
  PERFORM apply_inventory_balance_delta(NEW.warehouse_id,NEW.product_id,src_on,src_res,src_tr);
  IF ctr_on<>0 OR ctr_res<>0 OR ctr_tr<>0 THEN PERFORM apply_inventory_balance_delta(NEW.counter_warehouse_id,NEW.product_id,ctr_on,ctr_res,ctr_tr); END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER inventory_ledger_apply_balance AFTER INSERT ON inventory_ledger
FOR EACH ROW EXECUTE FUNCTION post_inventory_ledger_balance();

INSERT INTO permissions(code,module,action,description,sensitive) VALUES
 ('inventory.view','inventory','view','عرض المخزون',FALSE),
 ('inventory.create','inventory','create','إنشاء مستند مخزني',FALSE),
 ('inventory.edit','inventory','edit','تعديل مسودة مخزنية وإعداد المخازن',FALSE),
 ('inventory.submit','inventory','submit','إرسال مستند مخزني للاعتماد',FALSE),
 ('inventory.approve','inventory','approve','اعتماد مستند مخزني',TRUE),
 ('inventory.post','inventory','post','ترحيل حركة مخزنية',TRUE),
 ('inventory.reverse','inventory','reverse','عكس حركة مخزنية',TRUE),
 ('inventory.adjust','inventory','adjust','إنشاء تسوية مخزنية',TRUE),
 ('inventory.transfer','inventory','transfer','إنشاء وتحويل بين المركزي والفروع',TRUE),
 ('inventory.receive','inventory','receive','استلام تحويل مخزني',TRUE),
 ('inventory.export','inventory','export','تصدير تقارير المخزون',FALSE)
ON CONFLICT(code) DO NOTHING;

INSERT INTO role_permissions(role_id,permission_id,data_scope)
SELECT r.id,p.id,'all_company' FROM roles r CROSS JOIN permissions p
WHERE r.code IN ('admin','super_admin') AND p.module='inventory'
ON CONFLICT DO NOTHING;
INSERT INTO role_permissions(role_id,permission_id,data_scope)
SELECT r.id,p.id,'assigned_branch' FROM roles r JOIN permissions p ON p.module='inventory'
WHERE r.code='branch_manager'
ON CONFLICT DO NOTHING;
INSERT INTO role_permissions(role_id,permission_id,data_scope)
SELECT r.id,p.id,'assigned_branch' FROM roles r JOIN permissions p ON p.module='inventory'
WHERE r.code='employee' AND p.action IN ('view','create','edit','submit')
ON CONFLICT DO NOTHING;
