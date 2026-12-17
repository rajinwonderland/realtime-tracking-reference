# Documentation index

Guides for the realtime GPS tracking reference on AWS IoT and PostGIS.

## Start here

1. [../README.md](../README.md). Project overview and quick start
2. [local-development.md](local-development.md). Run the stack on your laptop
3. [architecture.md](architecture.md). How the pieces fit together

## By topic

| Doc | Description |
|-----|-------------|
| [architecture.md](architecture.md) | Components, data flow, tradeoffs, scaling |
| [data-model.md](data-model.md) | Tables, indexes, partitions, SQL helpers |
| [api.md](api.md) | REST and SSE reference with examples |
| [local-development.md](local-development.md) | Compose, host workflows, debugging |
| [aws-deployment.md](aws-deployment.md) | CDK deploy, PostGIS, device certs |
| [load-testing.md](load-testing.md) | Simulator, k6, thresholds, interpretation |
| [runbook.md](runbook.md) | Incidents, recovery, partition maintenance |

## Companion READMEs

| Path | Focus |
|------|-------|
| [../infra/README.md](../infra/README.md) | CDK stack resources and outputs |
| [../load-tests/README.md](../load-tests/README.md) | How to run performance scripts |

## Suggested reading order

**Portfolio / interview walkthrough**

1. Root README
2. Architecture
3. Data model
4. Load testing

**Contributor**

1. Local development
2. API
3. Runbook

**Cloud bring-up**

1. AWS deployment
2. Infra README
3. Runbook (AWS playbooks)
