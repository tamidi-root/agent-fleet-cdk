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
