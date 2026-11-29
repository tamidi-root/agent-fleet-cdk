import * as cdk from "aws-cdk-lib"
import { Template } from "aws-cdk-lib/assertions"
import { generateKeyPairSync } from "crypto"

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
