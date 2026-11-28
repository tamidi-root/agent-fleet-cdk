import * as cdk from "aws-cdk-lib"
import * as acm from "aws-cdk-lib/aws-certificatemanager"
import * as cloudfront from "aws-cdk-lib/aws-cloudfront"
import * as origins from "aws-cdk-lib/aws-cloudfront-origins"
import * as s3 from "aws-cdk-lib/aws-s3"
import * as route53 from "aws-cdk-lib/aws-route53"
import * as route53targets from "aws-cdk-lib/aws-route53-targets"
import { Construct } from "constructs"

import { importHostedZone } from "../utils/route53"

export interface AppWebStackProps extends cdk.StackProps {
  bucketName: string
  spaDomainName: string
  originPath: string
  certificate: acm.ICertificate
}

export class AppWebStack extends cdk.Stack {
  public readonly distributionId: string

  constructor(
    scope: Construct,
    id: string,
    { bucketName, spaDomainName, originPath, certificate, ...props }: AppWebStackProps,
  ) {
    super(scope, id, props)

    const hostedZone = importHostedZone(this)

    const idName = spaDomainName.replaceAll(".", "-")

    const bucket = s3.Bucket.fromBucketName(this, `${idName}SpaBucket`, bucketName)

    //-- every request is prefixed with originPath, e.g. /www/console-web
    const s3Origin = origins.S3BucketOrigin.withOriginAccessControl(bucket, {
      originPath,
    })

    const distribution = new cloudfront.Distribution(this, `${idName}SpaDistribution`, {
      defaultBehavior: {
        origin: s3Origin,
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD_OPTIONS,
        cachedMethods: cloudfront.CachedMethods.CACHE_GET_HEAD_OPTIONS,
        cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
        originRequestPolicy: cloudfront.OriginRequestPolicy.CORS_S3_ORIGIN,
        responseHeadersPolicy: cloudfront.ResponseHeadersPolicy.CORS_ALLOW_ALL_ORIGINS_WITH_PREFLIGHT,
      },
      //-- hashed build files never change under their name: cache them at the edge and compress them.
      //-- index.html stays uncached (default behavior) so a deploy shows up at once.
      additionalBehaviors: {
        "/assets/*": {
          origin: s3Origin,
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD,
          cachedMethods: cloudfront.CachedMethods.CACHE_GET_HEAD,
          cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
          compress: true,
        },
      },
      domainNames: [spaDomainName],
      certificate: certificate,
      errorResponses: [
        {
          httpStatus: 404,
          responseHttpStatus: 200,
          responsePagePath: "/index.html",
          ttl: cdk.Duration.seconds(0),
        },
        {
          httpStatus: 403,
          responseHttpStatus: 200,
          responsePagePath: "/index.html",
          ttl: cdk.Duration.seconds(0),
        },
      ],
    })

    this.distributionId = distribution.distributionId

    const aliasRecord = new route53.ARecord(this, `${idName}SpaAliasRecord`, {
      zone: hostedZone,
      recordName: spaDomainName,
      target: route53.RecordTarget.fromAlias(new route53targets.CloudFrontTarget(distribution)),
    })
    aliasRecord.applyRemovalPolicy(cdk.RemovalPolicy.DESTROY)

    new cdk.CfnOutput(this, `${idName}SpaDistributionId`, {
      value: distribution.distributionId,
      description: `CloudFront Distribution ID for ${spaDomainName} SPA`,
      exportName: `${idName}-spa-distribution-id`,
    })
  }
}
