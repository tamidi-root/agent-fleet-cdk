import * as cdk from "aws-cdk-lib"
import * as acm from "aws-cdk-lib/aws-certificatemanager"
import { Construct } from "constructs"

import { importHostedZone } from "../utils/route53"

export interface SharedCertificateStackProps extends cdk.StackProps {
  certificateName: string
  primaryDomainName: string
  subjectAlternativeNames?: string[]
}

export class SharedCertificateStack extends cdk.Stack {
  public readonly certificate: acm.Certificate

  constructor(
    scope: Construct,
    id: string,
    { certificateName, primaryDomainName, subjectAlternativeNames = [], ...props }: SharedCertificateStackProps,
  ) {
    super(scope, id, props)

    const hostedZone = importHostedZone(this)

    this.certificate = new acm.Certificate(this, `${certificateName}Certificate`, {
      domainName: primaryDomainName,
      subjectAlternativeNames,
      validation: acm.CertificateValidation.fromDns(hostedZone),
    })
    this.certificate.applyRemovalPolicy(cdk.RemovalPolicy.DESTROY)

    new cdk.CfnOutput(this, `${certificateName}CertificateArn`, {
      value: this.certificate.certificateArn,
      description: `ACM certificate ARN for ${certificateName}`,
      exportName: `${certificateName}-certificate-arn`,
    })
  }
}
