-- Preserve existing values while allowing gram precision at the kg scale
-- for item-specific sack weights and future order snapshots.
ALTER TABLE products ALTER COLUMN sack_weight_kg TYPE NUMERIC(12,3);
ALTER TABLE order_items ALTER COLUMN sack_weight_kg_snapshot TYPE NUMERIC(12,3);
