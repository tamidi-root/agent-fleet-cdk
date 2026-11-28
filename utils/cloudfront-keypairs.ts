import { generateKeyPairSync } from "crypto"
import {
  SecretsManagerClient,
  GetSecretValueCommand,
  CreateSecretCommand,
  PutSecretValueCommand,
} from "@aws-sdk/client-secrets-manager"

/**
 * CloudFront signed-URL keypairs for every app in the account, in one Secrets Manager secret.
 *
 * Shared by prochain and myshop (one secret instead of one per app per environment, to save the
 * per-secret charge). The value is a flat JSON object of strings, two keys per app environment,
 * each holding one half base64-encoded:
 *
 *   { "prochain_staging_privateKey": "<b64 pkcs8 pem>", "prochain_staging_publicKey": "<b64 spki pem>", ... }
 *
 * Flat, with plain `_`-separated key names, so the console's Key/value tab can show and edit it, and
 * so a single value can be referenced by key (CloudFormation dynamic references, ECS/Lambda secret
 * injection), which only reach top-level string keys.
 *
 * This file is duplicated verbatim in prochain/cdk/utils and myshop-v2/cdk/utils; keep them equal.
 */
export const KEYPAIRS_SECRET = "tamidi/cloudfront-keypairs"

export interface KeyPair {
  privateKey: string
  publicKey: string
}

//-- The secret's whole value: `<APP_ID>_<environment>_privateKey` and `..._publicKey` -> base64 PEM
export type KeyPairs = Record<string, string>

export const keyPairId = (appId: string, environment: string) => `${appId}_${environment}`

export const getKeyPair = (pairs: KeyPairs | undefined, id: string): KeyPair | undefined => {
  const privateKey = pairs?.[`${id}_privateKey`]
  const publicKey = pairs?.[`${id}_publicKey`]
  return privateKey && publicKey ? { privateKey, publicKey } : undefined
}

export const setKeyPair = (pairs: KeyPairs, id: string, { privateKey, publicKey }: KeyPair) => {
  pairs[`${id}_privateKey`] = privateKey
  pairs[`${id}_publicKey`] = publicKey
}

//-- The `<APP_ID>_<environment>` ids that have a complete pair
export const listKeyPairIds = (pairs: KeyPairs): string[] =>
  Object.keys(pairs)
    .filter((key) => key.endsWith("_publicKey"))
    .map((key) => key.slice(0, -"_publicKey".length))
    .filter((id) => getKeyPair(pairs, id))
    .sort()

export async function readKeyPairs(client: SecretsManagerClient): Promise<KeyPairs | undefined> {
  try {
    const result = await client.send(new GetSecretValueCommand({ SecretId: KEYPAIRS_SECRET }))
    return JSON.parse(result.SecretString!)
  } catch (e: any) {
    if (e.name === "ResourceNotFoundException") {
      return undefined
    }
    throw e
  }
}

/**
 * The PEM public halves for an app's environments, in the order asked. Used by synth.
 *
 * Read-only on purpose. Two repos synth against this one secret, and Secrets Manager has no
 * conditional write, so a get-or-create here would let concurrent synths of different apps each
 * read, add their entry and write back — the later write silently dropping the earlier one's key.
 * A missing entry is therefore an error; entries are added deliberately with
 * `scripts/cloudfront-keypair.ts add`.
 */
export async function readPublicKeyPems(
  client: SecretsManagerClient,
  appId: string,
  environments: string[],
): Promise<string[]> {
  const pairs = await readKeyPairs(client)
  return environments.map((environment) => {
    const id = keyPairId(appId, environment)
    const pair = getKeyPair(pairs, id)
    if (!pair) {
      throw new Error(
        `Secrets Manager secret ${KEYPAIRS_SECRET} has no "${id}" keypair. ` +
          `Add it with: npx ts-node scripts/cloudfront-keypair.ts add ${appId} ${environment}`,
      )
    }
    return Buffer.from(pair.publicKey, "base64").toString("utf-8")
  })
}

export function generateKeyPair(): KeyPair {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  })
  return {
    privateKey: Buffer.from(privateKey).toString("base64"),
    publicKey: Buffer.from(publicKey).toString("base64"),
  }
}

export async function writeKeyPairs(client: SecretsManagerClient, pairs: KeyPairs, exists: boolean) {
  const SecretString = JSON.stringify(pairs)
  if (exists) {
    await client.send(new PutSecretValueCommand({ SecretId: KEYPAIRS_SECRET, SecretString }))
  } else {
    await client.send(
      new CreateSecretCommand({
        Name: KEYPAIRS_SECRET,
        Description:
          "CloudFront signed-URL keypairs, keys <APP_ID>_<environment>_privateKey/_publicKey. Public halves are deployed as CloudFront PublicKeys.",
        SecretString,
      }),
    )
  }
}
