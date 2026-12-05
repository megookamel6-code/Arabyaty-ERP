CREATE UNIQUE INDEX customers_registered_phone_normalized_unique
  ON customers((regexp_replace(phone,'[^0-9]','','g')))
  WHERE user_id IS NOT NULL;
ALTER TABLE order_items ADD COLUMN price_list_id UUID REFERENCES customer_price_lists(id) ON DELETE SET NULL;
ALTER TABLE order_items ADD COLUMN price_tier_id UUID REFERENCES customer_price_tiers(id) ON DELETE SET NULL;
UPDATE orders SET preliminary_quote=false WHERE status IN ('approved','preparing','ready_for_delivery','assigned','out_for_delivery','delivered');
CREATE INDEX orders_customer_created_idx ON orders(customer_id,created_at DESC);
