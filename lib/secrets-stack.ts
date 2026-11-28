import * as cdk from "aws-cdk-lib"
import * as secretsmanager from "aws-cdk-lib/aws-secretsmanager"
import { Construct } from "constructs"

export interface SecretsStackProps extends cdk.StackProps {
  scopeName: string
}

//-- Runtime secrets for the backend Lambdas (e.g. the VPS database URL), one JSON secret per environment.
//-- Created empty; fill the values in Secrets Manager. The Lambdas get its ARN as SECRET_ARN.
export class SecretsStack extends cdk.Stack {
  public readonly secret: secretsmanager.Secret

  constructor(scope: Construct, id: string, { scopeName, ...props }: SecretsStackProps) {
    super(scope, id, props)

    this.secret = new secretsmanager.Secret(this, `${scopeName}BackendSecret`, {
      secretName: `${scopeName}/backend`,
      description: `Runtime secrets for the ${scopeName} backend Lambdas (JSON object)`,
      secretObjectValue: {},
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    })

    new cdk.CfnOutput(this, `${scopeName}BackendSecretArn`, {
      value: this.secret.secretArn,
      exportName: `${scopeName}-backend-secret-arn`,
    })
  }
}
