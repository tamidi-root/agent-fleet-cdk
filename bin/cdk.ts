#!/usr/bin/env node
import assert from "assert"
import * as cdk from "aws-cdk-lib"
import { SecretsManagerClient } from "@aws-sdk/client-secrets-manager"
import { STSClient, GetCallerIdentityCommand } from "@aws-sdk/client-sts"

import { GithubOidcStack } from "../lib/github-oidc-stack"
import { BaseStage } from "../stages/base"
import { readPublicKeyPems } from "../utils/cloudfront-keypairs"

;(async () => {
  const region = process.env.AWS_REGION
  const rootDomainName = process.env.ROOT_DOMAIN_NAME
  const appDomainName = process.env.APP_DOMAIN_NAME
  const appId = process.env.APP_ID
  const githubRepo = process.env.GITHUB_REPO

  assert.ok(region && rootDomainName && appDomainName && appId && githubRepo)

  const stsClient = new STSClient({ region })
  const { Account: account } = await stsClient.send(new GetCallerIdentityCommand({}))
  assert.ok(account)

  const smClient = new SecretsManagerClient({ region })

  //-- Public halves of the CloudFront signing keypairs, from the secret shared with myshop and
  //-- prochain. Read only: a missing entry fails the synth, see utils/cloudfront-keypairs.ts.
  const [stagingPublicKey, productionPublicKey] = await readPublicKeyPems(smClient, appId, [
    "staging",
    "production",
  ])

  const app = new cdk.App()
  const env = { account, region }
  const baseEnvs = {
    ROOT_DOMAIN_NAME: rootDomainName,
    APP_DOMAIN_NAME: appDomainName,
    APP_ID: appId,
    GITHUB_REPO: githubRepo,
    GITHUB_OIDC_SUB_PREFIX: process.env.GITHUB_OIDC_SUB_PREFIX,
  }

  //-- account-wide; skip when the account already has the GitHub OIDC provider
  if (process.env.GITHUB_OIDC_PROVIDER_EXISTS !== "true") {
    new GithubOidcStack(app, `${appId}GithubOidc`, { env })
  }

  new BaseStage(app, `${appId}Staging`, {
    env,
    envs: { ...baseEnvs, CLOUDFRONT_PUBLIC_KEY_PEM: stagingPublicKey },
    environment: "staging",
    domainName: `staging.${appDomainName}`,
  })

  new BaseStage(app, `${appId}Production`, {
    env,
    envs: { ...baseEnvs, CLOUDFRONT_PUBLIC_KEY_PEM: productionPublicKey },
    environment: "production",
    domainName: `${appDomainName}`,
  })
})()
