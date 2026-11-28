import * as cdk from "aws-cdk-lib"
import * as s3 from "aws-cdk-lib/aws-s3"
import { Construct } from "constructs"

export interface S3BucketStackProps extends cdk.StackProps {
  bucketName: string
  assetsPath: string
  scopeName: string
}

export class S3BucketStack extends cdk.Stack {
  public readonly bucket: s3.Bucket
  public readonly bucketName: string

  constructor(scope: Construct, id: string, { bucketName, scopeName, assetsPath, ...props }: S3BucketStackProps) {
    super(scope, id, props)

    // Use bucket name from props
    this.bucketName = bucketName

    // Create S3 bucket
    this.bucket = new s3.Bucket(this, `${scopeName}SharedBucket`, {
      bucketName: this.bucketName,
      versioned: true,
      encryption: s3.BucketEncryption.S3_MANAGED,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
      cors: [
        {
          allowedMethods: [
            s3.HttpMethods.GET,
            s3.HttpMethods.HEAD,
            s3.HttpMethods.PUT,
            s3.HttpMethods.POST,
            s3.HttpMethods.DELETE,
          ],
          allowedOrigins: ["*"],
          allowedHeaders: ["*"],
          exposedHeaders: ["ETag", "x-amz-meta-custom-header"],
          maxAge: 3000,
        },
      ],
      lifecycleRules: [
        {
          id: `${scopeName}-tmp-cleanup-rule`,
          enabled: true,
          prefix: `${assetsPath}/tmp/`,
          expiration: cdk.Duration.days(1),
          abortIncompleteMultipartUploadAfter: cdk.Duration.days(1),
        },
      ],
    })

    // Add CloudFormation outputs
    new cdk.CfnOutput(this, `${scopeName}SharedBucketArn`, {
      value: this.bucket.bucketArn,
      description: `S3 Bucket ARN for ${scopeName}`,
      exportName: `${scopeName}-shared-bucket-arn`,
    })
  }
}
