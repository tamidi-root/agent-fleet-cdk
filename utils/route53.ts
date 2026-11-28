import * as cdk from "aws-cdk-lib"
import * as route53 from "aws-cdk-lib/aws-route53"
import { Construct } from "constructs"

//-- Imports the root hosted zone once per stack; later calls in the same stack reuse it.
//-- tamidi.com has two hosted zones with the same name (the old one hit the record cap), so the
//-- delegated one is pinned with HOSTED_ZONE_ID; without it the zone is looked up by name.
export function importHostedZone(scope: Construct) {
  const rootDomainName = process.env.ROOT_DOMAIN_NAME
  if (!rootDomainName) throw new Error("ROOT_DOMAIN_NAME is required")

  const stack = cdk.Stack.of(scope)
  const existing = stack.node.tryFindChild("HostedZone") as route53.IHostedZone | undefined
  if (existing) return existing

  const hostedZoneId = process.env.HOSTED_ZONE_ID
  if (hostedZoneId) {
    return route53.HostedZone.fromHostedZoneAttributes(stack, "HostedZone", {
      hostedZoneId,
      zoneName: rootDomainName,
    })
  }

  return route53.HostedZone.fromLookup(stack, "HostedZone", {
    domainName: rootDomainName,
  })
}
