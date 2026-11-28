import * as cdk from "aws-cdk-lib"
import * as s3 from "aws-cdk-lib/aws-s3"
import * as iam from "aws-cdk-lib/aws-iam"
import { Construct } from "constructs"

export interface SpaDistributionConfig {
  distributionId: string
  originPath: string
}

export interface S3BucketPolicyStackProps extends cdk.StackProps {
  scopeName: string
  bucketName: string
  spaDistributions: SpaDistributionConfig[]
}

//-- One policy for the shared bucket: each SPA distribution may read only its own `www/<app>` prefix.
export class S3BucketPolicyStack extends cdk.Stack {
  constructor(
    scope: Construct,
    id: string,
    { scopeName, bucketName, spaDistributions, ...props }: S3BucketPolicyStackProps,
  ) {
    super(scope, id, props)

    const bucket = s3.Bucket.fromBucketName(this, `${scopeName}SharedBucket`, bucketName)

    const bucketPolicy = new s3.BucketPolicy(this, `${scopeName}SharedBucketPolicy`, {
      bucket: bucket,
    })

    for (const spa of spaDistributions) {
      const s3Path = spa.originPath.startsWith("/") ? spa.originPath.slice(1) : spa.originPath

      bucketPolicy.document.addStatements(
        new iam.PolicyStatement({
          effect: iam.Effect.ALLOW,
          principals: [new iam.ServicePrincipal("cloudfront.amazonaws.com")],
          actions: ["s3:GetObject"],
          resources: [`arn:aws:s3:::${bucketName}/${s3Path}/*`],
          conditions: {
            StringEquals: {
              "AWS:SourceArn": `arn:aws:cloudfront::${this.account}:distribution/${spa.distributionId}`,
            },
          },
        }),
      )
    }

    new cdk.CfnOutput(this, `${scopeName}SharedBucketPolicyCreated`, {
      value: "true",
      description: `S3 Bucket Policy created for ${scopeName}`,
      exportName: `${scopeName}-shared-bucket-policy-created`,
    })
  }
}
