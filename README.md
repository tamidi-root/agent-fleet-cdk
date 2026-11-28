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

Scope is Lambda, CloudFront, Secrets Manager and S3 (plus the certificates, DNS records, API Gateway and
EventBridge Scheduler role the Lambda needs, as in myshop-v2). Databases and other servers live on the VPS.

| Stack | Region | What |
|---|---|---|
| `tamidi-agentsGithubOidc` | app region | account-wide GitHub Actions OIDC provider (once per account) |
| CloudfrontCertificateStack | us-east-1 | `<domain>` + `*.<domain>` for CloudFront |
| RegionalCertificateStack | app region | same, for the `api.` and `wss.` API Gateway domains |
| SecretsStack | app region | Secrets Manager `<env>-tamidi-agents/backend` (JSON), read by the API Lambda |
| ApiStack | app region | `<env>-tamidi-agents-api` Lambda: HTTP API `api.<domain>` (incl. `/hooks/*`), WebSocket `wss.<domain>` |
| JobSchedulerStack | app region | role EventBridge Scheduler uses to invoke the API Lambda (the backend creates its own schedules) |
| S3BucketStack | us-east-1 | platform bucket `<env>-tamidi-agents`: `www/<app>` builds, `skills/` catalog |
| ConsoleWebStack / AdminWebStack | us-east-1 | CloudFront SPAs on `<domain>` and `admin.<domain>` |
| S3BucketPolicyStack | us-east-1 | each SPA reads only its `www/<app>` prefix |
| GithubDeployRoleStack | app region | `<env>-tamidi-agents-github-deploy`, assumable only from the monorepo's `<env>` GitHub environment |

`<domain>` is `staging.agents.tamidi.com` or `agents.tamidi.com`. Tenant data never lives here: agents,
computers, memory and model keys belong to the tenant.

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
