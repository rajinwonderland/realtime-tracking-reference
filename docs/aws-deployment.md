# AWS deployment

This guide deploys the cloud ingest path with the CDK stack in `infra/`, then wires devices and migrations so telemetry lands in PostGIS.

For stack internals and outputs, also read [../infra/README.md](../infra/README.md).

## What gets deployed

Stack name pattern: `RealtimeTracking-<env>` where `<env>` comes from `-c env=dev` or `-c env=prod`.

Resources:

- VPC with public, private (egress), and isolated subnets
- Aurora PostgreSQL Serverless v2 (writer, plus reader in `prod`)
- RDS Proxy in front of Aurora
- Secrets Manager secret for DB credentials
- Kinesis telemetry stream
- SQS dead-letter queue for ingest failures
- Node.js 22 ingest Lambda with Kinesis event source
- IoT topic rule: `devices/+/telemetry` → Kinesis
- IoT device publish policy scoped to the calling thing name

The HTTP API is not packaged as a separate ECS/Lambda service in this reference. Run it where you prefer (local against a bastion/proxy, ECS, App Runner, etc.) once you can reach the database.

## Prerequisites

- AWS account with permission to create VPC, RDS, Lambda, IoT, Kinesis, IAM, Secrets Manager
- Node.js 20+
- AWS CLI configured (`aws sts get-caller-identity` works)
- Docker available if CDK needs to bundle the Lambda (esbuild is listed in `infra` for local bundling)

## Deploy steps

### 1. Install and bootstrap

```bash
cd infra
npm install
npx cdk bootstrap
```

Bootstrap once per account/region.

### 2. Synthesize (optional sanity check)

```bash
npx cdk synth -c env=dev
```

### 3. Deploy

```bash
npx cdk deploy -c env=dev
```

For production-shaped defaults (more shards, reader instance, retain policies):

```bash
npx cdk deploy -c env=prod
```

Capture stack outputs:

- `StreamName`
- `DbProxyEndpoint`
- `DbSecretArn`
- `IngestFunctionName`
- `MqttTopicPattern`

### 4. Enable PostGIS on Aurora

Connect as the master/`tracker` user through a path that can reach the proxy or cluster (bastion, VPN, or temporary public break-glass you remove afterward).

```sql
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
```

Confirm:

```sql
SELECT PostGIS_Version();
```

### 5. Run application migrations

Build a `DATABASE_URL` from the secret and proxy endpoint.

```bash
# Example pattern. Pull username/password from Secrets Manager.
export DATABASE_URL="postgres://tracker:PASSWORD@PROXY_ENDPOINT:5432/tracking"
cd ..
npm run migrate
```

Expected: four rows in `schema_migrations` for the SQL files under `db/migrations/`.

### 6. Provision a test device in IoT Core

Create a thing, certificate, and keys using the AWS console or CLI. Attach the stack’s device policy (`realtime-tracking-<env>-device-publish`).

Policy intent:

- `iot:Connect` as the thing name
- `iot:Publish` only to `devices/<thingName>/telemetry`

### 7. Publish a test message

Use the AWS IoT MQTT test client or a device SDK:

- Topic: `devices/<thingName>/telemetry`
- Payload: see `examples/telemetry.json` (set `device_id` to the thing name)

Then verify:

1. Kinesis metrics show incoming records.
2. Ingest Lambda logs show accepted counts.
3. `devices` and `telemetry_points` contain the row.

## Environment differences

| Setting | `dev` | `prod` |
|---------|-------|--------|
| NAT gateways | 1 | 2 |
| Kinesis shards | 1 | 4 |
| Aurora readers | none | 1 scaled with writer |
| Serverless v2 min/max ACU | 0.5 / 2 | 1 / 8 |
| Lambda reserved concurrency | 5 | 50 |
| DB removal policy | DESTROY | RETAIN |

## Lambda configuration notes

The ingest function receives:

- `APP_ENV`
- `DB_HOST` (proxy endpoint)
- `DB_PORT`, `DB_NAME`, `DB_USER`
- `DB_SECRET_ARN`

On cold start it loads the password from Secrets Manager (`src/config/secrets.ts`) and builds the Postgres URL. It never needs a plaintext password in the template.

Event source defaults:

- Batch size `200`
- Max batching window `1s`
- Retry attempts `3`
- Failures to SQS DLQ
- Partial batch failure reporting enabled

## Networking checklist

- Lambda security group may egress to RDS Proxy on `5432`.
- Database sits in isolated subnets.
- Lambda sits in private subnets with egress (Secrets Manager + optional AWS APIs).
- Operators need a controlled path to the proxy for migrations (bastion or VPN). Do not leave the database publicly reachable.

## API against AWS data

Once migrations succeed:

1. Place the API in the VPC or open a secure tunnel to the proxy.
2. Set `DATABASE_URL` or discrete `DB_*` vars.
3. Set `APP_ENV=prod` (or `dev`) appropriately.
4. Put an auth layer in front before any public exposure.

## Tear down

```bash
cd infra
npx cdk destroy -c env=dev
```

`prod` retains the Aurora cluster by design. Delete retained resources manually if you truly want them gone.

## Hardening before real production

This stack is a teaching reference. Before production traffic:

- Add CloudWatch alarms on iterator age, Lambda errors, DLQ depth, and Aurora ACU
- Turn on AWS IoT Device Defender or at least tighter cert rotation procedures
- Restrict Secrets Manager and IAM further with SCPs / permission boundaries
- Add API authentication and rate limits
- Define backup and PITR expectations explicitly
- Document a retention job for monthly telemetry partitions

## Related docs

- [architecture.md](architecture.md)
- [data-model.md](data-model.md)
- [runbook.md](runbook.md)
- [../infra/README.md](../infra/README.md)
