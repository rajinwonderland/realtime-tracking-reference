# Load tests

Tools for stressing ingest and spatial queries against the local (or otherwise reachable) API and MQTT broker.

Detailed protocol and interpretation: [../docs/load-testing.md](../docs/load-testing.md).

## Contents

| Path | Role |
|------|------|
| `fleet-simulator.ts` | MQTT publisher for a moving fleet |
| `k6/ingest-and-query.js` | Constant-rate `/ingest` writers + `/nearby` readers |
| `k6/track-query.js` | Concurrent `/devices/:id/track` readers |

## Quick start

Warm over MQTT:

```bash
npm run simulate -- --fleet=100 --intervalMs=1000 --durationSec=120
```

HTTP write/read mix:

```bash
k6 run -e BASE_URL=http://localhost:8080 -e INGEST_RATE=200 load-tests/k6/ingest-and-query.js
```

Track history:

```bash
k6 run -e BASE_URL=http://localhost:8080 load-tests/k6/track-query.js
```

Convenience scripts from repo root:

```bash
npm run loadtest:ingest
npm run loadtest:track
```

## Simulator flags

```bash
npm run simulate -- \
  --broker=mqtt://localhost:1883 \
  --fleet=100 \
  --intervalMs=1000 \
  --durationSec=120 \
  --lat=37.7749 \
  --lon=-122.4194
```

Devices publish to `devices/veh-XXXX/telemetry` with QoS 1.

## k6 environment variables

**ingest-and-query.js**

| Variable | Default | Meaning |
|----------|---------|---------|
| `BASE_URL` | `http://localhost:8080` | API base |
| `INGEST_RATE` | `200` | Posts per second |
| `FLEET_SIZE` | `100` | Distinct device ids |
| `DURATION` | `2m` | Scenario length |
| `READER_VUS` | `10` | Nearby readers |

**track-query.js**

| Variable | Default | Meaning |
|----------|---------|---------|
| `BASE_URL` | `http://localhost:8080` | API base |
| `FLEET_SIZE` | `100` | Device id space |
| `VUS` | `15` | Virtual users |
| `DURATION` | `2m` | Scenario length |

## Thresholds

Tuned for a healthy local Compose stack on a developer machine. If your laptop is smaller, lower rates before changing application code.

- Ingest p95 under 250ms
- Nearby p95 under 300ms
- Track p95 under 400ms
- Low HTTP failure rate

## Tips

1. Warm data before track tests.
2. Keep nearby radii realistic.
3. Use `/ingest` in k6 when you want to measure the HTTP + SQL path without MQTT variance.
4. Use the simulator when you want to exercise the MQTT worker batching path.

## Related docs

- [../docs/load-testing.md](../docs/load-testing.md)
- [../docs/api.md](../docs/api.md)
- [../docs/runbook.md](../docs/runbook.md)
