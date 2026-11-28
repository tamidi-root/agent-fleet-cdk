#!/usr/bin/env node
/**
 * Manage the shared CloudFront keypairs secret (see utils/cloudfront-keypairs.ts).
 *
 *   npx dotenv-cli -- npx ts-node scripts/cloudfront-keypair.ts list
 *   npx dotenv-cli -- npx ts-node scripts/cloudfront-keypair.ts add <appId> <environment> [--rotate]
 *   npx dotenv-cli -- npx ts-node scripts/cloudfront-keypair.ts migrate <appId> [<appId> ...]
 *
 * `add` generates a fresh pair for an entry that does not exist yet, and refuses to touch one that
 * does unless `--rotate` is given — rotating invalidates every URL signed with the old key, see the
 * README before doing it.
 *
 * `migrate` copies the legacy per-environment secrets `<appId>/cloudfront-keypair/<environment>`
 * into the shared secret verbatim, so the public key material — and therefore the deployed
 * CloudFront PublicKey — does not change. Re-running it is safe: an entry already present with the
 * same value is skipped, one present with a different value is an error.
 *
 * Read-modify-write with no conditional put: run one of these at a time.
 */
import assert from "assert"
import { SecretsManagerClient, GetSecretValueCommand } from "@aws-sdk/client-secrets-manager"

import {
  KEYPAIRS_SECRET,
  KeyPair,
  keyPairId,
  getKeyPair,
  setKeyPair,
  listKeyPairIds,
  readKeyPairs,
  generateKeyPair,
  writeKeyPairs,
} from "../utils/cloudfront-keypairs"

const ENVIRONMENTS = ["staging", "production"]

const main = async () => {
  const region = process.env.AWS_REGION
  assert.ok(region, "AWS_REGION is required")
  const client = new SecretsManagerClient({ region })

  const [command, ...rest] = process.argv.slice(2)
  const existing = await readKeyPairs(client)
  const pairs = { ...(existing ?? {}) }

  switch (command) {
    case "list": {
      assert.ok(existing, `${KEYPAIRS_SECRET} does not exist`)
      for (const id of listKeyPairIds(existing)) {
        console.log(id)
      }
      return
    }

    case "add": {
      const [appId, environment] = rest
      const rotate = rest.includes("--rotate")
      assert.ok(appId && environment, "usage: add <appId> <environment> [--rotate]")
      const id = keyPairId(appId, environment)
      if (getKeyPair(pairs, id) && !rotate) {
        throw new Error(`${id} already exists in ${KEYPAIRS_SECRET}; pass --rotate to replace it`)
      }
      setKeyPair(pairs, id, generateKeyPair())
      await writeKeyPairs(client, pairs, !!existing)
      console.log(`${rotate ? "rotated" : "added"} ${id} in ${KEYPAIRS_SECRET}`)
      return
    }

    case "migrate": {
      assert.ok(rest.length, "usage: migrate <appId> [<appId> ...]")
      let changed = false
      for (const appId of rest) {
        for (const environment of ENVIRONMENTS) {
          const legacyName = `${appId}/cloudfront-keypair/${environment}`
          const result = await client.send(new GetSecretValueCommand({ SecretId: legacyName }))
          const { privateKey, publicKey }: KeyPair = JSON.parse(result.SecretString!)
          assert.ok(privateKey && publicKey, `${legacyName} is missing privateKey or publicKey`)

          const id = keyPairId(appId, environment)
          const current = getKeyPair(pairs, id)
          if (current) {
            if (current.privateKey !== privateKey || current.publicKey !== publicKey) {
              throw new Error(`${id} already exists in ${KEYPAIRS_SECRET} with a different value than ${legacyName}`)
            }
            console.log(`${id}: already migrated`)
            continue
          }
          setKeyPair(pairs, id, { privateKey, publicKey })
          changed = true
          console.log(`${id}: copied from ${legacyName}`)
        }
      }
      if (changed) {
        await writeKeyPairs(client, pairs, !!existing)
        console.log(`wrote ${KEYPAIRS_SECRET}`)
      }
      return
    }

    default:
      throw new Error("usage: list | add <appId> <environment> [--rotate] | migrate <appId> [<appId> ...]")
  }
}

main().catch((e) => {
  console.error(e.message ?? e)
  process.exit(1)
})
