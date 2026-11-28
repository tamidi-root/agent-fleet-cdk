import { Stage, StageProps } from "aws-cdk-lib"
import { Construct } from "constructs"

import { AppWebStack } from "../lib/app-web-stack"
import { GithubDeployRoleStack } from "../lib/github-deploy-role-stack"
import { JobSchedulerStack } from "../lib/job-scheduler-stack"
import { LambdaApiStack } from "../lib/lambda-api-stack"
import { S3BucketPolicyStack } from "../lib/s3-bucket-policy-stack"
import { S3BucketStack } from "../lib/s3-bucket-stack"
import { SecretsStack } from "../lib/secrets-stack"
import { SharedCertificateStack } from "../lib/shared-certificate-stack"
import { hostsOf, scopeNameOf } from "../utils/naming"

import { Envs } from "./envs"

export interface BaseStageProps extends StageProps {
  envs: Envs
  environment: string
  domainName: string
}

//-- Lambda (+ its API Gateway and EventBridge Scheduler role), CloudFront, Secrets Manager and S3,
//-- like myshop-v2. Databases and other servers live on the VPS, outside this repo.
export class BaseStage extends Stage {
  constructor(scope: Construct, id: string, { environment, domainName, envs, ...props }: BaseStageProps) {
    super(scope, id, props)

    const scopeName = scopeNameOf(environment, envs.APP_ID)
    const bucketName = scopeName
    const hosts = hostsOf(domainName)

    const cloudfrontCertificateStack = new SharedCertificateStack(this, "CloudfrontCertificateStack", {
      certificateName: `${scopeName}-cloudfront`,
      primaryDomainName: domainName,
      subjectAlternativeNames: [`*.${domainName}`],
      env: { region: "us-east-1" },
    })
    //-- one regional wildcard certificate behind both API Gateway custom domains (api. and wss.)
    const regionalCertificateStack = new SharedCertificateStack(this, "RegionalCertificateStack", {
      certificateName: `${scopeName}-regional`,
      primaryDomainName: domainName,
      subjectAlternativeNames: [`*.${domainName}`],
    })

    const secretsStack = new SecretsStack(this, "SecretsStack", { scopeName })

    const apiStack = new LambdaApiStack(this, "ApiStack", {
      functionName: `${scopeName}-api`,
      fullDomainName: hosts.api,
      socketDomainName: hosts.socket,
      environment,
      domainName,
      bucketName,
      certificate: regionalCertificateStack.certificate,
      socketCertificate: regionalCertificateStack.certificate,
      secret: secretsStack.secret,
    })

    new JobSchedulerStack(this, "JobSchedulerStack", {
      apiName: `${scopeName}-api-scheduler`,
      lambdaFunctionArn: apiStack.functionArn,
    })

    new S3BucketStack(this, "S3BucketStack", {
      scopeName,
      bucketName,
      env: { region: "us-east-1" },
    })

    const spas = [
      { id: "ConsoleWebStack", originPath: "/www/console-web", domain: hosts.console },
      { id: "AdminWebStack", originPath: "/www/admin-web", domain: hosts.admin },
    ].map(({ id, originPath, domain }) => {
      const stack = new AppWebStack(this, id, {
        originPath,
        bucketName,
        spaDomainName: domain,
        certificate: cloudfrontCertificateStack.certificate,
        env: { region: "us-east-1" },
      })
      return { distributionId: stack.distributionId, originPath }
    })

    new S3BucketPolicyStack(this, "S3BucketPolicyStack", {
      scopeName,
      bucketName,
      spaDistributions: spas,
      env: { region: "us-east-1" },
    })

    //-- role the monorepo's GitHub Actions assume (OIDC) to upload code
    new GithubDeployRoleStack(this, "GithubDeployRoleStack", {
      scopeName,
      environment,
      bucketName,
      githubRepo: envs.GITHUB_REPO,
      githubSubPrefix: envs.GITHUB_OIDC_SUB_PREFIX,
    })
  }
}
