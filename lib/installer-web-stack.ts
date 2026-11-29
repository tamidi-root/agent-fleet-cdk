import * as cdk from "aws-cdk-lib"
import * as acm from "aws-cdk-lib/aws-certificatemanager"
import * as cloudfront from "aws-cdk-lib/aws-cloudfront"
import * as origins from "aws-cdk-lib/aws-cloudfront-origins"
import * as route53 from "aws-cdk-lib/aws-route53"
import * as route53targets from "aws-cdk-lib/aws-route53-targets"
import * as s3 from "aws-cdk-lib/aws-s3"
import { Construct } from "constructs"

import { importHostedZone } from "../utils/route53"

export interface InstallerWebStackProps extends cdk.StackProps {
  bucketName: string
  domainName: string //-- get.<domain>
  originPath: string //-- /www/get
  certificate: acm.ICertificate
}

//-- get.<domain>: fleet-host for tenant machines (install.sh, install.ps1, signed binaries under /fleet-host/).
//-- The monorepo's release workflow uploads under www/get with the cache headers that matter: versioned files
//-- are immutable, install.sh / install.ps1 / fleet-host/latest are short-lived, so a release shows up without
//-- an invalidation. Not an SPA: a missing file is a 404.
export class InstallerWebStack extends cdk.Stack {
  public readonly distributionId: string

  constructor(scope: Construct, id: string, { bucketName, domainName, originPath, certificate, ...props }: InstallerWebStackProps) {
    super(scope, id, props)

    const hostedZone = importHostedZone(this)
    const idName = domainName.replaceAll(".", "-")
    const bucket = s3.Bucket.fromBucketName(this, `${idName}InstallerBucket`, bucketName)

    const distribution = new cloudfront.Distribution(this, `${idName}InstallerDistribution`, {
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(bucket, { originPath }),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD,
        cachedMethods: cloudfront.CachedMethods.CACHE_GET_HEAD,
        //-- honors the Cache-Control each object was uploaded with
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        compress: true,
      },
      domainNames: [domainName],
      certificate,
    })

    this.distributionId = distribution.distributionId

    const aliasRecord = new route53.ARecord(this, `${idName}InstallerAliasRecord`, {
      zone: hostedZone,
      recordName: domainName,
      target: route53.RecordTarget.fromAlias(new route53targets.CloudFrontTarget(distribution)),
    })
    aliasRecord.applyRemovalPolicy(cdk.RemovalPolicy.DESTROY)

    new cdk.CfnOutput(this, `${idName}InstallerDistributionId`, {
      value: distribution.distributionId,
      description: `CloudFront Distribution ID for ${domainName} (fleet-host installer)`,
      exportName: `${idName}-installer-distribution-id`,
    })
  }
}
