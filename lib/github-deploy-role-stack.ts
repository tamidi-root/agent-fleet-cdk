import * as cdk from "aws-cdk-lib"
import * as iam from "aws-cdk-lib/aws-iam"
import { Construct } from "constructs"

import { githubOidcProviderArn } from "./github-oidc-stack"

export interface GithubDeployRoleStackProps extends cdk.StackProps {
  scopeName: string
  environment: string
  bucketName: string
  githubRepo: string //-- owner/name of the monorepo
  githubSubPrefix?: string //-- immutable OIDC subject prefix, e.g. repo:owner@<id>/name@<id>
}

//-- Role assumed by the monorepo's GitHub Actions (OIDC, no stored keys) to ship code into the
//-- resources this repo owns: Lambda code updates (API and migrator, which it also invokes) and the web builds
//-- under www/ in the platform bucket.
//-- Only jobs running in the matching GitHub environment ("staging" / "production") can assume it.
export class GithubDeployRoleStack extends cdk.Stack {
  constructor(
    scope: Construct,
    id: string,
    { scopeName, environment, bucketName, githubRepo, githubSubPrefix, ...props }: GithubDeployRoleStackProps,
  ) {
    super(scope, id, props)

    const provider = iam.OpenIdConnectProvider.fromOpenIdConnectProviderArn(
      this,
      "GithubOidcProvider",
      githubOidcProviderArn(this.account),
    )

    const role = new iam.Role(this, `${scopeName}GithubDeployRole`, {
      roleName: `${scopeName}-github-deploy`,
      description: `GitHub Actions deploys for ${githubRepo} (${environment})`,
      assumedBy: new iam.WebIdentityPrincipal(provider.openIdConnectProviderArn, {
        StringEquals: {
          "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
          //-- GitHub issues either the classic subject or, for repos with immutable subjects, one that
          //-- carries the owner and repo ids (see repos/<repo>/actions/oidc/customization/sub)
          "token.actions.githubusercontent.com:sub": [
            `repo:${githubRepo}:environment:${environment}`,
            ...(githubSubPrefix ? [`${githubSubPrefix}:environment:${environment}`] : []),
          ],
        },
      }),
      maxSessionDuration: cdk.Duration.hours(1),
    })

    role.addToPolicy(
      new iam.PolicyStatement({
        actions: [
          "lambda:UpdateFunctionCode",
          "lambda:PublishVersion",
          "lambda:GetFunction",
          "lambda:GetFunctionConfiguration",
        ],
        resources: [
          `arn:aws:lambda:${this.region}:${this.account}:function:${scopeName}-api`,
          `arn:aws:lambda:${this.region}:${this.account}:function:${scopeName}-api-migrator`,
        ],
      }),
    )
    //-- the deploy runs pending migrations before it updates the API
    role.addToPolicy(
      new iam.PolicyStatement({
        actions: ["lambda:InvokeFunction"],
        resources: [`arn:aws:lambda:${this.region}:${this.account}:function:${scopeName}-api-migrator`],
      }),
    )
    role.addToPolicy(
      new iam.PolicyStatement({
        actions: ["s3:ListBucket"],
        resources: [`arn:aws:s3:::${bucketName}`],
      }),
    )
    role.addToPolicy(
      new iam.PolicyStatement({
        actions: ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
        resources: [`arn:aws:s3:::${bucketName}/www/*`],
      }),
    )

    new cdk.CfnOutput(this, `${scopeName}GithubDeployRoleArn`, {
      value: role.roleArn,
      description: `Set as AWS_DEPLOY_ROLE_ARN in the "${environment}" GitHub environment of ${githubRepo}`,
      exportName: `${scopeName}-github-deploy-role-arn`,
    })
  }
}
