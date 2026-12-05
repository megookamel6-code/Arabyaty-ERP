-- Correct cycle detection and serialize concurrent category-parent changes.
CREATE OR REPLACE FUNCTION prevent_item_category_cycle() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE cycle_found BOOLEAN;
BEGIN
  IF NEW.parent_id IS NULL THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('item-categories',0));
  WITH RECURSIVE descendants(id) AS (
    SELECT NEW.id
    UNION ALL
    SELECT c.id FROM item_categories c JOIN descendants d ON c.parent_id=d.id
  ) SELECT EXISTS(SELECT 1 FROM descendants WHERE id=NEW.parent_id) INTO cycle_found;
  IF cycle_found THEN RAISE EXCEPTION 'item category cycle is not allowed' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END;
$$;
