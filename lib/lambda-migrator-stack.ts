import * as cdk from "aws-cdk-lib"
import * as iam from "aws-cdk-lib/aws-iam"
import * as lambda from "aws-cdk-lib/aws-lambda"
import * as logs from "aws-cdk-lib/aws-logs"
import { Construct } from "constructs"

export interface LambdaMigratorStackProps extends cdk.StackProps {
  environment: string
  functionName: string
}

//-- The migrator Lambda, as in myshop-v2: the monorepo's deploy workflow uploads the migrator bundle, invokes it,
//-- and ships the API only if every pending migration succeeded. It only needs the database (its connection
//-- string is built into the bundle, like the API's) and its own logs.
export class LambdaMigratorStack extends cdk.Stack {
  readonly functionArn: string

  constructor(scope: Construct, id: string, { functionName, environment, ...props }: LambdaMigratorStackProps) {
    super(scope, id, props)

    const logGroup = new logs.LogGroup(this, `${functionName}LogGroup`, {
      logGroupName: `/aws/lambda/${functionName}`,
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    })

    const role = new iam.Role(this, `${functionName}Role`, {
      assumedBy: new iam.ServicePrincipal("lambda.amazonaws.com"),
      managedPolicies: [iam.ManagedPolicy.fromAwsManagedPolicyName("service-role/AWSLambdaBasicExecutionRole")],
    })

    const lambdaFunction = new lambda.Function(this, functionName, {
      functionName,
      runtime: lambda.Runtime.NODEJS_24_X,
      handler: "index.handler",
      code: lambda.Code.fromInline(`
        // Placeholder code - will be replaced by the release workflow
        exports.handler = async () => ({ message: "MIGRATION_SUCCESS" });
      `),
      memorySize: 512,
      timeout: cdk.Duration.minutes(3),
      environment: {
        NODE_ENV: environment,
      },
      description: `Migrator Lambda function for ${functionName}`,
      logGroup,
      role,
    })
    this.functionArn = lambdaFunction.functionArn

    new cdk.CfnOutput(this, `${functionName}Arn`, {
      value: lambdaFunction.functionArn,
      description: `ARN of the ${functionName} Lambda function`,
      exportName: `${functionName}-arn`,
    })
  }
}
