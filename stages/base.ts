import { Stage, StageProps } from "aws-cdk-lib"
import { Construct } from "constructs"

import { AppWebStack } from "../lib/app-web-stack"
import { InstallerWebStack } from "../lib/installer-web-stack"
import { CloudFrontStaticStack } from "../lib/cloudfront-static-stack"
import { GithubDeployRoleStack } from "../lib/github-deploy-role-stack"
import { JobSchedulerStack, schedulerRoleNameOf } from "../lib/job-scheduler-stack"
import { LambdaApiStack } from "../lib/lambda-api-stack"
import { LambdaMigratorStack } from "../lib/lambda-migrator-stack"
import { MemoryStack } from "../lib/memory-stack"
import { S3BucketPolicyStack } from "../lib/s3-bucket-policy-stack"
import { S3BucketStack } from "../lib/s3-bucket-stack"
import { SharedCertificateStack } from "../lib/shared-certificate-stack"
import { hostsOf, memoryNamesOf, scopeNameOf } from "../utils/naming"

import { Envs } from "./envs"

export interface BaseStageProps extends StageProps {
  envs: Envs
  environment: string
  domainName: string
}

//-- Lambda (+ its API Gateway and EventBridge Scheduler role), the migrator Lambda, CloudFront and S3, like myshop-v2.
//-- The only secret is the shared tamidi/cloudfront-keypairs entry (read at synth); app secrets are
//-- GitHub Actions secrets. Databases and other servers live on the VPS, outside this repo.
export class BaseStage extends Stage {
  constructor(scope: Construct, id: string, { environment, domainName, envs, ...props }: BaseStageProps) {
    super(scope, id, props)

    const scopeName = scopeNameOf(environment, envs.APP_ID)
    const bucketName = scopeName
    const assetsPath = "assets"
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

    const schedulerApiName = `${scopeName}-api-scheduler`
    const memory = memoryNamesOf(environment, envs.APP_ID, this.account!, this.region!)

    const apiStack = new LambdaApiStack(this, "ApiStack", {
      functionName: `${scopeName}-api`,
      schedulerRoleName: schedulerRoleNameOf(schedulerApiName),
      jobNamespace: `${scopeName}-`,
      fullDomainName: hosts.api,
      socketDomainName: hosts.socket,
      environment,
      domainName,
      bucketName,
      certificate: regionalCertificateStack.certificate,
      socketCertificate: regionalCertificateStack.certificate,
      memory,
    })

    //-- agent memory: platform storage, the roles the API Lambda assumes, the quick-create template and its topic
    new MemoryStack(this, "MemoryStack", {
      names: memory,
      apiFunctionArn: apiStack.functionArn,
      apiRole: apiStack.lambdaRole,
      consoleOrigin: `https://${hosts.console}`,
    })

    //-- run by the deploy workflow before the API code is updated
    new LambdaMigratorStack(this, "MigratorStack", {
      functionName: `${scopeName}-api-migrator`,
      environment,
    })

    new JobSchedulerStack(this, "JobSchedulerStack", {
      apiName: schedulerApiName,
      lambdaFunctionArn: apiStack.functionArn,
    })

    new S3BucketStack(this, "S3BucketStack", {
      scopeName,
      bucketName,
      assetsPath,
      env: { region: "us-east-1" },
    })

    //-- static.<domain>: signed-URL assets under assets/, public files under assets/public/
    const cloudfrontStaticStack = new CloudFrontStaticStack(this, "CloudfrontStaticStack", {
      scopeName,
      bucketName,
      domainName,
      assetsPath,
      signerPublicKey: envs.CLOUDFRONT_PUBLIC_KEY_PEM,
      certificate: cloudfrontCertificateStack.certificate,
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

    //-- get.<domain>: fleet-host installer and binaries, uploaded by the monorepo's release workflow to www/get
    const installerOriginPath = "/www/get"
    const installerStack = new InstallerWebStack(this, "InstallerWebStack", {
      bucketName,
      domainName: hosts.installer,
      originPath: installerOriginPath,
      certificate: cloudfrontCertificateStack.certificate,
      env: { region: "us-east-1" },
    })

    new S3BucketPolicyStack(this, "S3BucketPolicyStack", {
      scopeName,
      bucketName,
      cloudfrontStaticDistributionId: cloudfrontStaticStack.distributionId,
      //-- the installer reads only its www/get prefix, like the SPAs
      spaDistributions: [...spas, { distributionId: installerStack.distributionId, originPath: installerOriginPath }],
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
