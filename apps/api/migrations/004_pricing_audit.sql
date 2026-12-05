CREATE TABLE pricing_audit (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id UUID REFERENCES users(id),
  customer_id UUID REFERENCES customers(id) ON DELETE SET NULL,
  product_id UUID REFERENCES products(id) ON DELETE SET NULL,
  price_list_id UUID REFERENCES customer_price_lists(id) ON DELETE SET NULL,
  price_tier_id UUID REFERENCES customer_price_tiers(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL,
  before_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  after_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX pricing_audit_created_idx ON pricing_audit(created_at DESC);
CREATE INDEX pricing_audit_product_customer_idx ON pricing_audit(product_id,customer_id,created_at DESC);
