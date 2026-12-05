ALTER TABLE inventory_ledger DROP CONSTRAINT inventory_ledger_check2;
ALTER TABLE inventory_ledger ADD CONSTRAINT inventory_ledger_balance_bucket_valid
  CHECK((movement_type IN ('adjustment_increase','adjustment_decrease','reversal') AND balance_bucket IN ('on_hand','in_transit')) OR
        (movement_type NOT IN ('adjustment_increase','adjustment_decrease','reversal') AND balance_bucket='on_hand'));
CREATE FUNCTION validate_inventory_reversal_entry() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE original inventory_ledger%ROWTYPE;
BEGIN
  IF NEW.movement_type='reversal' THEN
    SELECT * INTO original FROM inventory_ledger WHERE id=NEW.reversal_of_id FOR UPDATE;
    IF NOT FOUND OR original.movement_type='reversal' OR original.product_id<>NEW.product_id OR original.warehouse_id<>NEW.warehouse_id OR
       original.quantity<>NEW.quantity OR original.base_quantity<>NEW.base_quantity OR original.unit_code<>NEW.unit_code OR
       original.conversion_to_kg<>NEW.conversion_to_kg OR original.balance_bucket<>NEW.balance_bucket OR
       original.counter_warehouse_id IS DISTINCT FROM NEW.counter_warehouse_id THEN
      RAISE EXCEPTION 'reversal must exactly match its original inventory movement' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER inventory_ledger_validate_reversal BEFORE INSERT ON inventory_ledger
FOR EACH ROW EXECUTE FUNCTION validate_inventory_reversal_entry();
