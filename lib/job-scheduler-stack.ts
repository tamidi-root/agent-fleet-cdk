import * as cdk from "aws-cdk-lib"
import * as iam from "aws-cdk-lib/aws-iam"
import { Construct } from "constructs"

export interface JobSchedulerStackProps extends cdk.StackProps {
  apiName: string
  lambdaFunctionArn: string
}

//-- Role EventBridge Scheduler assumes to invoke the API Lambda. The backend (Claire jobs) creates and
//-- syncs its own schedules at runtime; this stack only provides the role (same as myshop-v2). Its name is
//-- `schedulerRoleNameOf(apiName)`, which the API Lambda also gets as SCHEDULER_LAMBDA_FUNCTION_ROLE_ARN.
export const schedulerRoleNameOf = (apiName: string) => `${apiName}-scheduler-role`
export class JobSchedulerStack extends cdk.Stack {
  public readonly schedulerRole: iam.Role

  constructor(scope: Construct, id: string, { apiName, lambdaFunctionArn, ...props }: JobSchedulerStackProps) {
    super(scope, id, props)

    this.schedulerRole = new iam.Role(this, `${apiName}SchedulerRole`, {
      roleName: schedulerRoleNameOf(apiName),
      assumedBy: new iam.CompositePrincipal(new iam.ServicePrincipal("scheduler.amazonaws.com")),
      description: `IAM role for EventBridge Scheduler in ${apiName}`,
    })

    this.schedulerRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["lambda:InvokeFunction"],
        resources: [lambdaFunctionArn],
      }),
    )

    new cdk.CfnOutput(this, `${apiName}SchedulerRoleArn`, {
      value: this.schedulerRole.roleArn,
      description: `ARN of the EventBridge Scheduler role for ${apiName}`,
      exportName: `${apiName}-scheduler-role-arn`,
    })
  }
}
