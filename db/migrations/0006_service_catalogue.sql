-- Task 34, Module 05 (the only module that may write these tables).
CREATE TABLE service_types (
  code text PRIMARY KEY CHECK (code IN ('parcel', 'food', 'ride')),
  name text NOT NULL
);

-- One row for each service, so that changing one never affects another (task 35).
CREATE TABLE service_settings (
  service_type                           text PRIMARY KEY REFERENCES service_types (code),
  is_active                              boolean NOT NULL DEFAULT false,
  offer_timeout_seconds                  integer NOT NULL DEFAULT 30
    CHECK (offer_timeout_seconds > 0),
  max_offers                             integer NOT NULL DEFAULT 5 CHECK (max_offers > 0),
  payment_window_minutes                 integer NOT NULL DEFAULT 15
    CHECK (payment_window_minutes > 0),
  provider_location_stale_after_seconds  integer NOT NULL DEFAULT 120
    CHECK (provider_location_stale_after_seconds > 0),
  updated_at                             timestamptz NOT NULL DEFAULT now()
);

-- Needed in every environment, so it is here and not in db/seeds, which only runs on development
-- and test databases. Running these again changes nothing, so an admin's choices are kept.
INSERT INTO service_types (code, name) VALUES
  ('parcel', 'Parcel delivery'),
  ('food', 'Food ordering'),
  ('ride', 'Rides')
ON CONFLICT (code) DO NOTHING;

INSERT INTO service_settings (service_type)
SELECT code FROM service_types
ON CONFLICT (service_type) DO NOTHING;
