CREATE OR REPLACE FUNCTION nearby_devices(
  origin_lon DOUBLE PRECISION,
  origin_lat DOUBLE PRECISION,
  radius_m DOUBLE PRECISION,
  result_limit INTEGER DEFAULT 100
)
RETURNS TABLE (
  device_id TEXT,
  lon DOUBLE PRECISION,
  lat DOUBLE PRECISION,
  speed_mps DOUBLE PRECISION,
  heading_deg DOUBLE PRECISION,
  accuracy_m DOUBLE PRECISION,
  last_seen_at TIMESTAMPTZ,
  distance_m DOUBLE PRECISION
)
LANGUAGE sql
STABLE
AS $$
  SELECT
    d.device_id,
    ST_X(d.last_location::geometry) AS lon,
    ST_Y(d.last_location::geometry) AS lat,
    d.speed_mps,
    d.heading_deg,
    d.accuracy_m,
    d.last_seen_at,
    ST_Distance(
      d.last_location,
      ST_SetSRID(ST_MakePoint(origin_lon, origin_lat), 4326)::geography
    ) AS distance_m
  FROM devices d
  WHERE ST_DWithin(
    d.last_location,
    ST_SetSRID(ST_MakePoint(origin_lon, origin_lat), 4326)::geography,
    radius_m
  )
  ORDER BY distance_m ASC
  LIMIT result_limit;
$$;

CREATE OR REPLACE FUNCTION device_track(
  p_device_id TEXT,
  p_from TIMESTAMPTZ,
  p_to TIMESTAMPTZ,
  p_simplify_tolerance_m DOUBLE PRECISION DEFAULT 0
)
RETURNS TABLE (
  recorded_at TIMESTAMPTZ,
  lon DOUBLE PRECISION,
  lat DOUBLE PRECISION,
  speed_mps DOUBLE PRECISION,
  heading_deg DOUBLE PRECISION,
  accuracy_m DOUBLE PRECISION
)
LANGUAGE sql
STABLE
AS $$
  WITH pts AS (
    SELECT
      t.recorded_at,
      t.location,
      t.speed_mps,
      t.heading_deg,
      t.accuracy_m
    FROM telemetry_points t
    WHERE t.device_id = p_device_id
      AND t.recorded_at >= p_from
      AND t.recorded_at <= p_to
    ORDER BY t.recorded_at
  ),
  line AS (
    SELECT ST_MakeLine(location::geometry ORDER BY recorded_at) AS geom
    FROM pts
  ),
  simplified AS (
    SELECT CASE
      WHEN p_simplify_tolerance_m > 0 THEN
        ST_SimplifyPreserveTopology(
          ST_Transform(geom, 3857),
          p_simplify_tolerance_m
        )
      ELSE geom
    END AS geom
    FROM line
  )
  SELECT
    p.recorded_at,
    ST_X(p.location::geometry) AS lon,
    ST_Y(p.location::geometry) AS lat,
    p.speed_mps,
    p.heading_deg,
    p.accuracy_m
  FROM pts p
  WHERE p_simplify_tolerance_m <= 0
     OR ST_DWithin(
          ST_Transform(p.location::geometry, 3857),
          (SELECT geom FROM simplified),
          p_simplify_tolerance_m
        );
$$;
