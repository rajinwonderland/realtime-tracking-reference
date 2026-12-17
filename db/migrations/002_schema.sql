CREATE TABLE IF NOT EXISTS devices (
  device_id TEXT PRIMARY KEY,
  last_location GEOGRAPHY(Point, 4326) NOT NULL,
  speed_mps DOUBLE PRECISION,
  heading_deg DOUBLE PRECISION,
  accuracy_m DOUBLE PRECISION,
  last_seen_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS devices_last_location_gix
  ON devices USING GIST (last_location);

CREATE INDEX IF NOT EXISTS devices_last_seen_at_idx
  ON devices (last_seen_at DESC);

CREATE TABLE IF NOT EXISTS telemetry_points (
  id BIGSERIAL,
  device_id TEXT NOT NULL,
  location GEOGRAPHY(Point, 4326) NOT NULL,
  speed_mps DOUBLE PRECISION,
  heading_deg DOUBLE PRECISION,
  accuracy_m DOUBLE PRECISION,
  recorded_at TIMESTAMPTZ NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (id, recorded_at),
  UNIQUE (device_id, recorded_at)
) PARTITION BY RANGE (recorded_at);

CREATE TABLE IF NOT EXISTS telemetry_points_default
  PARTITION OF telemetry_points DEFAULT;

CREATE INDEX IF NOT EXISTS telemetry_points_location_gix
  ON telemetry_points USING GIST (location);

CREATE INDEX IF NOT EXISTS telemetry_points_device_time_idx
  ON telemetry_points (device_id, recorded_at DESC);

CREATE INDEX IF NOT EXISTS telemetry_points_recorded_at_brin
  ON telemetry_points USING BRIN (recorded_at);

CREATE TABLE IF NOT EXISTS geofences (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  geom GEOGRAPHY(Polygon, 4326) NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS geofences_geom_gix
  ON geofences USING GIST (geom);

CREATE TABLE IF NOT EXISTS geofence_events (
  id BIGSERIAL PRIMARY KEY,
  device_id TEXT NOT NULL,
  geofence_id UUID NOT NULL REFERENCES geofences(id),
  event_type TEXT NOT NULL CHECK (event_type IN ('enter', 'exit')),
  location GEOGRAPHY(Point, 4326) NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS geofence_events_device_time_idx
  ON geofence_events (device_id, recorded_at DESC);

CREATE INDEX IF NOT EXISTS geofence_events_geofence_time_idx
  ON geofence_events (geofence_id, recorded_at DESC);
