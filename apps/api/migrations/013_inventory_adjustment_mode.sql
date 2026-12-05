-- Inventory document direction is explicit so decrease adjustments cannot be
-- inferred from notes or client-only state.
ALTER TABLE inventory_documents
  ADD COLUMN adjustment_mode TEXT CHECK(adjustment_mode IN ('increase','decrease'));
ALTER TABLE inventory_documents
  ADD CONSTRAINT inventory_adjustment_mode_required
  CHECK((document_type='adjustment' AND adjustment_mode IS NOT NULL) OR (document_type<>'adjustment' AND adjustment_mode IS NULL));
