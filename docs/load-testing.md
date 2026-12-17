# Load testing

Load tests answer two questions:

1. Can the ingest path accept a realistic fleet publish rate without losing correctness?
2. Do nearby and track queries stay inside latency budgets while writes are happening?

Artifacts live under `load-tests/`. Also see [../load-tests/README.md](../load-tests/README.md).

## Prerequisites

- Local stack healthy (`docker compose up --build -d` and `/health` ok)
- Node deps installed (`npm install`)
- [k6](https://k6.io/) installed for HTTP scenarios (`k6 version`)

## Test building blocks

### MQTT fleet simulator

`load-tests/fleet-simulator.ts` publishes moving vehicles to Mosquitto (or any MQTT broker).

```bash
npm run simulate -- --fleet=100 --intervalMs=1000 --durationSec=120
```

Behavior:

- Devices are named `veh-0001`, `veh-0002`, ...
- Each tick performs a mild random walk around an origin (default San Francisco).
- Speeds stay in a city-ish band so nearby queries see clustered points.
- QoS 1 publish to `devices/{deviceId}/telemetry`

Use this to warm PostGIS before k6 readers, or to stress the MQTT ingest worker directly.

### k6 ingest + nearby mix

`load-tests/k6/ingest-and-query.js`

- Writers hit `POST /ingest` at a constant arrival rate.
- Readers hit `GET /nearby` after a short warmup delay.

```bash
k6 run \
  -e BASE_URL=http://localhost:8080 \
  -e INGEST_RATE=200 \
  -e FLEET_SIZE=100 \
  -e DURATION=2m \
  -e READER_VUS=10 \
  load-tests/k6/ingest-and-query.js
```

Or:

```bash
npm run loadtest:ingest
```

Default thresholds:

| Metric | Budget |
|--------|--------|
| `ingest_latency_ms` p95 / p99 | `< 250ms` / `< 500ms` |
| `nearby_latency_ms` p95 / p99 | `< 300ms` / `< 750ms` |
| `http_req_failed` | `< 1%` |
| `ingest_rejects` | `< 50` counts |

### k6 track queries

`load-tests/k6/track-query.js`

```bash
k6 run \
  -e BASE_URL=http://localhost:8080 \
  -e FLEET_SIZE=100 \
  -e VUS=15 \
  -e DURATION=2m \
  load-tests/k6/track-query.js
```

Or:

```bash
npm run loadtest:track
```

Default thresholds:

| Metric | Budget |
|--------|--------|
| `track_latency_ms` p95 / p99 | `< 400ms` / `< 900ms` |
| `http_req_failed` | `< 2%` |

Warm the fleet first so tracks are not empty windows.

## Recommended protocol

1. Start Compose and confirm `/health`.
2. Warm with the simulator for 1 to 2 minutes:

```bash
npm run simulate -- --fleet=100 --durationSec=120
```

3. Run ingest + nearby k6.
4. Run track k6 against the same fleet ids.
5. Capture:
   - k6 summary (p95/p99, error rate)
   - ingest worker logs (`accepted` / `rejected`)
   - optional `psql` counts for `devices` and `telemetry_points`

On AWS, also capture:

- Kinesis `GetRecords.IteratorAgeMilliseconds`
- Lambda errors, throttles, concurrent executions
- Aurora ACU and CPU
- DLQ depth

## Interpreting results

| Observation | Likely cause | Next knob |
|-------------|--------------|-----------|
| High ingest latency on `/ingest` | DB write contention or host CPU | Lower `INGEST_RATE`, confirm indexes, raise Aurora ACU on AWS |
| High nearby latency | Radius too large or cold cache | Lower `radiusM`, confirm GiST index, reduce fleet spread |
| Rising `ingest_rejects` | Invalid payloads or accuracy filter | Inspect k6 payload shape and accuracy values |
| Track latency high, ingest fine | Wide time windows or missing partitions | Narrow window, set `simplifyM`, check partitions |
| MQTT simulator publishes but k6 looks empty | You warmed MQTT while k6 writes HTTP only | That is fine. For shared state, run both against the same DB |

## Sizing experiments worth running

1. **Write ceiling:** raise `INGEST_RATE` until p95 crosses budget, then back off 20%.
2. **Read under write:** fix write rate, raise `READER_VUS`, watch nearby p95.
3. **Fleet cardinality:** hold rate constant, increase `FLEET_SIZE` to see index and upsert behavior with more keys.
4. **Track simplify:** compare `simplifyM=0` vs `15` vs `50` on the same window.

## Correctness checks during load

Load tests should not only be fast. Spot-check:

```bash
curl -s "http://localhost:8080/devices/veh-0001" | jq .
psql "$DATABASE_URL" -c "SELECT COUNT(*) FROM telemetry_points"
psql "$DATABASE_URL" -c "SELECT device_id, last_seen_at FROM devices ORDER BY last_seen_at DESC LIMIT 5"
```

Duplicate `/ingest` posts with the same `device_id` + `recorded_at` should not inflate history counts thanks to `ON CONFLICT DO NOTHING`.

## Safety notes

- Do not point these scripts at a production API without an explicit allowlist and rate agreement.
- Local Mosquitto allows anonymous publish. AWS IoT must not.
- k6 `/ingest` bypasses MQTT on purpose so HTTP write path latency is measurable.

## Related docs

- [local-development.md](local-development.md)
- [api.md](api.md)
- [runbook.md](runbook.md)
