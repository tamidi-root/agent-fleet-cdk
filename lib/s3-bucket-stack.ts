import * as cdk from "aws-cdk-lib"
import * as s3 from "aws-cdk-lib/aws-s3"
import { Construct } from "constructs"

export interface S3BucketStackProps extends cdk.StackProps {
  bucketName: string
  scopeName: string
}

//-- Platform bucket. Holds the built web apps under `www/` and the skill catalog under `skills/`.
//-- Tenant data (agent identity, memory) never lands here: tenants bring their own storage.
export class S3BucketStack extends cdk.Stack {
  public readonly bucket: s3.Bucket
  public readonly bucketName: string

  constructor(scope: Construct, id: string, { bucketName, scopeName, ...props }: S3BucketStackProps) {
    super(scope, id, props)

    this.bucketName = bucketName

    this.bucket = new s3.Bucket(this, `${scopeName}SharedBucket`, {
      bucketName: this.bucketName,
      versioned: true,
      encryption: s3.BucketEncryption.S3_MANAGED,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    })

    new cdk.CfnOutput(this, `${scopeName}SharedBucketArn`, {
      value: this.bucket.bucketArn,
      description: `S3 Bucket ARN for ${scopeName}`,
      exportName: `${scopeName}-shared-bucket-arn`,
    })
  }
}
