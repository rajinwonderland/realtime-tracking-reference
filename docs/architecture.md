# Architecture

## Purpose

This reference shows a live GPS tracking pipeline that can:

1. Ingest high-frequency device telemetry with per-device ordering.
2. Persist current state and queryable history in PostGIS.
3. Detect geofence enter and exit at write time.
4. Serve nearby search, track reconstruction, and live updates.
5. Run locally without AWS, then promote the same domain logic to IoT Core, Kinesis, and Lambda.

## Context

Fleet and field systems often fail in the same places: duplicate deliveries after retries, out-of-order pings overwriting newer state, and spatial queries that look fine in demos then collapse under radius scans. This architecture optimizes for those failure modes first.

## High-level design

```mermaid
flowchart LR
  subgraph devices [Devices]
    D[GPS publishers]
  end

  subgraph edge [Ingest edge]
    IOT[AWS IoT Core]
    MOS[Local Mosquitto]
  end

  subgraph buffer [Buffer and fan-in]
    KIN[Kinesis Data Streams]
    WORK[Local MQTT worker]
  end

  subgraph compute [Compute]
    LAM[Ingest Lambda]
  end

  subgraph data [Data plane]
    PROXY[RDS Proxy]
    PG[(Aurora PostgreSQL + PostGIS)]
  end

  subgraph serve [Query plane]
    API[HTTP API + SSE]
  end

  D -->|MQTT TLS| IOT
  D -->|MQTT local| MOS
  IOT -->|IoT Rule partitionKey=device_id| KIN
  KIN --> LAM
  MOS --> WORK
  LAM --> PROXY
  WORK --> PROXY
  PROXY --> PG
  API --> PG
```

### Local vs AWS mapping

| Concern | Local | AWS |
|---------|-------|-----|
| Device broker | Eclipse Mosquitto | AWS IoT Core |
| Buffer / ordering | In-process batch queue | Kinesis (partition key = `device_id`) |
| Consumer | `local-mqtt-worker.ts` | `kinesis-lambda.ts` |
| Database | Compose PostGIS 16 | Aurora PostgreSQL Serverless v2 + PostGIS |
| Connection pooling | `pg` Pool | RDS Proxy in front of Aurora |
| Query API | Express in Compose or on host | Same code, deploy separately as needed |

Shared modules:

- `src/domain/validation.ts` payload parsing and accuracy gate
- `src/domain/batch.ts` idempotent and monotonic SQL builders
- `src/domain/geofence.ts` enter and exit detection
- `src/db/repository.ts` transactional write path

## Component responsibilities

### Devices

Publish JSON telemetry to `devices/{deviceId}/telemetry`.

Recommended fields:

- `device_id` (or rely on the topic segment)
- `lat`, `lon` in WGS84
- `speed_mps`, `heading_deg`, `accuracy_m`
- `recorded_at` as an ISO-8601 timestamp with offset

### AWS IoT Core

- Authenticates thing certificates.
- Enforces a publish-only policy scoped to that thing’s topic.
- Runs an IoT SQL rule that selects the payload, adds `device_id` from `topic(2)`, adds `iot_received_at`, and puts the record on Kinesis.

### Kinesis Data Streams

- Absorbs fleet bursts so Lambda concurrency does not have to match peak publish rate one-for-one.
- Uses `device_id` as the partition key so one device’s records stay on one shard.
- Retains records long enough for short outages and replay (24 hours in the reference stack).

### Ingest Lambda / local worker

1. Decode records (base64 JSON on Kinesis, UTF-8 JSON on MQTT).
2. Validate coordinates and accuracy.
3. Deduplicate on `(deviceId, recordedAt)`.
4. Load active geofences and compute transitions.
5. In one transaction: insert telemetry, upsert devices, insert geofence events.

Rejected records are counted and logged. On AWS, repeated hard failures can land in the SQS DLQ attached to the event source mapping.

### PostGIS

Stores:

- Hot last-known state in `devices`
- Append-only history in partitioned `telemetry_points`
- Geofence polygons and transition events

See [data-model.md](data-model.md) for schema detail.

### Query API

Read path for operator UIs and load tests:

- Latest fleet and single-device state
- Nearby search with `ST_DWithin`
- Time-bounded tracks with optional simplification
- Geofence creation
- Direct `/ingest` for local testing without MQTT
- SSE `/live` for push updates after HTTP ingest

## Data flow (happy path)

1. Device publishes a fix.
2. Broker accepts the message.
3. Rule or local worker batches the payload.
4. Validator accepts the point (`accuracy_m` null or `<= 500`).
5. Writer appends history and updates current state if the point is newer.
6. If the point crosses a geofence boundary, an `enter` or `exit` row is stored.
7. API clients read state or subscribe to SSE.

## Ordering and delivery semantics

Transport is **at-least-once**. Exactly-once *effects* come from application keys:

| Mechanism | Effect |
|-----------|--------|
| Unique `(device_id, recorded_at)` | Duplicate history inserts become no-ops |
| Monotonic device upsert (`EXCLUDED.last_seen_at >= devices.last_seen_at`) | Older late arrivals cannot clobber newer state |
| Kinesis partition key = `device_id` | Per-device ordering inside a shard under normal conditions |

Out-of-order across batches is still possible after retries. That is why monotonic upserts matter even with partition keys.

## Key decisions and tradeoffs

### IoT + Kinesis instead of devices writing Postgres

**Decision:** devices never open database connections.

**Why:** credential blast radius stays small, backpressure moves to the stream, and schema evolution stays server-side.

**Tradeoff:** operational surface includes IoT rules and stream lag monitoring.

### Geography type instead of geometry for live positions

**Decision:** store points and polygons as `GEOGRAPHY(..., 4326)`.

**Why:** meter-based `ST_DWithin` matches product language (radius in meters) without constant projection juggling.

**Tradeoff:** some analytic workflows prefer projected geometry. Track simplification already transforms to Web Mercator when needed.

### Write-time geofence transitions

**Decision:** compute enter and exit during ingest.

**Why:** dashboards should not re-derive transitions on every poll. Events become an append-only audit log.

**Tradeoff:** geofence edits do not retroactively rewrite history. That is usually what you want.

### Monthly partitions on telemetry

**Decision:** range-partition `telemetry_points` by `recorded_at`.

**Why:** retention becomes `DROP TABLE` of old partitions. Vacuum stays bounded.

**Tradeoff:** you must create future partitions before the month boundary (see the runbook).

### SSE instead of full WebSocket fan-out service

**Decision:** keep live updates as SSE from the API process.

**Why:** enough for demos and single-region operator maps without a separate pub/sub tier.

**Tradeoff:** horizontal API scaling needs a shared bus (Redis, IoT, AppSync) before multi-instance fan-out is correct.

## Failure modes

| Failure | What you see | Mitigation |
|---------|--------------|------------|
| Bad GPS accuracy | Ingest rejects with accuracy error | Fix device noise or raise threshold deliberately |
| Poison JSON on the stream | Lambda errors, DLQ depth rises | Fix payload, then limited redrive |
| Shard hot key (one huge device id cardinality mistake) | Iterator age on one shard | Keep partition key = real device id, add shards for fleet growth |
| Aurora connection storms | Auth or connection errors under Lambda scale | RDS Proxy (included), tune pool and concurrency |
| Missing month partition | Inserts fall into DEFAULT or fail depending on setup | Pre-create partitions on a schedule |
| Oversized nearby radius | p95 nearby latency blows up | Product-limit radius, confirm GiST index |

## Scaling guide

| Signal | First response |
|--------|----------------|
| Kinesis iterator age rising | Add shards. Keep partition key = `device_id`. |
| Lambda throttling | Raise reserved concurrency. Keep batch window small for freshness. |
| Aurora write CPU high | Confirm batch inserts. Raise Serverless v2 max ACU. |
| Track queries slow | Narrow `from`/`to`. Raise `simplifyM`. Confirm partitions and indexes. |
| Storage growth | Drop partitions older than retention. |

## Cost posture

- IoT Core basic ingest plus Kinesis avoids always-on ingest fleets.
- Aurora Serverless v2 can sit at low ACU in `dev`.
- RDS Proxy costs money but prevents Lambda connection storms.
- Local Compose covers functional and many performance questions before you burn cloud budget.

## Security baseline

- Device certificates with topic scoped to `devices/${iot:Connection.Thing.ThingName}/telemetry`
- Kinesis encryption and Secrets Manager for DB credentials
- Lambda in private subnets, database in isolated subnets
- TLS required on RDS Proxy
- Anonymous MQTT only in local Mosquitto for demos

This reference API does not implement end-user authentication. Add an auth layer before exposing it beyond a trusted network.

## Related docs

- [data-model.md](data-model.md)
- [aws-deployment.md](aws-deployment.md)
- [load-testing.md](load-testing.md)
- [runbook.md](runbook.md)
