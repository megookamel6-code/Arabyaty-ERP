-- Insert a zero projection row first, then apply the signed ledger delta. This
-- lets PostgreSQL validate the final non-negative balance rather than the delta.
CREATE OR REPLACE FUNCTION apply_inventory_balance_delta(p_warehouse UUID,p_product UUID,p_on_hand NUMERIC,p_reserved NUMERIC,p_transit NUMERIC) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('arabyaty.inventory_ledger_apply','on',true);
  INSERT INTO inventory_balances(warehouse_id,product_id,on_hand,reserved,in_transit,updated_at)
  VALUES(p_warehouse,p_product,0,0,0,now()) ON CONFLICT(warehouse_id,product_id) DO NOTHING;
  UPDATE inventory_balances SET on_hand=on_hand+p_on_hand,reserved=reserved+p_reserved,in_transit=in_transit+p_transit,updated_at=now()
  WHERE warehouse_id=p_warehouse AND product_id=p_product;
END;
$$;
