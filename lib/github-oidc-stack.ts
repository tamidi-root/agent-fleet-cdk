import * as cdk from "aws-cdk-lib"
import * as iam from "aws-cdk-lib/aws-iam"
import { Construct } from "constructs"

//-- Account-wide GitHub Actions OIDC provider. Deploy once per AWS account; skip it if the
//-- account already has `token.actions.githubusercontent.com` (set GITHUB_OIDC_PROVIDER_EXISTS=true).
export class GithubOidcStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: cdk.StackProps) {
    super(scope, id, props)

    new iam.OpenIdConnectProvider(this, "GithubOidcProvider", {
      url: "https://token.actions.githubusercontent.com",
      clientIds: ["sts.amazonaws.com"],
    })
  }
}

export function githubOidcProviderArn(account: string) {
  return `arn:aws:iam::${account}:oidc-provider/token.actions.githubusercontent.com`
}
