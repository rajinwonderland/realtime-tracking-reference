# Realtime Tracking Reference

Reference architecture for live GPS tracking on **AWS IoT Core** and **PostGIS**, with a local Docker path and load tests.

I built this to show how a fleet telemetry pipeline can stay correct under retries and burst load while remaining simple enough to run on a laptop. Devices publish GPS points over MQTT. An IoT topic rule fans those messages into Kinesis. A Lambda consumer validates points, writes them into Aurora PostgreSQL with PostGIS through RDS Proxy, and records geofence enter and exit events. A small HTTP API serves latest positions, nearby search, track history, and SSE live updates.

## Why this exists

- Demonstrate a production-shaped ingest path without requiring a full fleet platform.
- Keep domain logic (validation, idempotent writes, geofence transitions) portable between local MQTT and AWS IoT.
- Make spatial query behavior measurable with k6 and a fleet simulator.

## Architecture at a glance

```text
GPS devices
    |  MQTT/TLS   topic: devices/{deviceId}/telemetry
    v
AWS IoT Core  --IoT Rule-->  Kinesis Data Streams
                                  |
                                  v
                         Lambda ingest worker
                                  |
                                  v
                     RDS Proxy -> Aurora PostgreSQL + PostGIS
                                  |
                                  v
                     Query API (REST + SSE live updates)
```

Locally, Mosquitto stands in for IoT Core and `src/ingest/local-mqtt-worker.ts` stands in for the Kinesis Lambda. The same validation and SQL builders are used in both paths.

## Documentation map

| Doc | Audience | Contents |
|-----|----------|----------|
| [docs/architecture.md](docs/architecture.md) | Engineers | Components, data flow, tradeoffs, scaling |
| [docs/data-model.md](docs/data-model.md) | Engineers / DBAs | Tables, indexes, partitions, retention |
| [docs/api.md](docs/api.md) | API consumers | REST and SSE reference with examples |
| [docs/local-development.md](docs/local-development.md) | Contributors | Compose setup, host runs, debugging |
| [docs/aws-deployment.md](docs/aws-deployment.md) | Operators | CDK deploy, PostGIS, device certs |
| [docs/load-testing.md](docs/load-testing.md) | Performance | Simulator, k6 scenarios, thresholds |
| [docs/runbook.md](docs/runbook.md) | On-call | Failures, recovery, partition maintenance |
| [infra/README.md](infra/README.md) | Infra | Stack resources and outputs |
| [load-tests/README.md](load-tests/README.md) | Performance | How to run and tune tests |

## Prerequisites

- Node.js 20 or newer
- Docker and Docker Compose
- Optional: [k6](https://k6.io/) for load tests
- Optional: AWS CLI and CDK bootstrap for cloud deploy

## Quick start (local)

```bash
cp .env.example .env
npm install
docker compose up --build -d
```

Compose starts PostGIS, Mosquitto, migrations, the ingest worker, and the API on port `8080`.

Smoke the API:

```bash
curl -s http://localhost:8080/health
npm run simulate -- --fleet=25 --durationSec=30
curl -s "http://localhost:8080/devices?limit=5" | jq .
curl -s "http://localhost:8080/nearby?lon=-122.4194&lat=37.7749&radiusM=5000" | jq .
```

Expected first success: `/health` returns `{"ok":true,...}` and `/devices` lists simulated vehicles after the fleet run.

For host-side API or migrate workflows, see [docs/local-development.md](docs/local-development.md).

## Configuration

Copy `.env.example` to `.env`. Important variables:

| Variable | Default | Purpose |
|----------|---------|---------|
| `APP_ENV` | `dev` | `dev`, `test`, or `prod` |
| `PORT` | `8080` | HTTP API port |
| `DATABASE_URL` | local Compose URL | Postgres connection string |
| `MQTT_URL` | `mqtt://localhost:1883` | Broker for local ingest and simulator |
| `MQTT_TOPIC` | `devices/+/telemetry` | Subscribe pattern for the local worker |
| `AWS_REGION` | `us-east-1` | Used by AWS SDK helpers |
| `CORS_ORIGIN` | `*` | Browser CORS allowlist |
| `DB_HOST` / `DB_PASSWORD` / `DB_SECRET_ARN` | unset | Discrete DB fields for Lambda or proxy access |

You can set either `DATABASE_URL` or `DB_HOST` plus `DB_PASSWORD`. On AWS the ingest Lambda loads the password from Secrets Manager via `DB_SECRET_ARN`.

## npm scripts

| Script | What it does |
|--------|----------------|
| `npm test` | Unit tests (Node test runner + tsx) |
| `npm run lint` | Typecheck with `tsc --noEmit` |
| `npm run api` | Start the HTTP API on the host |
| `npm run ingest:local` | Start the MQTT ingest worker on the host |
| `npm run migrate` | Apply `db/migrations` idempotently |
| `npm run simulate` | Publish a moving fleet over MQTT |
| `npm run loadtest:ingest` | k6 ingest + nearby mix |
| `npm run loadtest:track` | k6 track history queries |

## API surface (summary)

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/health` | Liveness |
| GET | `/devices` | Latest device states |
| GET | `/devices/:id` | One device |
| GET | `/devices/:id/track` | Historical track |
| GET | `/nearby` | Radius search via `ST_DWithin` |
| POST | `/geofences` | Create a GeoJSON polygon geofence |
| POST | `/ingest` | Direct ingest for local and load tests |
| GET | `/live` | SSE stream of device updates |

Full request and response examples live in [docs/api.md](docs/api.md).

Telemetry payload (MQTT or `/ingest`):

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

A checked-in sample is in [`examples/telemetry.json`](examples/telemetry.json).

## Load tests (summary)

```bash
npm run simulate -- --broker=mqtt://localhost:1883 --fleet=100 --intervalMs=1000 --durationSec=120
k6 run -e BASE_URL=http://localhost:8080 -e INGEST_RATE=200 load-tests/k6/ingest-and-query.js
k6 run -e BASE_URL=http://localhost:8080 load-tests/k6/track-query.js
```

Details and how to interpret thresholds are in [docs/load-testing.md](docs/load-testing.md).

## AWS deploy (summary)

```bash
cd infra
npm install
npx cdk bootstrap
npx cdk deploy -c env=dev
```

Then enable PostGIS, run migrations through RDS Proxy, create IoT things, and attach the device publish policy. Step-by-step instructions are in [docs/aws-deployment.md](docs/aws-deployment.md).

## Tests

```bash
npm test
npm run lint
```

Coverage focuses on telemetry validation, batch SQL builders, geofence transitions, config loading, and Kinesis payload decoding.

## Repository layout

```text
src/
  api/           HTTP server, routes, SSE hub
  config/        Environment loading and Secrets Manager hydration
  db/            Pool and repository helpers
  domain/        Validation, batch SQL, geofence logic
  ingest/        MQTT worker, Kinesis handler, Lambda entrypoint
db/migrations/   PostGIS schema, partitions, SQL helpers
infra/           AWS CDK reference stack
load-tests/      Fleet simulator and k6 scenarios
docs/            Architecture and ops documentation
examples/        Sample payloads
ops/             Local Mosquitto config
scripts/         Migration runner
tests/           Unit tests
```

## Design choices worth copying

- Kinesis partition key equals `device_id` so a single device stays ordered on one shard while the fleet can still burst.
- Idempotent inserts on `(device_id, recorded_at)` and monotonic device upserts tolerate retries and late arrivals.
- `GEOGRAPHY` plus GiST indexes power live positions and geofences. BRIN on `recorded_at` fits append-heavy history.
- Monthly partitions keep vacuum and retention operable as telemetry grows.

## What this is not

This is a teaching and portfolio reference, not a turnkey SaaS. Before production use you still need operator auth on the API, stricter IoT provisioning, alarms, backups, and a retention policy that matches your compliance needs.

## License

Private reference project unless you add an explicit license file.
