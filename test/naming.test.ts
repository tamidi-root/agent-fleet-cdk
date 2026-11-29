import { hostsOf, scopeNameOf } from "../utils/naming"

test("scope name joins environment and app id", () => {
  expect(scopeNameOf("staging", "tamidi-agents")).toBe("staging-tamidi-agents")
})

test("staging hosts", () => {
  expect(hostsOf("staging.agents.tamidi.com")).toEqual({
    console: "staging.agents.tamidi.com",
    admin: "admin.staging.agents.tamidi.com",
    api: "api.staging.agents.tamidi.com",
    socket: "wss.staging.agents.tamidi.com",
    static: "static.staging.agents.tamidi.com",
    installer: "get.staging.agents.tamidi.com",
  })
})

test("production hosts", () => {
  expect(hostsOf("agents.tamidi.com")).toEqual({
    console: "agents.tamidi.com",
    admin: "admin.agents.tamidi.com",
    api: "api.agents.tamidi.com",
    socket: "wss.agents.tamidi.com",
    static: "static.agents.tamidi.com",
    installer: "get.agents.tamidi.com",
  })
})
