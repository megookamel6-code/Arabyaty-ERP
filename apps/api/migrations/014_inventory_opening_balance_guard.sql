-- Track the one unreversed opening balance per product and warehouse.
CREATE TABLE inventory_opening_balance_registry (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  warehouse_id UUID NOT NULL REFERENCES inventory_warehouses(id) ON DELETE RESTRICT,
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  ledger_entry_id UUID NOT NULL UNIQUE REFERENCES inventory_ledger(id) ON DELETE RESTRICT,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX inventory_opening_one_active_per_stock_key
  ON inventory_opening_balance_registry(warehouse_id,product_id) WHERE active;
INSERT INTO inventory_opening_balance_registry(warehouse_id,product_id,ledger_entry_id)
SELECT DISTINCT ON (o.warehouse_id,o.product_id) o.warehouse_id,o.product_id,o.id
FROM inventory_ledger o
WHERE o.movement_type='opening_balance'
  AND NOT EXISTS(SELECT 1 FROM inventory_ledger r WHERE r.reversal_of_id=o.id)
ORDER BY o.warehouse_id,o.product_id,o.movement_number DESC;
CREATE FUNCTION register_inventory_opening_balance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.movement_type='opening_balance' THEN
    INSERT INTO inventory_opening_balance_registry(warehouse_id,product_id,ledger_entry_id)
    VALUES(NEW.warehouse_id,NEW.product_id,NEW.id);
  ELSIF NEW.movement_type='reversal' THEN
    UPDATE inventory_opening_balance_registry SET active=false WHERE ledger_entry_id=NEW.reversal_of_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER inventory_opening_balance_registry_sync AFTER INSERT ON inventory_ledger
FOR EACH ROW EXECUTE FUNCTION register_inventory_opening_balance();
