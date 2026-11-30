import * as cdk from "aws-cdk-lib"
import * as apigatewayv2 from "aws-cdk-lib/aws-apigatewayv2"
import * as apigatewayv2_integrations from "aws-cdk-lib/aws-apigatewayv2-integrations"
import * as acm from "aws-cdk-lib/aws-certificatemanager"
import * as iam from "aws-cdk-lib/aws-iam"
import * as lambda from "aws-cdk-lib/aws-lambda"
import * as logs from "aws-cdk-lib/aws-logs"
import * as route53 from "aws-cdk-lib/aws-route53"
import { Construct } from "constructs"

import { type MemoryNames } from "../utils/naming"
import { importHostedZone } from "../utils/route53"

export interface LambdaApiStackProps extends cdk.StackProps {
  environment: string
  functionName: string
  domainName: string
  fullDomainName: string
  socketDomainName: string
  bucketName: string
  certificate: acm.ICertificate
  socketCertificate: acm.ICertificate
  //-- Claire jobs: the role EventBridge Scheduler assumes (JobSchedulerStack) and the prefix of the schedule names
  schedulerRoleName: string
  jobNamespace: string
  //-- agent memory (MemoryStack): names only, so that stack can reference this one without a cycle
  memory: MemoryNames
}

//-- Same shape as myshop-v2's LambdaApiStack: one Lambda behind the HTTP API (api.<domain>, including
//-- the /hooks/* webhooks) and the WebSocket API (wss.<domain>), and invoked by EventBridge Scheduler
//-- for the jobs it schedules itself. Placeholder code; the monorepo's GitHub Actions upload the real code,
//-- with secrets from GitHub Actions secrets injected into its config at build time.
export class LambdaApiStack extends cdk.Stack {
  public functionArn: string
  public lambdaRole: iam.IRole

  constructor(
    scope: Construct,
    id: string,
    {
      functionName,
      environment,
      domainName,
      fullDomainName,
      socketDomainName,
      bucketName,
      certificate,
      socketCertificate,
      schedulerRoleName,
      jobNamespace,
      memory,
      ...props
    }: LambdaApiStackProps,
  ) {
    super(scope, id, props)

    const logGroup = new logs.LogGroup(this, `${functionName}LogGroup`, {
      logGroupName: `/aws/lambda/${functionName}`,
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    })

    const lambdaRole = new iam.Role(this, `${functionName}Role`, {
      assumedBy: new iam.CompositePrincipal(new iam.ServicePrincipal("lambda.amazonaws.com")),
      managedPolicies: [iam.ManagedPolicy.fromAwsManagedPolicyName("service-role/AWSLambdaBasicExecutionRole")],
    })

    //-- create the lambda function with default configuration
    const lambdaFunction = new lambda.Function(this, functionName, {
      functionName,
      runtime: lambda.Runtime.NODEJS_24_X,
      handler: "index.handler",
      code: lambda.Code.fromInline(`
        // Placeholder code - will be replaced by the release workflow
        exports.handler = async (event) => {
          return {
            statusCode: 200,
            headers: {
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              message: 'OK',
            })
          };
        };
      `),
      memorySize: 512,
      timeout: cdk.Duration.minutes(3),
      ephemeralStorageSize: cdk.Size.mebibytes(512),
      environment: {
        NODE_ENV: environment,
        //-- the backend schedules its own jobs with these (AwsJobScheduler); names, not references, so the
        //-- scheduler role's stack can depend on this function without a cycle
        API_LAMBDA_FUNCTION_ARN: `arn:aws:lambda:${this.region}:${this.account}:function:${functionName}`,
        SCHEDULER_LAMBDA_FUNCTION_ROLE_ARN: `arn:aws:iam::${this.account}:role/${schedulerRoleName}`,
        JOB_NAMESPACE: jobNamespace,
        //-- agent memory (MemoryStack)
        MEMORY_BUCKET_NAME: memory.bucket,
        MEMORY_BUCKET_REGION: this.region,
        MEMORY_PLATFORM_ROLE_ARN: memory.platformRoleArn,
        MEMORY_BROKER_ROLE_ARN: memory.brokerRoleArn,
        MEMORY_CONNECT_TOPIC_ARN: memory.topicArn,
        MEMORY_CONNECT_TEMPLATE_URL: memory.templateUrl,
      },
      description: `API Lambda function for ${functionName}`,
      logGroup: logGroup,
      role: lambdaRole,
    })

    //-- S3 read/write for the platform bucket
    lambdaFunction.addToRolePolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["s3:GetObject", "s3:PutObject", "s3:DeleteObject", "s3:ListBucket", "s3:GetBucketLocation"],
        resources: [`arn:aws:s3:::${bucketName}`, `arn:aws:s3:::${bucketName}/*`],
      }),
    )

    //-- agent memory: sessions of the platform role (tagged per agent) and of the broker, which assumes tenants' roles
    lambdaFunction.addToRolePolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["sts:AssumeRole", "sts:TagSession"],
        resources: [memory.platformRoleArn, memory.brokerRoleArn],
      }),
    )

    //-- agent memory, platform storage: measure usage and delete expired folders (agents never delete)
    lambdaFunction.addToRolePolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["s3:ListBucket", "s3:ListBucketVersions", "s3:DeleteObject", "s3:DeleteObjectVersion"],
        resources: [`arn:aws:s3:::${memory.bucket}`, `arn:aws:s3:::${memory.bucket}/*`],
      }),
    )

    //-- agent inboxes: one SQS FIFO queue and its dead-letter queue per agent (<environment>-af-<agentId>.fifo), created
    //-- and deleted by the backend at runtime, not here (monorepo design/agent-runtime-plan.md §13)
    lambdaFunction.addToRolePolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: [
          "sqs:CreateQueue",
          "sqs:DeleteQueue",
          "sqs:GetQueueUrl",
          "sqs:GetQueueAttributes",
          "sqs:SetQueueAttributes",
          "sqs:TagQueue",
          "sqs:SendMessage",
          "sqs:ReceiveMessage",
          "sqs:DeleteMessage",
          "sqs:ChangeMessageVisibility",
        ],
        resources: [`arn:aws:sqs:${this.region}:${this.account}:${environment}-af-*`],
      }),
    )

    //-- SES v2: send from the app domain only
    lambdaFunction.addToRolePolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["ses:SendEmail", "ses:SendRawEmail"],
        resources: ["*"],
        conditions: {
          StringLike: {
            "ses:FromAddress": `*@${domainName}`,
          },
        },
      }),
    )

    //-- EventBridge Scheduler: the backend creates/syncs its own cron jobs
    lambdaFunction.addToRolePolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: [
          "scheduler:CreateSchedule",
          "scheduler:DeleteSchedule",
          "scheduler:GetSchedule",
          "scheduler:ListSchedules",
          "scheduler:UpdateSchedule",
        ],
        resources: ["*"],
      }),
    )

    //-- pass the scheduler role (JobSchedulerStack) to EventBridge Scheduler
    lambdaFunction.addToRolePolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["iam:PassRole"],
        resources: ["*"],
        conditions: { StringEquals: { "iam:PassedToService": "scheduler.amazonaws.com" } },
      }),
    )

    // --- HTTP API ---
    const httpApi = new apigatewayv2.HttpApi(this, `${functionName}HttpApi`, {
      apiName: functionName,
      description: `HTTP API for ${functionName}`,
      defaultIntegration: new apigatewayv2_integrations.HttpLambdaIntegration(
        `${functionName}LambdaIntegration`,
        lambdaFunction,
      ),
      corsPreflight: {
        allowOrigins: ["*"],
        allowMethods: [apigatewayv2.CorsHttpMethod.ANY],
        allowHeaders: ["*"],
        //-- every call carries authorization (+ x-tenant-id), so browsers preflight it; let them reuse the answer
        maxAge: cdk.Duration.days(1),
      },
    })

    // --- Custom Domain Setup ---
    const hostedZone = importHostedZone(this)

    const apiGatewayDomain = new apigatewayv2.DomainName(this, `${functionName}ApiDomainName`, {
      domainName: fullDomainName,
      certificate,
    })
    apiGatewayDomain.applyRemovalPolicy(cdk.RemovalPolicy.DESTROY)

    new apigatewayv2.ApiMapping(this, `${functionName}ApiMapping`, {
      api: httpApi,
      domainName: apiGatewayDomain,
      stage: httpApi.defaultStage,
    })

    const aliasRecord = new route53.ARecord(this, `${functionName}ApiAliasRecord`, {
      zone: hostedZone,
      recordName: fullDomainName,
      target: route53.RecordTarget.fromAlias({
        bind: () => ({
          dnsName: apiGatewayDomain.regionalDomainName,
          hostedZoneId: apiGatewayDomain.regionalHostedZoneId,
        }),
      }),
    })
    aliasRecord.applyRemovalPolicy(cdk.RemovalPolicy.DESTROY)
    // --- End Custom Domain Setup ---

    // --- WebSocket API ---
    const webSocketApi = new apigatewayv2.WebSocketApi(this, `${functionName}WebSocketApi`, {
      apiName: `${functionName}-socket`,
      description: `WebSocket API for ${functionName}`,
      routeSelectionExpression: "request.body.name",
      connectRouteOptions: {
        integration: new apigatewayv2_integrations.WebSocketLambdaIntegration(
          `${functionName}WsConnectIntegration`,
          lambdaFunction,
        ),
      },
      disconnectRouteOptions: {
        integration: new apigatewayv2_integrations.WebSocketLambdaIntegration(
          `${functionName}WsDisconnectIntegration`,
          lambdaFunction,
        ),
      },
      defaultRouteOptions: {
        integration: new apigatewayv2_integrations.WebSocketLambdaIntegration(
          `${functionName}WsDefaultIntegration`,
          lambdaFunction,
        ),
      },
    })

    const webSocketStage = new apigatewayv2.WebSocketStage(this, `${functionName}WebSocketStage`, {
      webSocketApi,
      stageName: "default",
      autoDeploy: true,
    })

    // Grant ManageConnections via a constructed ARN to avoid a circular dependency
    // (webSocketApi.grantManageConnections would reference the WS API resource while
    // the WS API already references the Lambda through its route integrations)
    lambdaFunction.addToRolePolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["execute-api:ManageConnections"],
        resources: [`arn:aws:execute-api:${this.region}:${this.account}:*/*/POST/@connections/*`],
      }),
    )

    // --- WebSocket Custom Domain Setup ---
    const socketDomain = new apigatewayv2.DomainName(this, `${functionName}SocketDomainName`, {
      domainName: socketDomainName,
      certificate: socketCertificate,
    })
    socketDomain.applyRemovalPolicy(cdk.RemovalPolicy.DESTROY)

    new apigatewayv2.ApiMapping(this, `${functionName}SocketApiMapping`, {
      api: webSocketApi,
      domainName: socketDomain,
      stage: webSocketStage,
    })

    const socketAliasRecord = new route53.ARecord(this, `${functionName}SocketAliasRecord`, {
      zone: hostedZone,
      recordName: socketDomainName,
      target: route53.RecordTarget.fromAlias({
        bind: () => ({
          dnsName: socketDomain.regionalDomainName,
          hostedZoneId: socketDomain.regionalHostedZoneId,
        }),
      }),
    })
    socketAliasRecord.applyRemovalPolicy(cdk.RemovalPolicy.DESTROY)
    // --- End WebSocket Custom Domain Setup ---

    new cdk.CfnOutput(this, `${functionName}SocketDomainUrl`, {
      value: `https://${webSocketApi.apiId}.execute-api.${this.region}.amazonaws.com/${webSocketStage.stageName}`,
      description: `Management endpoint (SOCKET_DOMAIN_URL) for ${functionName}`,
      exportName: `${functionName}-socket-domain-url`,
    })

    new cdk.CfnOutput(this, `${functionName}SocketWssUrl`, {
      value: `wss://${socketDomainName}`,
      description: `Client-facing WebSocket URL for ${functionName}`,
      exportName: `${functionName}-socket-wss-url`,
    })

    new cdk.CfnOutput(this, `${functionName}Arn`, {
      value: lambdaFunction.functionArn,
      description: `ARN of the ${functionName} Lambda function`,
      exportName: `${functionName}-arn`,
    })

    new cdk.CfnOutput(this, `${functionName}RoleArn`, {
      value: lambdaRole.roleArn,
      description: `ARN of the ${functionName} Lambda function role`,
      exportName: `${functionName}-role-arn`,
    })

    this.functionArn = lambdaFunction.functionArn
    this.lambdaRole = lambdaRole
  }
}
