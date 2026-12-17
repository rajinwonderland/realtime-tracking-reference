# Data model

PostGIS is the system of record for device state, telemetry history, and geofence events. Migrations live in `db/migrations/` and are applied by `npm run migrate` (or the Compose `migrate` service).

## Extensions

From `001_extensions.sql`:

- `postgis` spatial types and functions
- `pgcrypto` for `gen_random_uuid()` on geofence ids

On Aurora you must enable these once with a privileged user before or as part of first migrate. See [aws-deployment.md](aws-deployment.md).

## Entity relationship

```mermaid
erDiagram
  devices ||--o{ telemetry_points : records
  devices ||--o{ geofence_events : triggers
  geofences ||--o{ geofence_events : generates

  devices {
    text device_id PK
    geography last_location
    float8 speed_mps
    float8 heading_deg
    float8 accuracy_m
    timestamptz last_seen_at
  }

  telemetry_points {
    bigserial id
    text device_id
    geography location
    timestamptz recorded_at
    timestamptz received_at
  }

  geofences {
    uuid id PK
    text name
    geography geom
    boolean active
  }

  geofence_events {
    bigserial id PK
    text device_id
    uuid geofence_id FK
    text event_type
    geography location
    timestamptz recorded_at
  }
```

## Tables

### `devices`

Hot table of last-known state. One row per device.

| Column | Type | Notes |
|--------|------|-------|
| `device_id` | `TEXT` PK | Stable device identifier |
| `last_location` | `GEOGRAPHY(Point, 4326)` | Latest accepted fix |
| `speed_mps` | `DOUBLE PRECISION` | Optional |
| `heading_deg` | `DOUBLE PRECISION` | Optional, degrees |
| `accuracy_m` | `DOUBLE PRECISION` | Optional, meters |
| `last_seen_at` | `TIMESTAMPTZ` | Device clock time of the fix used |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | Row lifecycle |

Indexes:

- `devices_last_location_gix` GiST on `last_location` for nearby search
- `devices_last_seen_at_idx` B-tree on `last_seen_at DESC` for fleet lists

Write rule (monotonic upsert):

```sql
ON CONFLICT (device_id) DO UPDATE SET ...
WHERE EXCLUDED.last_seen_at >= devices.last_seen_at
```

An older delayed ping cannot overwrite a newer position.

### `telemetry_points`

Append-only history. Range-partitioned by `recorded_at`.

| Column | Type | Notes |
|--------|------|-------|
| `id` | `BIGSERIAL` | Surrogate id (part of PK with time) |
| `device_id` | `TEXT` | Device that produced the fix |
| `location` | `GEOGRAPHY(Point, 4326)` | Point in WGS84 |
| `speed_mps` / `heading_deg` / `accuracy_m` | `DOUBLE PRECISION` | Optional kinematics |
| `recorded_at` | `TIMESTAMPTZ` | Device event time |
| `received_at` | `TIMESTAMPTZ` | Ingest receive time |

Constraints and indexes:

- `PRIMARY KEY (id, recorded_at)` required for partitioning
- `UNIQUE (device_id, recorded_at)` for idempotent inserts
- GiST on `location`
- B-tree on `(device_id, recorded_at DESC)`
- BRIN on `recorded_at`

Insert rule:

```sql
ON CONFLICT (device_id, recorded_at) DO NOTHING
```

### `geofences`

Active and inactive regions.

| Column | Type | Notes |
|--------|------|-------|
| `id` | `UUID` PK | Default `gen_random_uuid()` |
| `name` | `TEXT` | Human label |
| `geom` | `GEOGRAPHY(Polygon, 4326)` | Exterior ring (and holes if provided) |
| `active` | `BOOLEAN` | Inactive fences are ignored at ingest |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | Row lifecycle |

Index: GiST on `geom`.

### `geofence_events`

Append-only transition log.

| Column | Type | Notes |
|--------|------|-------|
| `id` | `BIGSERIAL` PK | Event id |
| `device_id` | `TEXT` | Device involved |
| `geofence_id` | `UUID` FK | References `geofences(id)` |
| `event_type` | `TEXT` | `enter` or `exit` |
| `location` | `GEOGRAPHY(Point, 4326)` | Point at transition |
| `recorded_at` | `TIMESTAMPTZ` | Device time of the triggering fix |
| `created_at` | `TIMESTAMPTZ` | Insert time |

Indexes on `(device_id, recorded_at DESC)` and `(geofence_id, recorded_at DESC)`.

### `schema_migrations`

Created by `scripts/migrate.ts`. Tracks applied filenames so re-runs are safe.

## Partitions

`003_partitions.sql` creates monthly partitions covering roughly the previous month through several months ahead, plus a `telemetry_points_default` partition for unexpected ranges.

Naming pattern:

```text
telemetry_points_YYYY_MM
```

Operational rules:

1. Create next month’s partition before month-end.
2. Drop whole partitions for retention instead of deleting row by row.
3. Keep the DEFAULT partition as a safety net, then move or investigate stray rows.

Example create:

```sql
CREATE TABLE IF NOT EXISTS telemetry_points_2026_04
  PARTITION OF telemetry_points
  FOR VALUES FROM ('2026-04-01') TO ('2026-05-01');
```

Example drop for retention:

```sql
DROP TABLE IF EXISTS telemetry_points_2025_01;
```

## SQL helpers

Defined in `004_helpers.sql`.

### `nearby_devices(origin_lon, origin_lat, radius_m, result_limit)`

Returns devices within `radius_m` meters of an origin, ordered by distance ascending. Uses `ST_DWithin` against `devices.last_location`.

### `device_track(p_device_id, p_from, p_to, p_simplify_tolerance_m)`

Returns ordered track points for a device in a time window. When `p_simplify_tolerance_m > 0`, points are filtered against a simplified line in EPSG:3857 via `ST_SimplifyPreserveTopology`.

Use simplification for map polylines. Use `0` when you need every stored fix.

## Coordinate conventions

- Storage and API use **longitude then latitude** in GeoJSON and `ST_MakePoint(lon, lat)`.
- Distances for nearby search are in **meters**.
- `heading_deg` is degrees from north, clockwise, in `[0, 360]`.
- `accuracy_m` above **500** is rejected in application validation before insert.

## Invariants the application enforces

1. A telemetry row is uniquely identified by `(device_id, recorded_at)`.
2. `devices.last_seen_at` only moves forward in time.
3. Geofence transitions are derived from ordered points per device inside a batch.
4. Inactive geofences do not emit events.

## Retention recommendations

| Data | Suggested starting point |
|------|--------------------------|
| `devices` | Keep indefinitely (small) |
| `telemetry_points` | 30 to 90 days online, then drop partitions or archive |
| `geofence_events` | 90 to 365 days depending on audit needs |
| Kinesis retention | 24 hours (stack default) |

Tune to your compliance and storage budget. Dropping partitions is cheap. Large `DELETE` statements are not.

## Related docs

- [architecture.md](architecture.md)
- [api.md](api.md)
- [runbook.md](runbook.md)
