ALTER TABLE inventory_documents
  DROP CONSTRAINT inventory_documents_status_check;

ALTER TABLE inventory_documents
  ADD COLUMN reversed_by UUID REFERENCES users(id) ON DELETE RESTRICT,
  ADD COLUMN reversed_at TIMESTAMPTZ,
  ADD COLUMN reversal_reason TEXT,
  ADD CONSTRAINT inventory_documents_status_check
    CHECK(status IN ('draft','submitted','approved','posted','dispatched','partially_received','received','closed','cancelled','reversed')),
  ADD CONSTRAINT inventory_documents_reversal_metadata_check
    CHECK((status='reversed' AND reversed_by IS NOT NULL AND reversed_at IS NOT NULL AND reversal_reason IS NOT NULL)
       OR (status<>'reversed' AND reversed_by IS NULL AND reversed_at IS NULL AND reversal_reason IS NULL));

ALTER TABLE inventory_transfer_receipts
  ADD COLUMN voided_by UUID REFERENCES users(id) ON DELETE RESTRICT,
  ADD COLUMN voided_at TIMESTAMPTZ,
  ADD COLUMN void_reason TEXT,
  ADD CONSTRAINT inventory_transfer_receipts_void_metadata_check
    CHECK((voided_by IS NULL AND voided_at IS NULL AND void_reason IS NULL)
       OR (voided_by IS NOT NULL AND voided_at IS NOT NULL AND void_reason IS NOT NULL));
