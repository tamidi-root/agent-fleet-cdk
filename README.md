# agent-fleet · cdk

Platform infrastructure for Agent Fleet, laid out like `myshop-v2/cdk`: one `BaseStage` per environment
(`tamidi-agentsStaging`, `tamidi-agentsProduction`), stacks in `lib/`, shared helpers in `utils/`.

Infra owns resources only. Every Lambda is created with placeholder code; the
[monorepo](https://github.com/tamidi-root/agent-fleet-monorepo) GitHub Actions replace the code and sync
the web builds to S3, through a deploy role this repo creates (GitHub OIDC, no stored AWS keys).

## Environments

| | Staging | Production |
|---|---|---|
| Console (home + app) | `staging.agents.tamidi.com` | `agents.tamidi.com` |
| Platform admin | `admin.staging.agents.tamidi.com` | `admin.agents.tamidi.com` |
| API (+ `/hooks/*`) | `api.staging.agents.tamidi.com` | `api.agents.tamidi.com` |
| WebSocket | `wss.staging.agents.tamidi.com` | `wss.agents.tamidi.com` |

## Stacks

Scope is Lambda, CloudFront and S3 (plus the certificates, DNS records, API Gateway and EventBridge Scheduler
role the Lambda needs, as in myshop-v2). Databases and other servers live on the VPS. App secrets are GitHub
Actions secrets of the monorepo; the only AWS secret used is the shared `tamidi/cloudfront-keypairs`.

| Stack | Region | What |
|---|---|---|
| `tamidi-agentsGithubOidc` | app region | account-wide GitHub Actions OIDC provider (once per account) |
| CloudfrontCertificateStack | us-east-1 | `<domain>` + `*.<domain>` for CloudFront |
| RegionalCertificateStack | app region | same, for the `api.` and `wss.` API Gateway domains |
| ApiStack | app region | `<env>-tamidi-agents-api` Lambda: HTTP API `api.<domain>` (incl. `/hooks/*`), WebSocket `wss.<domain>` |
| JobSchedulerStack | app region | role EventBridge Scheduler uses to invoke the API Lambda (the backend creates its own schedules) |
| S3BucketStack | us-east-1 | platform bucket `<env>-tamidi-agents`: `www/<app>` builds, `assets/` files |
| CloudfrontStaticStack | us-east-1 | `static.<domain>`: signed-URL assets (`assets/`), public files (`assets/public/`) |
| ConsoleWebStack / AdminWebStack | us-east-1 | CloudFront SPAs on `<domain>` and `admin.<domain>` |
| S3BucketPolicyStack | us-east-1 | each SPA reads only its `www/<app>` prefix; static reads/writes `assets/` |
| GithubDeployRoleStack | app region | `<env>-tamidi-agents-github-deploy`, assumable only from the monorepo's `<env>` GitHub environment |
| MemoryStack | app region | agent memory: platform bucket `<env>-tamidi-agents-memory` (KMS, versioned), the tag-scoped platform role, the broker role tenants' roles trust, the SNS topic quick-create stacks report to, and the public quick-create template |

`<domain>` is `staging.agents.tamidi.com` or `agents.tamidi.com`. Agents, computers, memory and model keys
belong to the tenant. Memory lives here only when a tenant picks platform storage (Settings → Memory); otherwise
it is in the tenant's own S3 bucket, which the platform reaches through the tenant's role and ExternalId only.

## Agent memory

- The broker role (`<env>-agent-memory-broker`), the topic (`<env>-agent-memory-connect`) and the templates bucket
  (`<env>-agent-memory-templates-<account>`) appear in tenants' AWS accounts, so they carry no brand name.
- The templates bucket is public-read (the quick-create link needs it). The account's S3 Block Public Access must
  allow public bucket policies for it.
- `lib/memory-connect-template.ts` builds the same role as the monorepo's
  `apps/backend/src/helpers/memory-policies.ts`; change both together and bump `MEMORY_TEMPLATE_VERSION`.

## CloudFront signing keypair

Shared with myshop and prochain in one Secrets Manager secret, `tamidi/cloudfront-keypairs`: flat string keys
`<APP_ID>_<environment>_privateKey` / `_publicKey`, base64-encoded (see `utils/cloudfront-keypairs.ts`).
Synth reads the public half and fails if the entry is missing. The `tamidi-agents_staging` and
`tamidi-agents_production` entries exist. Add or rotate an entry, one run at a time:

- npx dotenv-cli -- npx ts-node scripts/cloudfront-keypair.ts list
- npx dotenv-cli -- npx ts-node scripts/cloudfront-keypair.ts add <appId> <environment> [--rotate]

## How to deploy

Prerequisites:

- the `tamidi.com` hosted zone (`HOSTED_ZONE_ID`; a retired zone with the same name also exists)
- an IAM user with admin access and its access key
- `.env` populated from `.env.template`

Deploy steps:

- yarn install
- yarn cdk bootstrap (once per region: ap-southeast-1 and us-east-1; already done for this account)
- yarn cdk ls
- yarn cdk deploy tamidi-agentsGithubOidc "tamidi-agentsStaging/*"
- yarn cdk deploy "tamidi-agentsProduction/*"

After a first deploy, copy the `...GithubDeployRoleArn` output into the monorepo's GitHub environment
(`staging` / `production`) as the variable `AWS_DEPLOY_ROLE_ARN`.

## Tests

`yarn test` synthesizes the staging stage offline (hosted zone answered from context) and checks the wiring.
