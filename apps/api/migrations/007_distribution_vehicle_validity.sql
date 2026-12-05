ALTER TABLE vehicles ADD COLUMN license_expires_on DATE;
ALTER TABLE vehicles ADD COLUMN inspection_expires_on DATE;
ALTER TABLE drivers ADD COLUMN license_expires_on DATE;
CREATE INDEX vehicles_validity_idx ON vehicles(license_expires_on,inspection_expires_on) WHERE active=true;
CREATE INDEX drivers_license_validity_idx ON drivers(license_expires_on);
