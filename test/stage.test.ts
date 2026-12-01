import * as cdk from "aws-cdk-lib"
import { Template } from "aws-cdk-lib/assertions"
import { generateKeyPairSync } from "crypto"

import { memoryConnectTemplate } from "../lib/memory-connect-template"
import { BaseStage } from "../stages/base"

//-- Synthesizes the whole staging stage offline: the hosted-zone lookup is answered from context.
const account = "123456789012"
const region = "ap-southeast-1"
const rootDomainName = "tamidi.com"
const TEST_PUBLIC_KEY = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
}).publicKey
const appDomainName = "agents.tamidi.com"

function synth() {
  process.env.ROOT_DOMAIN_NAME = rootDomainName
  const zone = { Id: "/hostedzone/Z000000000TEST", Name: `${rootDomainName}.` }
  const app = new cdk.App({
    context: {
      [`hosted-zone:account=${account}:domainName=${rootDomainName}:region=${region}`]: zone,
      [`hosted-zone:account=${account}:domainName=${rootDomainName}:region=us-east-1`]: zone,
    },
  })
  const stage = new BaseStage(app, "tamidi-agentsStaging", {
    env: { account, region },
    envs: { CLOUDFRONT_PUBLIC_KEY_PEM: TEST_PUBLIC_KEY, ROOT_DOMAIN_NAME: rootDomainName, APP_DOMAIN_NAME: appDomainName, APP_ID: "tamidi-agents", GITHUB_REPO: "tamidi-root/agent-fleet-monorepo", GITHUB_OIDC_SUB_PREFIX: "repo:tamidi-root@1/agent-fleet-monorepo@2" },
    environment: "staging",
    domainName: `staging.${appDomainName}`,
  })
  return { stage, assembly: stage.synth() }
}

test("staging stage synthesizes the myshop-style stacks", () => {
  const { assembly } = synth()
  const names = assembly.stacks.map((s) => s.stackName).sort()
  expect(names).toEqual(
    [
      "AdminWebStack",
      "ApiStack",
      "CloudfrontCertificateStack",
      "CloudfrontStaticStack",
      "ConsoleWebStack",
      "GithubDeployRoleStack",
      "InstallerWebStack",
      "JobSchedulerStack",
      "MemoryStack",
      "MigratorStack",
      "RegionalCertificateStack",
      "S3BucketPolicyStack",
      "S3BucketStack",
    ].map((n) => `tamidi-agentsStaging-${n}`),
  )
})

test("static.<domain> verifies signed URLs with the shared keypair", () => {
  const { stage } = synth()
  const template = Template.fromStack(stage.node.findChild("CloudfrontStaticStack") as cdk.Stack)
  template.hasResourceProperties("AWS::CloudFront::PublicKey", {
    PublicKeyConfig: { Name: "staging-tamidi-agents-public-key" },
  })
  template.hasResourceProperties("AWS::CloudFront::Distribution", {
    DistributionConfig: { Aliases: ["static.staging.agents.tamidi.com"] },
  })
})

test("no databases, queues or per-app secrets: those live on the VPS or in GitHub", () => {
  const { assembly } = synth()
  const types = new Set(
    assembly.stacks.flatMap((s) =>
      Object.values((s.template as { Resources?: Record<string, { Type: string }> }).Resources ?? {}).map((r) => r.Type),
    ),
  )
  for (const t of types) {
    expect(t).not.toMatch(/^AWS::(DynamoDB|SQS|RDS|EC2|ElastiCache|SecretsManager)::/)
  }
})

test("one API lambda behind api. (HTTP) and wss. (WebSocket)", () => {
  const { stage } = synth()
  const template = Template.fromStack(stage.node.findChild("ApiStack") as cdk.Stack)
  template.resourceCountIs("AWS::Lambda::Function", 1)
  template.hasResourceProperties("AWS::Lambda::Function", { FunctionName: "staging-tamidi-agents-api" })
  template.resourceCountIs("AWS::ApiGatewayV2::Api", 2)
  template.hasResourceProperties("AWS::ApiGatewayV2::DomainName", { DomainName: "api.staging.agents.tamidi.com" })
  template.hasResourceProperties("AWS::ApiGatewayV2::DomainName", { DomainName: "wss.staging.agents.tamidi.com" })
})

test("scheduler role can invoke the API lambda", () => {
  const { stage } = synth()
  const template = Template.fromStack(stage.node.findChild("JobSchedulerStack") as cdk.Stack)
  template.hasResourceProperties("AWS::IAM::Role", { RoleName: "staging-tamidi-agents-api-scheduler-scheduler-role" })
})

test("the API lambda knows how to schedule its own jobs (Claire AwsJobScheduler)", () => {
  const { stage } = synth()
  const template = Template.fromStack(stage.node.findChild("ApiStack") as cdk.Stack)
  template.hasResourceProperties("AWS::Lambda::Function", {
    FunctionName: "staging-tamidi-agents-api",
    Environment: {
      Variables: {
        NODE_ENV: "staging",
        API_LAMBDA_FUNCTION_ARN: "arn:aws:lambda:ap-southeast-1:123456789012:function:staging-tamidi-agents-api",
        SCHEDULER_LAMBDA_FUNCTION_ROLE_ARN: "arn:aws:iam::123456789012:role/staging-tamidi-agents-api-scheduler-scheduler-role",
        JOB_NAMESPACE: "staging-tamidi-agents-",
      },
    },
  })
})

test("get. serves the fleet-host installer from www/get, not as an SPA", () => {
  const { stage } = synth()
  const template = Template.fromStack(stage.node.findChild("InstallerWebStack") as cdk.Stack)
  const distribution = Object.values(template.findResources("AWS::CloudFront::Distribution"))[0] as {
    Properties: { DistributionConfig: { Aliases: string[]; CustomErrorResponses?: unknown; Origins: { OriginPath: string }[] } }
  }
  expect(distribution.Properties.DistributionConfig.Aliases).toEqual(["get.staging.agents.tamidi.com"])
  expect(distribution.Properties.DistributionConfig.Origins[0].OriginPath).toBe("/www/get")
  expect(distribution.Properties.DistributionConfig.CustomErrorResponses).toBeUndefined()
})

test("web apps sit on the environment domain and admin.", () => {
  const { stage } = synth()
  for (const [id, alias] of [
    ["ConsoleWebStack", "staging.agents.tamidi.com"],
    ["AdminWebStack", "admin.staging.agents.tamidi.com"],
  ]) {
    const template = Template.fromStack(stage.node.findChild(id) as cdk.Stack)
    template.hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: { Aliases: [alias] },
    })
  }
})

test("github deploy role only trusts the monorepo's staging environment", () => {
  const { stage } = synth()
  const template = Template.fromStack(stage.node.findChild("GithubDeployRoleStack") as cdk.Stack)
  template.hasResourceProperties("AWS::IAM::Role", {
    RoleName: "staging-tamidi-agents-github-deploy",
    AssumeRolePolicyDocument: {
      Statement: [
        {
          Condition: {
            StringEquals: {
              "token.actions.githubusercontent.com:sub": [
                "repo:tamidi-root/agent-fleet-monorepo:environment:staging",
                "repo:tamidi-root@1/agent-fleet-monorepo@2:environment:staging",
              ],
            },
          },
        },
      ],
    },
  })
})

test("agent memory: platform bucket in the app region, tag-scoped platform role, broker role and report topic", () => {
  const { stage } = synth()
  const template = Template.fromStack(stage.node.findChild("MemoryStack") as cdk.Stack)

  template.hasResourceProperties("AWS::S3::Bucket", {
    BucketName: "staging-tamidi-agents-memory",
    VersioningConfiguration: { Status: "Enabled" },
  })
  template.hasResourceProperties("AWS::IAM::Role", { RoleName: "staging-agent-memory-broker" })
  template.hasResourceProperties("AWS::SNS::Topic", { TopicName: "staging-agent-memory-connect" })
  template.hasResourceProperties("AWS::SNS::Subscription", { Protocol: "lambda" })

  //-- each session opens one agent's folder of one tenant, and may not delete
  const policies = JSON.stringify(template.findResources("AWS::IAM::Policy"))
  expect(policies).toContain("/tenants/${aws:PrincipalTag/tenant-id}/memory/${aws:PrincipalTag/agent-id}/*")
  const platformPolicy = Object.values(template.findResources("AWS::IAM::Policy")).find((policy) =>
    JSON.stringify(policy).includes("OwnMemory"),
  )
  expect(JSON.stringify(platformPolicy)).not.toMatch(/s3:Delete/)
})

test("the API lambda knows the memory resources and may assume only the memory roles", () => {
  const { stage } = synth()
  const template = Template.fromStack(stage.node.findChild("ApiStack") as cdk.Stack)
  template.hasResourceProperties("AWS::Lambda::Function", {
    Environment: {
      Variables: {
        MEMORY_BUCKET_NAME: "staging-tamidi-agents-memory",
        MEMORY_BUCKET_REGION: "ap-southeast-1",
        MEMORY_PLATFORM_ROLE_ARN: "arn:aws:iam::123456789012:role/staging-tamidi-agents-memory-platform",
        MEMORY_BROKER_ROLE_ARN: "arn:aws:iam::123456789012:role/staging-agent-memory-broker",
        MEMORY_CONNECT_TOPIC_ARN: "arn:aws:sns:ap-southeast-1:123456789012:staging-agent-memory-connect",
        MEMORY_CONNECT_TEMPLATE_URL: "https://staging-agent-memory-templates-123456789012.s3.ap-southeast-1.amazonaws.com/agent-memory-v1.json",
      },
    },
  })
})

test("the quick-create template: no deletes, ExternalId required, the bucket outlives the stack", () => {
  const template = memoryConnectTemplate({ brokerRoleArn: "arn:aws:iam::1:role/broker", topicArn: "arn:aws:sns:ap-southeast-1:1:topic", consoleOrigin: "https://console.example.com" })
  const role = template.Resources.MemoryRole.Properties

  expect(role.AssumeRolePolicyDocument.Statement[0].Condition).toEqual({ StringEquals: { "sts:ExternalId": { Ref: "ExternalId" } } })
  expect(JSON.stringify(role.Policies)).not.toMatch(/Delete/)
  expect(JSON.stringify(role.Policies)).toContain("/memory/${aws:PrincipalTag/agent-id}/*")
  expect(template.Resources.MemoryBucket.DeletionPolicy).toBe("Retain")
  //-- the console opens memory and chat files from its own origin only
  expect(template.Resources.MemoryBucket.Properties.CorsConfiguration.CorsRules).toEqual([
    { AllowedOrigins: ["https://console.example.com"], AllowedMethods: ["GET", "PUT"], AllowedHeaders: ["*"], ExposedHeaders: ["ETag"], MaxAge: 3000 },
  ])
  expect(template.Resources.Connect.Properties.ServiceToken).toBe("arn:aws:sns:ap-southeast-1:1:topic")
})
