#!/usr/bin/env node
import "source-map-support/register";
import * as cdk from "aws-cdk-lib";
import { TrackingStack } from "../lib/tracking-stack";

const app = new cdk.App();

const envName = String(app.node.tryGetContext("env") ?? "dev");
const account = process.env.CDK_DEFAULT_ACCOUNT;
const region = process.env.CDK_DEFAULT_REGION ?? "us-east-1";

new TrackingStack(app, `RealtimeTracking-${envName}`, {
  envName,
  env: { account, region },
  description: "Live GPS tracking reference: IoT Core, Kinesis, Lambda, Aurora PostGIS",
});
