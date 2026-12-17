# Local development

This guide gets the full local stack running and explains how to work on the TypeScript services without fighting Compose.

## Prerequisites

- Node.js 20+
- npm
- Docker Desktop (or another Compose-capable engine)
- Optional: `jq`, `psql`, `k6`

Confirm tools:

```bash
node -v
docker compose version
```

## First-time setup

```bash
cp .env.example .env
npm install
docker compose up --build -d
docker compose ps
curl -s http://localhost:8080/health
```

Compose services:

| Service | Role | Host port |
|---------|------|-----------|
| `postgis` | PostgreSQL 16 + PostGIS | `5432` |
| `mosquitto` | MQTT broker | `1883` |
| `migrate` | Applies SQL migrations then exits | none |
| `api` | HTTP API | `8080` |
| `ingest` | MQTT to PostGIS worker | none |

## Environment

`.env` is used by host-side npm scripts. Compose services set their own environment in `docker-compose.yml` and talk to each other on the Compose network (`postgis`, `mosquitto`).

Host-side defaults that match Compose:

```bash
export APP_ENV=dev
export DATABASE_URL=postgres://tracker:tracker@localhost:5432/tracking
export MQTT_URL=mqtt://localhost:1883
export PORT=8080
```

## Common workflows

### Run everything in Compose

Best for demos and end-to-end checks.

```bash
docker compose up --build -d
npm run simulate -- --fleet=25 --durationSec=30
curl -s "http://localhost:8080/devices?limit=5" | jq .
```

### Run API on the host against Compose data plane

Useful when iterating on routes.

```bash
docker compose up -d postgis mosquitto migrate
export DATABASE_URL=postgres://tracker:tracker@localhost:5432/tracking
npm run migrate
npm run api
```

If Compose `api` is already bound to `8080`, stop it first:

```bash
docker compose stop api
```

### Run ingest worker on the host

```bash
docker compose up -d postgis mosquitto migrate
export DATABASE_URL=postgres://tracker:tracker@localhost:5432/tracking
export MQTT_URL=mqtt://localhost:1883
npm run ingest:local
```

### Apply migrations only

```bash
export DATABASE_URL=postgres://tracker:tracker@localhost:5432/tracking
npm run migrate
```

Migrations are tracked in `schema_migrations`. Re-running is safe.

## Verifying the database

```bash
psql postgres://tracker:tracker@localhost:5432/tracking -c '\dt'
psql postgres://tracker:tracker@localhost:5432/tracking -c 'SELECT COUNT(*) FROM devices'
psql postgres://tracker:tracker@localhost:5432/tracking -c 'SELECT * FROM schema_migrations ORDER BY filename'
```

## Publishing sample telemetry

Using the HTTP path:

```bash
curl -s -X POST http://localhost:8080/ingest \
  -H 'Content-Type: application/json' \
  -d @examples/telemetry.json | jq .
```

Using the fleet simulator (MQTT):

```bash
npm run simulate -- --fleet=10 --intervalMs=1000 --durationSec=20
```

Simulator flags:

| Flag | Default | Meaning |
|------|---------|---------|
| `--broker=` | `MQTT_URL` or `mqtt://localhost:1883` | Broker URL |
| `--fleet=` | `50` | Number of vehicles |
| `--intervalMs=` | `1000` | Publish period |
| `--durationSec=` | `60` | How long to run |
| `--lat=` / `--lon=` | SF downtown | Origin for the random walk |

## Tests and typecheck

```bash
npm test
npm run lint
```

Tests do not require Docker. They cover pure domain and config logic.

## Logs and debugging

```bash
docker compose logs -f api ingest
docker compose logs migrate
```

Healthy ingest lines look like:

```json
{"msg":"batch_flushed","accepted":50,"rejected":0,"transitions":0}
```

If MQTT messages arrive but devices stay empty:

1. Confirm ingest is subscribed (`subscribed topic=devices/+/telemetry`).
2. Confirm migrate completed (`schema_migrations` has four SQL files).
3. Publish one known-good payload with `/ingest` to isolate MQTT from SQL.

## Resetting local state

Destructive. Deletes the PostGIS volume.

```bash
docker compose down -v
docker compose up --build -d
```

## Project layout for day-to-day edits

| Path | Change when you are working on |
|------|--------------------------------|
| `src/domain/` | Validation, SQL builders, geofences |
| `src/ingest/` | MQTT or Kinesis consumer behavior |
| `src/api/` | HTTP routes and SSE |
| `db/migrations/` | Schema (add a new numbered file, do not rewrite applied ones lightly) |
| `load-tests/` | Simulator and k6 scenarios |
| `infra/` | AWS resources |

Keep modules under roughly 200 to 300 lines. Prefer extending domain helpers over growing route handlers.

## Related docs

- [api.md](api.md)
- [load-testing.md](load-testing.md)
- [runbook.md](runbook.md)
