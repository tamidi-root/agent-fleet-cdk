import * as cdk from "aws-cdk-lib"
import * as acm from "aws-cdk-lib/aws-certificatemanager"
import * as cloudfront from "aws-cdk-lib/aws-cloudfront"
import * as origins from "aws-cdk-lib/aws-cloudfront-origins"
import * as s3 from "aws-cdk-lib/aws-s3"
import * as route53 from "aws-cdk-lib/aws-route53"
import * as route53targets from "aws-cdk-lib/aws-route53-targets"
import { Construct } from "constructs"

import { importHostedZone } from "../utils/route53"
import { CorsPreflightFunction } from "./cors-preflight-function"

export interface CloudFrontStaticStackProps extends cdk.StackProps {
  scopeName: string
  bucketName: string
  assetsPath: string
  domainName: string
  signerPublicKey: string
  certificate: acm.ICertificate
}

export class CloudFrontStaticStack extends cdk.Stack {
  public readonly distributionId: string

  constructor(
    scope: Construct,
    id: string,
    { scopeName, bucketName, assetsPath, domainName, signerPublicKey, certificate, ...props }: CloudFrontStaticStackProps,
  ) {
    super(scope, id, props)

    const staticDomainName = `static.${domainName}`
    const hostedZone = importHostedZone(this)

    // Look up the S3 bucket by name
    const bucket = s3.Bucket.fromBucketName(this, `${scopeName}StaticBucket`, bucketName)

    // Create S3 origin with path prefix
    const s3Origin = origins.S3BucketOrigin.withOriginAccessControl(bucket, {
      originPath: `/${assetsPath}`, // This will prefix all requests with /assetsPath
    })

    // Create CloudFront public key from environment variable
    const publicKey = new cloudfront.PublicKey(this, `${scopeName}PublicKey`, {
      encodedKey: signerPublicKey,
      publicKeyName: `${scopeName}-public-key`,
    })

    // Create CloudFront key group for signed URLs
    const keyGroup = new cloudfront.KeyGroup(this, `${scopeName}CloudFrontKeyGroup`, {
      items: [publicKey],
      comment: "Key group for signed URLs",
      keyGroupName: `${scopeName}-key-group`,
    })

    // CloudFront Function to handle CORS OPTIONS preflight at edge (before signed URL validation)
    const corsPreflightFn = new CorsPreflightFunction(this, `${scopeName}CorsPreflightFn`)

    // Create CloudFront distribution with multiple behaviors
    const distribution = new cloudfront.Distribution(this, `${scopeName}StaticDistribution`, {
      defaultBehavior: {
        origin: s3Origin,
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
        cachedMethods: cloudfront.CachedMethods.CACHE_GET_HEAD_OPTIONS,
        originRequestPolicy: cloudfront.OriginRequestPolicy.CORS_S3_ORIGIN,
        responseHeadersPolicy: cloudfront.ResponseHeadersPolicy.CORS_ALLOW_ALL_ORIGINS_WITH_PREFLIGHT,
        trustedKeyGroups: [keyGroup],
        functionAssociations: [
          {
            function: corsPreflightFn,
            eventType: cloudfront.FunctionEventType.VIEWER_REQUEST,
          },
        ],
        cachePolicy: new cloudfront.CachePolicy(this, `${scopeName}LegacyCachePolicy`, {
          cachePolicyName: `${scopeName}-legacy-cache-policy`,
          comment: `Legacy cache policy for ${scopeName} with Authorization header`,
          headerBehavior: cloudfront.CacheHeaderBehavior.allowList("Authorization"),
          queryStringBehavior: cloudfront.CacheQueryStringBehavior.all(),
          cookieBehavior: cloudfront.CacheCookieBehavior.none(),
          enableAcceptEncodingGzip: true,
          enableAcceptEncodingBrotli: true,
        }),
      },
      additionalBehaviors: {
        "/public/*": {
          origin: s3Origin,
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          cachedMethods: cloudfront.CachedMethods.CACHE_GET_HEAD_OPTIONS,
          responseHeadersPolicy: cloudfront.ResponseHeadersPolicy.CORS_ALLOW_ALL_ORIGINS_WITH_PREFLIGHT,
          cachePolicy: new cloudfront.CachePolicy(this, `${scopeName}PublicImageCachePolicy`, {
            cachePolicyName: `${scopeName}-public-image-cache-policy`,
            comment: `Cache policy for public images with width query parameter`,
            queryStringBehavior: cloudfront.CacheQueryStringBehavior.allowList("width", "height", "mode"),
            enableAcceptEncodingGzip: true,
            enableAcceptEncodingBrotli: true,
          }),
          originRequestPolicy: cloudfront.OriginRequestPolicy.CORS_S3_ORIGIN,
        },
      },
      domainNames: [staticDomainName],
      certificate,
    })

    // Expose the distribution ID
    this.distributionId = distribution.distributionId

    // Create Route53 A record pointing to CloudFront
    new route53.ARecord(this, `${scopeName}StaticAliasRecord`, {
      zone: hostedZone,
      recordName: staticDomainName,
      target: route53.RecordTarget.fromAlias(new route53targets.CloudFrontTarget(distribution)),
    })

    // Add CloudFormation outputs
    new cdk.CfnOutput(this, `${scopeName}StaticDistributionId`, {
      value: distribution.distributionId,
      description: `CloudFront Distribution ID for ${scopeName} static files`,
      exportName: `${scopeName}-static-distribution-id`,
    })

    // Outputs for CloudFront key setup
    new cdk.CfnOutput(this, `${scopeName}PublicKeyId`, {
      value: publicKey.publicKeyId,
      description: `CloudFront Public Key ID for ${scopeName}`,
      exportName: `${scopeName}-public-key-id`,
    })
  }
}
