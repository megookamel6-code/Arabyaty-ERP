ALTER TABLE orders ADD COLUMN required_delivery_at TIMESTAMPTZ;

ALTER TABLE trips ADD COLUMN trip_type TEXT NOT NULL DEFAULT 'general' CHECK (trip_type IN ('general','distribution'));
ALTER TABLE trips ADD COLUMN started_at TIMESTAMPTZ;
ALTER TABLE trips ADD COLUMN ended_at TIMESTAMPTZ;
ALTER TABLE trips ADD COLUMN departure_odometer INTEGER;
ALTER TABLE trips ADD COLUMN return_odometer INTEGER;
DO $$
DECLARE constraint_name TEXT;
BEGIN
  SELECT conname INTO constraint_name FROM pg_constraint
  WHERE conrelid='trips'::regclass AND contype='c' AND pg_get_constraintdef(oid) LIKE '%new_odometer > previous_odometer%'
  LIMIT 1;
  IF constraint_name IS NOT NULL THEN EXECUTE format('ALTER TABLE trips DROP CONSTRAINT %I',constraint_name); END IF;
END $$;
ALTER TABLE trips ADD CONSTRAINT trips_odometer_non_decreasing CHECK (new_odometer>=previous_odometer);
UPDATE trips SET ended_at=created_at WHERE trip_type='general' AND ended_at IS NULL;
CREATE UNIQUE INDEX one_open_distribution_trip_per_vehicle ON trips(vehicle_id) WHERE trip_type='distribution' AND ended_at IS NULL;
CREATE UNIQUE INDEX one_open_distribution_trip_per_driver ON trips(driver_id) WHERE trip_type='distribution' AND ended_at IS NULL;
CREATE INDEX distribution_trips_started_idx ON trips(created_at DESC) WHERE trip_type='distribution';

CREATE TABLE distribution_shipments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_number BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE,
  order_id UUID NOT NULL REFERENCES orders(id),
  status TEXT NOT NULL DEFAULT 'awaiting_loading' CHECK(status IN ('awaiting_preparation','awaiting_loading','loading','loaded','assigned','awaiting_departure','out_for_delivery','arrived','delivered_partial','delivered','returned','failed','review','closed')),
  required_delivery_at TIMESTAMPTZ,
  loading_started_at TIMESTAMPTZ,
  loaded_at TIMESTAMPTZ,
  loaded_by UUID REFERENCES users(id),
  loading_responsible TEXT,
  loading_notes TEXT,
  driver_id UUID REFERENCES drivers(id),
  vehicle_id UUID REFERENCES vehicles(id),
  trip_id UUID UNIQUE REFERENCES trips(id),
  departure_odometer INTEGER CHECK(departure_odometer IS NULL OR departure_odometer>=0),
  departed_at TIMESTAMPTZ,
  arrived_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  recipient_name TEXT,
  delivery_reason TEXT,
  delivery_latitude NUMERIC(10,7),
  delivery_longitude NUMERIC(10,7),
  reviewed_by UUID REFERENCES users(id),
  reviewed_at TIMESTAMPTZ,
  review_note TEXT,
  created_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX distribution_status_created_idx ON distribution_shipments(status,created_at DESC);
CREATE INDEX distribution_driver_status_idx ON distribution_shipments(driver_id,status,created_at DESC);
CREATE INDEX distribution_order_idx ON distribution_shipments(order_id,created_at DESC);

CREATE TABLE distribution_shipment_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_id UUID NOT NULL REFERENCES distribution_shipments(id) ON DELETE CASCADE,
  order_item_id UUID NOT NULL REFERENCES order_items(id),
  planned_quantity NUMERIC(12,3) NOT NULL CHECK(planned_quantity>0),
  loaded_quantity NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK(loaded_quantity>=0),
  delivered_quantity NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK(delivered_quantity>=0),
  returned_quantity NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK(returned_quantity>=0),
  shortage_quantity NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK(shortage_quantity>=0),
  damaged_quantity NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK(damaged_quantity>=0),
  adjustment_reason TEXT,
  CHECK(loaded_quantity<=planned_quantity OR length(trim(COALESCE(adjustment_reason,'')))>=5),
  CHECK(delivered_quantity+returned_quantity+shortage_quantity+damaged_quantity<=loaded_quantity)
);
CREATE INDEX distribution_shipment_items_idx ON distribution_shipment_items(shipment_id);
CREATE INDEX distribution_order_item_allocations_idx ON distribution_shipment_items(order_item_id);

CREATE TABLE distribution_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_id UUID NOT NULL REFERENCES distribution_shipments(id) ON DELETE CASCADE,
  actor_user_id UUID REFERENCES users(id),
  event_type TEXT NOT NULL,
  from_status TEXT,
  to_status TEXT,
  note TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX distribution_events_shipment_idx ON distribution_events(shipment_id,created_at DESC);

CREATE TABLE private_files (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_id UUID NOT NULL REFERENCES distribution_shipments(id) ON DELETE CASCADE,
  uploaded_by UUID NOT NULL REFERENCES users(id),
  file_kind TEXT NOT NULL CHECK(file_kind IN ('delivery_document','load_photo','receipt','signature')),
  storage_key TEXT NOT NULL UNIQUE,
  original_name TEXT NOT NULL,
  mime_type TEXT NOT NULL CHECK(mime_type IN ('image/jpeg','image/png','image/webp','application/pdf')),
  byte_size INTEGER NOT NULL CHECK(byte_size>0 AND byte_size<=8388608),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX private_files_shipment_idx ON private_files(shipment_id,created_at DESC);
