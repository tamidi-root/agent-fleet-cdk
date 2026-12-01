import * as cdk from "aws-cdk-lib"
import * as iam from "aws-cdk-lib/aws-iam"
import * as kms from "aws-cdk-lib/aws-kms"
import * as lambda from "aws-cdk-lib/aws-lambda"
import * as s3 from "aws-cdk-lib/aws-s3"
import * as s3deploy from "aws-cdk-lib/aws-s3-deployment"
import * as sns from "aws-cdk-lib/aws-sns"
import * as subscriptions from "aws-cdk-lib/aws-sns-subscriptions"
import { Construct } from "constructs"

import { type MemoryNames } from "../utils/naming"
import { MEMORY_TEMPLATE_KEY, memoryConnectTemplate } from "./memory-connect-template"

export interface MemoryStackProps extends cdk.StackProps {
  names: MemoryNames
  //-- the API Lambda: it assumes the roles below and receives the stack reports
  apiFunctionArn: string
  apiRole: iam.IRole
  //-- the console's origin: chat files are encrypted in the browser and uploaded straight to the agent's folder
  consoleOrigin: string
}

//-- Agent memory (monorepo design/memory-settings-plan.md):
//--  - platform storage: one bucket, tenants/<tenantId>/memory/<agentId>/, reached only through sessions of the platform
//--    role tagged with tenant-id and agent-id, so each session opens one agent's folder; nothing is deleted by agents
//--  - tenants' own storage: the broker role their trust policies allow (with their ExternalId), the SNS topic their
//--    quick-create stack reports to, and the public template itself
export class MemoryStack extends cdk.Stack {
  constructor(scope: Construct, id: string, { names, apiFunctionArn, apiRole, consoleOrigin, ...props }: MemoryStackProps) {
    super(scope, id, props)

    const key = new kms.Key(this, "MemoryKey", {
      alias: names.keyAlias,
      description: "Encrypts agent memory in platform storage",
      enableKeyRotation: true,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    })

    const bucket = new s3.Bucket(this, "MemoryBucket", {
      bucketName: names.bucket,
      versioned: true,
      encryption: s3.BucketEncryption.KMS,
      encryptionKey: key,
      bucketKeyEnabled: true,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
      //-- presigned GET / PUT from the console (chat files, encrypted in the browser), nothing else
      cors: [{ allowedOrigins: [consoleOrigin], allowedMethods: [s3.HttpMethods.GET, s3.HttpMethods.PUT], allowedHeaders: ["*"], exposedHeaders: ["ETag"], maxAge: 3000 }],
      lifecycleRules: [
        {
          id: "old-versions",
          enabled: true,
          noncurrentVersionExpiration: cdk.Duration.days(30),
          abortIncompleteMultipartUploadAfter: cdk.Duration.days(1),
        },
      ],
    })

    //-- assumed by the API Lambda with session tags; the tags pick the folder
    const platformRole = new iam.Role(this, "MemoryPlatformRole", {
      roleName: names.platformRole,
      description: "Agent memory in platform storage: one session per agent, its own folder only",
      assumedBy: new iam.ArnPrincipal(apiRole.roleArn).withSessionTags(),
      maxSessionDuration: cdk.Duration.hours(1),
    })
    platformRole.addToPolicy(
      new iam.PolicyStatement({
        sid: "OwnMemory",
        actions: ["s3:GetObject", "s3:PutObject"],
        resources: [`${bucket.bucketArn}/tenants/\${aws:PrincipalTag/tenant-id}/memory/\${aws:PrincipalTag/agent-id}/*`],
      }),
    )
    platformRole.addToPolicy(
      new iam.PolicyStatement({
        sid: "ListOwnMemory",
        actions: ["s3:ListBucket"],
        resources: [bucket.bucketArn],
        conditions: { StringLike: { "s3:prefix": "tenants/${aws:PrincipalTag/tenant-id}/memory/${aws:PrincipalTag/agent-id}/*" } },
      }),
    )
    platformRole.addToPolicy(new iam.PolicyStatement({ sid: "CheckBucket", actions: ["s3:GetBucketVersioning"], resources: [bucket.bucketArn] }))
    key.grant(platformRole, "kms:Encrypt", "kms:Decrypt", "kms:GenerateDataKey")

    //-- the role tenants' trust policies name; it only assumes their roles (which require their ExternalId)
    const brokerRole = new iam.Role(this, "MemoryBrokerRole", {
      roleName: names.brokerRole,
      description: "Agent memory: assumes tenants' memory roles, which require each tenant's ExternalId",
      assumedBy: new iam.ArnPrincipal(apiRole.roleArn),
      maxSessionDuration: cdk.Duration.hours(1),
    })
    brokerRole.addToPolicy(new iam.PolicyStatement({ actions: ["sts:AssumeRole", "sts:TagSession"], resources: ["arn:aws:iam::*:role/*"] }))

    //-- any account's quick-create stack may report; the one-time token in the report picks the company
    const topic = new sns.Topic(this, "MemoryConnectTopic", { topicName: names.topic, displayName: "Agent memory connect" })
    topic.addToResourcePolicy(
      new iam.PolicyStatement({
        sid: "QuickCreateStacksReport",
        principals: [new iam.AnyPrincipal()],
        actions: ["sns:Publish"],
        resources: [topic.topicArn],
      }),
    )
    topic.addSubscription(
      new subscriptions.LambdaSubscription(lambda.Function.fromFunctionAttributes(this, "ApiFunction", { functionArn: apiFunctionArn, sameEnvironment: true })),
    )

    //-- the template the quick-create link opens: public, read-only
    const templates = new s3.Bucket(this, "MemoryTemplatesBucket", {
      bucketName: names.templatesBucket,
      encryption: s3.BucketEncryption.S3_MANAGED,
      blockPublicAccess: new s3.BlockPublicAccess({ blockPublicAcls: true, ignorePublicAcls: true, blockPublicPolicy: false, restrictPublicBuckets: false }),
      publicReadAccess: true,
      enforceSSL: true,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    })
    new s3deploy.BucketDeployment(this, "MemoryTemplateDeployment", {
      destinationBucket: templates,
      sources: [s3deploy.Source.jsonData(MEMORY_TEMPLATE_KEY, memoryConnectTemplate({ brokerRoleArn: brokerRole.roleArn, topicArn: topic.topicArn, consoleOrigin }))],
      prune: false,
    })

    new cdk.CfnOutput(this, "MemoryBucketName", { value: bucket.bucketName })
    new cdk.CfnOutput(this, "MemoryTemplateUrl", { value: names.templateUrl })
  }
}
