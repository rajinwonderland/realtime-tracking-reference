# API reference

Base URL for local Compose:

```text
http://localhost:8080
```

The API is Express-based (`src/api`). It expects JSON request bodies where noted. CORS is controlled by `CORS_ORIGIN` (default `*`).

This reference API does **not** implement authentication. Treat it as an internal service behind your own auth gateway in real deployments.

## Conventions

- Timestamps are ISO-8601 strings with timezone offset.
- Coordinates are decimal degrees. Nearby and GeoJSON use **lon then lat**.
- List endpoints clamp `limit` to a maximum of `500`.
- Errors return JSON `{"error":"..."}` with an appropriate HTTP status.
- Unhandled server errors return `500` with `{"error":"internal_error"}`.

## Endpoints

### `GET /health`

Liveness check.

**Response `200`**

```json
{
  "ok": true,
  "liveSubscribers": 0
}
```

---

### `GET /devices`

Latest known state for devices, newest first.

**Query**

| Param | Type | Default | Notes |
|-------|------|---------|-------|
| `limit` | number | `100` | Clamped to `1..500` |

**Response `200`**

```json
{
  "devices": [
    {
      "deviceId": "veh-0001",
      "lat": 37.7749,
      "lon": -122.4194,
      "speedMps": 12.5,
      "headingDeg": 275,
      "accuracyM": 8,
      "lastSeenAt": "2026-03-17T19:00:00.000Z"
    }
  ]
}
```

**Example**

```bash
curl -s "http://localhost:8080/devices?limit=5" | jq .
```

---

### `GET /devices/:deviceId`

Single device latest state.

**Response `200`**

```json
{
  "device": {
    "deviceId": "veh-0001",
    "lat": 37.7749,
    "lon": -122.4194,
    "speedMps": 12.5,
    "headingDeg": 275,
    "accuracyM": 8,
    "lastSeenAt": "2026-03-17T19:00:00.000Z"
  }
}
```

**Response `404`**

```json
{ "error": "device not found" }
```

**Example**

```bash
curl -s "http://localhost:8080/devices/veh-0001" | jq .
```

---

### `GET /devices/:deviceId/track`

Historical points for a device.

**Query**

| Param | Type | Default | Notes |
|-------|------|---------|-------|
| `from` | ISO timestamp | now − 1 hour | Inclusive window start |
| `to` | ISO timestamp | now | Inclusive window end |
| `simplifyM` | number | `0` | Simplify tolerance in meters (`0` keeps all points) |

**Response `200`**

```json
{
  "deviceId": "veh-0001",
  "points": [
    {
      "recordedAt": "2026-03-17T18:55:00.000Z",
      "lon": -122.42,
      "lat": 37.775,
      "speedMps": 10.2,
      "headingDeg": 180,
      "accuracyM": 7
    }
  ]
}
```

**Response `400`** when `from` or `to` is not a valid timestamp.

**Example**

```bash
FROM=$(date -u -v-15M +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || date -u -d '15 minutes ago' +%Y-%m-%dT%H:%M:%SZ)
TO=$(date -u +%Y-%m-%dT%H:%M:%SZ)
curl -s "http://localhost:8080/devices/veh-0001/track?from=${FROM}&to=${TO}&simplifyM=15" | jq .
```

---

### `GET /nearby`

Devices within a radius of a point, ordered by distance ascending.

**Query**

| Param | Type | Default | Required |
|-------|------|---------|----------|
| `lon` | number | none | yes |
| `lat` | number | none | yes |
| `radiusM` | number | `1000` | no |
| `limit` | number | `100` | no (`1..500`) |

**Response `200`**

```json
{
  "devices": [
    {
      "deviceId": "veh-0001",
      "lat": 37.7749,
      "lon": -122.4194,
      "speedMps": 12.5,
      "headingDeg": 275,
      "accuracyM": 8,
      "lastSeenAt": "2026-03-17T19:00:00.000Z",
      "distanceM": 42.8
    }
  ]
}
```

**Response `400`** when `lon`, `lat`, or `radiusM` is not finite.

**Example**

```bash
curl -s "http://localhost:8080/nearby?lon=-122.4194&lat=37.7749&radiusM=5000&limit=20" | jq .
```

Keep radii honest. Large radii against large fleets dominate latency even with GiST indexes.

---

### `POST /geofences`

Create an active geofence from a GeoJSON Polygon.

**Request body**

```json
{
  "name": "depot-yard",
  "polygon": {
    "type": "Polygon",
    "coordinates": [
      [
        [-122.42, 37.77],
        [-122.41, 37.77],
        [-122.41, 37.78],
        [-122.42, 37.78],
        [-122.42, 37.77]
      ]
    ]
  }
}
```

Ring coordinates are `[lon, lat]`. The first and last positions should match.

**Response `201`**

```json
{
  "id": "3fa85f64-5717-4562-b3fc-2c963f66afa6",
  "name": "depot-yard"
}
```

**Response `400`** when `name` is missing or `polygon` is not a GeoJSON Polygon.

**Example**

```bash
curl -s -X POST http://localhost:8080/geofences \
  -H 'Content-Type: application/json' \
  -d @- <<'EOF'
{
  "name": "depot-yard",
  "polygon": {
    "type": "Polygon",
    "coordinates": [[
      [-122.42, 37.77],
      [-122.41, 37.77],
      [-122.41, 37.78],
      [-122.42, 37.78],
      [-122.42, 37.77]
    ]]
  }
}
EOF
```

---

### `POST /ingest`

Direct ingest path for local testing and k6 writers. Accepts one object or an array.

**Request body (single)**

```json
{
  "device_id": "veh-0001",
  "lat": 37.7749,
  "lon": -122.4194,
  "speed_mps": 12.5,
  "heading_deg": 275.0,
  "accuracy_m": 8.0,
  "recorded_at": "2026-03-17T19:00:00.000Z"
}
```

CamelCase aliases (`deviceId`, `speedMps`, `headingDeg`, `accuracyM`, `recordedAt`) are also accepted.

**Validation rules**

| Field | Rule |
|-------|------|
| `device_id` / `deviceId` | Required (1..128 chars) |
| `lat` | `-90..90` |
| `lon` | `-180..180` |
| `heading_deg` | `0..360` when present |
| `accuracy_m` | `>= 0` and must be `<= 500` when present |
| `recorded_at` | ISO datetime with offset when present (defaults to now) |

**Response `202`**

```json
{
  "accepted": 1,
  "rejected": 0,
  "transitions": 0,
  "errors": []
}
```

Successful HTTP ingest also publishes SSE `device.update` events for accepted device ids.

**Example**

```bash
curl -s -X POST http://localhost:8080/ingest \
  -H 'Content-Type: application/json' \
  -d @examples/telemetry.json | jq .
```

---

### `GET /live`

Server-Sent Events stream for live device updates.

**Response headers**

- `Content-Type: text/event-stream`
- Keepalive comment lines every 15 seconds

**Events**

1. `ready` on connect

```text
event: ready
data: {"id":"sse-1"}
```

2. `device.update` after HTTP ingest updates

```text
event: device.update
data: {"type":"device.update","device":{"deviceId":"veh-0001","lat":37.7749,"lon":-122.4194,"speedMps":12.5,"headingDeg":275,"accuracyM":8,"lastSeenAt":"2026-03-17T19:00:00.000Z"}}
```

**Example**

```bash
curl -N http://localhost:8080/live
```

Note: the Compose MQTT ingest worker writes to the database directly and does not push through this API process’s SSE hub. For live demos driven by MQTT, poll `/devices` or `/nearby`, or publish through `/ingest`.

## MQTT topic contract (ingest edge)

Not an HTTP endpoint, but part of the external API of the system:

```text
devices/{deviceId}/telemetry
```

Payload shape matches `/ingest`. On AWS IoT the device policy should allow publish only to the calling thing’s own topic.

## Status code summary

| Code | Meaning |
|------|---------|
| `200` | Successful read |
| `201` | Geofence created |
| `202` | Ingest accepted for processing (validation may still reject individual points) |
| `400` | Bad query or body |
| `404` | Device not found |
| `500` | Unhandled server error |

## Related docs

- [data-model.md](data-model.md)
- [local-development.md](local-development.md)
- [load-testing.md](load-testing.md)
