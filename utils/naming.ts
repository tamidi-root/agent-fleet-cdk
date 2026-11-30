import { MEMORY_TEMPLATE_KEY } from "../lib/memory-connect-template"

//-- Every resource of one environment shares this prefix, e.g. `staging-tamidi-agents-api`.
export function scopeNameOf(environment: string, appId: string) {
  return `${environment}-${appId}`
}

//-- Public host names of one environment. `domainName` is `staging.agents.tamidi.com` or `agents.tamidi.com`.
//-- Webhooks are routes of the API (/hooks/*), as in myshop-v2.
export function hostsOf(domainName: string) {
  return {
    console: domainName,
    admin: `admin.${domainName}`,
    api: `api.${domainName}`,
    socket: `wss.${domainName}`,
    static: `static.${domainName}`, //-- signed-URL assets (CloudFrontStaticStack builds this host itself)
    installer: `get.${domainName}`, //-- fleet-host: install.sh, install.ps1, signed binaries
  }
}

//-- Agent memory resources of one environment. The broker role, the topic and the templates bucket appear in
//-- tenants' AWS accounts (trust policies, the quick-create template), so they carry no brand name; the templates
//-- bucket name is global, hence the account id.
export function memoryNamesOf(environment: string, appId: string, account: string, region: string) {
  const scopeName = scopeNameOf(environment, appId)
  const templatesBucket = `${environment}-agent-memory-templates-${account}`
  const brokerRole = `${environment}-agent-memory-broker`
  const platformRole = `${scopeName}-memory-platform`
  const topic = `${environment}-agent-memory-connect`

  return {
    bucket: `${scopeName}-memory`,
    keyAlias: `alias/${scopeName}-memory`,
    platformRole,
    brokerRole,
    topic,
    templatesBucket,
    platformRoleArn: `arn:aws:iam::${account}:role/${platformRole}`,
    brokerRoleArn: `arn:aws:iam::${account}:role/${brokerRole}`,
    topicArn: `arn:aws:sns:${region}:${account}:${topic}`,
    templateUrl: `https://${templatesBucket}.s3.${region}.amazonaws.com/${MEMORY_TEMPLATE_KEY}`,
  }
}

export type MemoryNames = ReturnType<typeof memoryNamesOf>
