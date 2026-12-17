# Runbook

Operational procedures for the realtime tracking reference. Use this when the local stack misbehaves, load tests fail thresholds, or the AWS ingest path starts alarming.

## When to use this runbook

- Local Compose services unhealthy
- Telemetry accepted at the broker but missing in PostGIS
- Nearby or track latency regressions
- AWS Lambda / Kinesis / DLQ issues
- Month-boundary partition work

## Access prerequisites

**Local**

- Docker Compose
- `curl`
- Optional `psql`, `jq`

**AWS**

- CloudWatch read access
- Ability to read the DB secret and connect through bastion/VPN to RDS Proxy
- IoT and Lambda read access for the target account/region

## Local stack procedures

### Start

```bash
docker compose up --build -d
docker compose ps
curl -s http://localhost:8080/health
```

### Tail logs

```bash
docker compose logs -f api ingest
```

### Stop

```bash
docker compose down
```

### Hard reset (deletes DB volume)

```bash
docker compose down -v
docker compose up --build -d
```

## Health signals

| Signal | Healthy look |
|--------|----------------|
| `GET /health` | `{"ok":true,...}` |
| Ingest logs | periodic `batch_flushed` with `rejected` near 0 |
| `schema_migrations` | four applied SQL filenames |
| k6 summary | thresholds green |
| AWS iterator age | stable and low for your publish rate |
| AWS DLQ depth | 0 or explained |

## Incident playbooks

### Ingest accepts MQTT but `/devices` is empty

1. Confirm ingest logs show `batch_flushed`.
2. Confirm migrations applied:

```bash
psql postgres://tracker:tracker@localhost:5432/tracking \
  -c 'SELECT * FROM schema_migrations ORDER BY filename'
```

3. Publish one known-good HTTP payload to isolate MQTT from SQL:

```bash
curl -s -X POST http://localhost:8080/ingest \
  -H 'Content-Type: application/json' \
  -d @examples/telemetry.json | jq .
```

4. If HTTP ingest works but MQTT does not, restart ingest and confirm subscribe logs for `devices/+/telemetry`.
5. If HTTP ingest fails, inspect API/migrate logs and Postgres connectivity.

**Rollback / recovery:** fix config, re-run migrate, republish. No data rollback needed for an empty table.

### `accuracy_m exceeds 500m threshold`

The validator drops poor GPS fixes on purpose so bad accuracy never becomes “truth” in PostGIS.

1. Inspect producer payloads.
2. Fix firmware or simulator noise.
3. Only raise the threshold in `src/domain/validation.ts` if product owners accept lower spatial quality.

### Nearby queries timeout or miss p95 under load

1. Confirm index exists:

```sql
SELECT indexname FROM pg_indexes WHERE tablename = 'devices';
```

2. Lower `radiusM` in clients and k6.
3. Confirm the working set fits memory / Aurora ACU.
4. Re-run `load-tests/k6/ingest-and-query.js` and watch `nearby_latency_ms`.
5. If only cold queries are slow, warm with a short simulator run first.

### Track queries slow

1. Narrow `from` / `to`.
2. Pass `simplifyM` (start with `15`).
3. Confirm the time range lands in existing monthly partitions.
4. Check `telemetry_points_device_time_idx` is present.

### Kinesis Lambda errors in AWS

1. Check ingest DLQ depth and recent Lambda error logs.
2. Confirm the Lambda security group can reach RDS Proxy on port `5432`.
3. Confirm `DB_SECRET_ARN` resolves and the password hydrates at cold start.
4. Confirm PostGIS extensions and migrations exist.
5. Identify poison payloads (invalid JSON, missing coords).
6. Re-drive DLQ messages only after the poison cause is fixed.

**Rollback:** disable the IoT rule or Lambda event source if writes are corrupting state (unlikely given idempotent keys). Fix forward, then re-enable.

### Aurora connection errors under load

1. Confirm RDS Proxy is the endpoint in use (not the direct cluster writer from Lambda).
2. Lower Lambda reserved concurrency temporarily.
3. Raise Serverless v2 max ACU if CPU-bound rather than connection-bound.
4. Check for transaction leaks in custom code changes around `ingestTelemetryBatch`.

## Load test protocol (ops view)

1. Warm the fleet with the MQTT simulator for 1 to 2 minutes.
2. Run ingest + nearby k6.
3. Run track-query k6 against devices that now have history.
4. Record p95/p99, error rate, accepted vs rejected.
5. On AWS also record Aurora ACU and Kinesis iterator age.

Details: [load-testing.md](load-testing.md).

## Partition maintenance

### Add next month

Before month-end, create the next partition (adjust dates):

```sql
CREATE TABLE IF NOT EXISTS telemetry_points_2026_05
  PARTITION OF telemetry_points
  FOR VALUES FROM ('2026-05-01') TO ('2026-06-01');
```

The seed migration `003_partitions.sql` creates a short rolling window. Production should automate this on a calendar schedule.

### Drop for retention

```sql
DROP TABLE IF EXISTS telemetry_points_2025_01;
```

Prefer drop of whole partitions over mass `DELETE`.

### Verify DEFAULT is not silently absorbing live traffic

```sql
SELECT COUNT(*) FROM telemetry_points_default;
```

If this grows during normal months, a named partition is missing.

## Escalation

This is a reference project, so escalation is whatever ownership model you assign. A practical ladder:

1. Engineer who changed ingest/API/SQL most recently
2. Owner of the AWS account / VPC networking
3. DBA or data platform contact for Aurora/PostGIS performance

Include in any handoff:

- Environment (`local` / `dev` / `prod`)
- First broken symptom and timestamp
- Relevant logs (ingest flush lines, Lambda request ids)
- Whether DLQ depth is rising
- Last successful migrate version list

## Related docs

- [local-development.md](local-development.md)
- [aws-deployment.md](aws-deployment.md)
- [architecture.md](architecture.md)
