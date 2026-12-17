# Infrastructure (AWS CDK)

CDK app that deploys the cloud side of the realtime tracking reference.

Application code still lives in the repo root. This package only defines AWS resources and bundles the ingest Lambda from `../src/ingest/kinesis-lambda.ts`.

## Stack contents

| Resource | Purpose |
|----------|---------|
| VPC | Public, private-with-egress, and isolated subnets |
| Aurora PostgreSQL Serverless v2 | System of record (enable PostGIS after deploy) |
| RDS Proxy | Connection pooling and stable endpoint for Lambda |
| Secrets Manager secret | DB username/password (`realtime-tracking/<env>/db`) |
| Kinesis stream | Telemetry buffer, partition key = `device_id` |
| SQS DLQ | Poison / repeated ingest failures |
| Ingest Lambda | Validates and writes batches to PostGIS |
| IoT topic rule | `devices/+/telemetry` → Kinesis |
| IoT policy | Thing-scoped connect + publish |

Context flag:

```bash
-c env=dev   # default-shaped
-c env=prod  # more shards, reader, retain DB
```

## Commands

```bash
npm install
npx cdk bootstrap
npx cdk synth -c env=dev
npx cdk deploy -c env=dev
npx cdk diff -c env=dev
npx cdk destroy -c env=dev
```

Requires AWS credentials and a bootstrapped account/region.

## Outputs

After deploy, CloudFormation exports:

| Output | Use |
|--------|-----|
| `StreamName` | Confirm rule target / metrics |
| `DbProxyEndpoint` | Build `DATABASE_URL` for migrations and API |
| `DbSecretArn` | Fetch DB password |
| `IngestFunctionName` | Log and alarm target |
| `MqttTopicPattern` | `devices/{deviceId}/telemetry` |

## Post-deploy checklist

1. Enable `postgis` and `pgcrypto` on the cluster.
2. Run root `npm run migrate` through the proxy.
3. Create IoT things and certificates.
4. Attach `realtime-tracking-<env>-device-publish` to those certificates.
5. Publish a test payload and confirm Lambda + PostGIS.
6. Optional: point the HTTP API at the proxy over a private path.

Full narrative guide: [../docs/aws-deployment.md](../docs/aws-deployment.md).

## Lambda wiring

- Entry: `src/ingest/kinesis-lambda.ts`
- Bundling: `NodejsFunction` with esbuild (`esbuild` is a devDependency here)
- Secrets: password loaded at runtime from `DB_SECRET_ARN`
- Event source: batch size 200, 1s window, DLQ on failure

## Security notes

- Device policy scopes publish to the calling thing name only.
- DB is in isolated subnets. Lambda is private with egress.
- RDS Proxy requires TLS.
- This is a teaching reference. Add alarms, tighter IAM, backup policy, and API auth before production traffic.

## Related docs

- [../docs/architecture.md](../docs/architecture.md)
- [../docs/aws-deployment.md](../docs/aws-deployment.md)
- [../docs/runbook.md](../docs/runbook.md)
