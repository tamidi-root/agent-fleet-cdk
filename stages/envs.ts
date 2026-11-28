export interface Envs {
  CLOUDFRONT_PUBLIC_KEY_PEM: string //-- public half of the signed-URL keypair, from the shared tamidi/cloudfront-keypairs secret
  ROOT_DOMAIN_NAME: string //-- valid top level domain name
  APP_DOMAIN_NAME: string //-- app domain name must be equal or sub domain of root domain name
  APP_ID: string //-- app ID must be unique among all apps in the same AWS account
  GITHUB_REPO: string //-- owner/name of the monorepo that deploys code into this infra
  GITHUB_OIDC_SUB_PREFIX?: string //-- immutable OIDC subject prefix of that repo, if GitHub uses one
}
