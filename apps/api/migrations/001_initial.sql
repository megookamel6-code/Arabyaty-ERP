CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE TYPE user_role AS ENUM ('admin', 'driver');
CREATE TYPE expense_category AS ENUM ('fuel', 'toll', 'maintenance', 'oil_change', 'tip', 'other');
CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), full_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,
  role user_role NOT NULL, active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE drivers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  phone TEXT, license_number TEXT, custody_balance NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (custody_balance >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE vehicles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), plate_number TEXT NOT NULL UNIQUE,
  brand TEXT NOT NULL, model TEXT NOT NULL, current_odometer INTEGER NOT NULL DEFAULT 0 CHECK (current_odometer >= 0),
  oil_interval_km INTEGER NOT NULL DEFAULT 5000 CHECK (oil_interval_km > 0),
  last_oil_odometer INTEGER NOT NULL DEFAULT 0 CHECK (last_oil_odometer >= 0),
  active BOOLEAN NOT NULL DEFAULT TRUE, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE vehicle_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), vehicle_id UUID NOT NULL REFERENCES vehicles(id),
  driver_id UUID NOT NULL REFERENCES drivers(id), assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at TIMESTAMPTZ, CHECK (ended_at IS NULL OR ended_at >= assigned_at)
);
CREATE UNIQUE INDEX one_active_driver_per_vehicle ON vehicle_assignments(vehicle_id) WHERE ended_at IS NULL;
CREATE UNIQUE INDEX one_active_vehicle_per_driver ON vehicle_assignments(driver_id) WHERE ended_at IS NULL;
CREATE TABLE trips (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), driver_id UUID NOT NULL REFERENCES drivers(id),
  vehicle_id UUID NOT NULL REFERENCES vehicles(id), start_location TEXT NOT NULL, destination TEXT NOT NULL,
  previous_odometer INTEGER NOT NULL CHECK (previous_odometer >= 0), new_odometer INTEGER NOT NULL,
  distance_km INTEGER GENERATED ALWAYS AS (new_odometer - previous_odometer) STORED,
  odometer_image_url TEXT, notes TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (new_odometer > previous_odometer)
);
CREATE TABLE expenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), driver_id UUID NOT NULL REFERENCES drivers(id),
  vehicle_id UUID REFERENCES vehicles(id), category expense_category NOT NULL,
  amount NUMERIC(12,2) NOT NULL CHECK (amount > 0), description TEXT NOT NULL,
  invoice_image_url TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE custody_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), driver_id UUID NOT NULL REFERENCES drivers(id),
  type TEXT NOT NULL CHECK (type IN ('allocation','expense')), amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  expense_id UUID UNIQUE REFERENCES expenses(id), description TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX trips_driver_created ON trips(driver_id, created_at DESC);
CREATE INDEX expenses_driver_created ON expenses(driver_id, created_at DESC);
CREATE INDEX custody_driver_created ON custody_transactions(driver_id, created_at DESC);
