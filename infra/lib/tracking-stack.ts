import * as path from "node:path";
import * as cdk from "aws-cdk-lib";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as iam from "aws-cdk-lib/aws-iam";
import * as iot from "aws-cdk-lib/aws-iot";
import * as kinesis from "aws-cdk-lib/aws-kinesis";
import * as lambda from "aws-cdk-lib/aws-lambda";
import { NodejsFunction } from "aws-cdk-lib/aws-lambda-nodejs";
import * as lambdaEventSources from "aws-cdk-lib/aws-lambda-event-sources";
import * as logs from "aws-cdk-lib/aws-logs";
import * as rds from "aws-cdk-lib/aws-rds";
import * as secretsmanager from "aws-cdk-lib/aws-secretsmanager";
import * as sqs from "aws-cdk-lib/aws-sqs";
import { Construct } from "constructs";

export type TrackingStackProps = cdk.StackProps & {
  envName: string;
};

export class TrackingStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: TrackingStackProps) {
    super(scope, id, props);

    const isProd = props.envName === "prod";

    const vpc = new ec2.Vpc(this, "Vpc", {
      maxAzs: 2,
      natGateways: isProd ? 2 : 1,
      subnetConfiguration: [
        { name: "public", subnetType: ec2.SubnetType.PUBLIC, cidrMask: 24 },
        {
          name: "private",
          subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS,
          cidrMask: 24,
        },
        {
          name: "isolated",
          subnetType: ec2.SubnetType.PRIVATE_ISOLATED,
          cidrMask: 24,
        },
      ],
    });

    const dbSecret = new secretsmanager.Secret(this, "DbSecret", {
      secretName: `realtime-tracking/${props.envName}/db`,
      generateSecretString: {
        secretStringTemplate: JSON.stringify({ username: "tracker" }),
        generateStringKey: "password",
        excludePunctuation: true,
        passwordLength: 32,
      },
    });

    const dbSecurityGroup = new ec2.SecurityGroup(this, "DbSg", {
      vpc,
      description: "Aurora PostGIS access",
      allowAllOutbound: true,
    });

    const lambdaSecurityGroup = new ec2.SecurityGroup(this, "LambdaSg", {
      vpc,
      description: "Ingest Lambda egress to RDS Proxy",
      allowAllOutbound: true,
    });

    dbSecurityGroup.addIngressRule(
      lambdaSecurityGroup,
      ec2.Port.tcp(5432),
      "Lambda via RDS Proxy",
    );

    const database = new rds.DatabaseCluster(this, "Aurora", {
      engine: rds.DatabaseClusterEngine.auroraPostgres({
        version: rds.AuroraPostgresEngineVersion.VER_16_6,
      }),
      credentials: rds.Credentials.fromSecret(dbSecret),
      defaultDatabaseName: "tracking",
      writer: rds.ClusterInstance.serverlessV2("writer"),
      readers: isProd
        ? [rds.ClusterInstance.serverlessV2("reader", { scaleWithWriter: true })]
        : [],
      serverlessV2MinCapacity: isProd ? 1 : 0.5,
      serverlessV2MaxCapacity: isProd ? 8 : 2,
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      securityGroups: [dbSecurityGroup],
      storageEncrypted: true,
      cloudwatchLogsExports: ["postgresql"],
      removalPolicy: isProd
        ? cdk.RemovalPolicy.RETAIN
        : cdk.RemovalPolicy.DESTROY,
    });

    const proxy = database.addProxy("RdsProxy", {
      secrets: [dbSecret],
      vpc,
      securityGroups: [dbSecurityGroup],
      requireTLS: true,
      iamAuth: false,
    });

    const stream = new kinesis.Stream(this, "TelemetryStream", {
      streamName: `realtime-tracking-${props.envName}-telemetry`,
      shardCount: isProd ? 4 : 1,
      retentionPeriod: cdk.Duration.hours(24),
      encryption: kinesis.StreamEncryption.MANAGED,
    });

    const dlq = new sqs.Queue(this, "IngestDlq", {
      queueName: `realtime-tracking-${props.envName}-ingest-dlq`,
      retentionPeriod: cdk.Duration.days(14),
      encryption: sqs.QueueEncryption.KMS_MANAGED,
    });

    const ingestFn = new NodejsFunction(this, "IngestFn", {
      functionName: `realtime-tracking-${props.envName}-ingest`,
      entry: path.join(__dirname, "../../src/ingest/kinesis-lambda.ts"),
      handler: "handler",
      runtime: lambda.Runtime.NODEJS_22_X,
      timeout: cdk.Duration.seconds(60),
      memorySize: 512,
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      securityGroups: [lambdaSecurityGroup],
      bundling: {
        minify: true,
        sourceMap: true,
        target: "node22",
      },
      environment: {
        APP_ENV: props.envName,
        DB_HOST: proxy.endpoint,
        DB_PORT: "5432",
        DB_NAME: "tracking",
        DB_USER: "tracker",
        DB_SECRET_ARN: dbSecret.secretArn,
        AWS_NODEJS_CONNECTION_REUSE_ENABLED: "1",
      },
      logRetention: logs.RetentionDays.ONE_MONTH,
      reservedConcurrentExecutions: isProd ? 50 : 5,
    });

    dbSecret.grantRead(ingestFn);
    stream.grantRead(ingestFn);
    dlq.grantSendMessages(ingestFn);

    ingestFn.addEventSource(
      new lambdaEventSources.KinesisEventSource(stream, {
        startingPosition: lambda.StartingPosition.LATEST,
        batchSize: 200,
        maxBatchingWindow: cdk.Duration.seconds(1),
        retryAttempts: 3,
        onFailure: new lambdaEventSources.SqsDlq(dlq),
        reportBatchItemFailures: true,
      }),
    );

    const iotRole = new iam.Role(this, "IotToKinesisRole", {
      assumedBy: new iam.ServicePrincipal("iot.amazonaws.com"),
      description: "IoT topic rule write access to telemetry stream",
    });
    stream.grantWrite(iotRole);

    new iot.CfnTopicRule(this, "TelemetryRule", {
      ruleName: `RealtimeTracking_${props.envName}_Telemetry`,
      topicRulePayload: {
        awsIotSqlVersion: "2016-03-23",
        sql: "SELECT *, topic(2) AS device_id, timestamp() AS iot_received_at FROM 'devices/+/telemetry'",
        actions: [
          {
            kinesis: {
              streamName: stream.streamName,
              partitionKey: "${device_id}",
              roleArn: iotRole.roleArn,
            },
          },
        ],
        ruleDisabled: false,
      },
    });

    new iot.CfnPolicy(this, "DevicePublishPolicy", {
      policyName: `realtime-tracking-${props.envName}-device-publish`,
      policyDocument: {
        Version: "2012-10-17",
        Statement: [
          {
            Effect: "Allow",
            Action: ["iot:Connect"],
            Resource: [
              `arn:aws:iot:${this.region}:${this.account}:client/\${iot:Connection.Thing.ThingName}`,
            ],
          },
          {
            Effect: "Allow",
            Action: ["iot:Publish"],
            Resource: [
              `arn:aws:iot:${this.region}:${this.account}:topic/devices/\${iot:Connection.Thing.ThingName}/telemetry`,
            ],
          },
        ],
      },
    });

    new cdk.CfnOutput(this, "StreamName", { value: stream.streamName });
    new cdk.CfnOutput(this, "DbProxyEndpoint", { value: proxy.endpoint });
    new cdk.CfnOutput(this, "DbSecretArn", { value: dbSecret.secretArn });
    new cdk.CfnOutput(this, "IngestFunctionName", {
      value: ingestFn.functionName,
    });
    new cdk.CfnOutput(this, "MqttTopicPattern", {
      value: "devices/{deviceId}/telemetry",
    });
  }
}
