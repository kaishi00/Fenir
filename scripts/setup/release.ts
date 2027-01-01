// What a release says about its files, signed with Fenir's own key. Only a text that one of the keys signed is believed.
import { createHash, createPublicKey, sign, verify, type KeyObject } from "node:crypto"
import fs from "node:fs"

/** The public halves, as base64 of their DER. More than one, so that a lost key doesn't end updates for everyone. */
export const keys: string[] = []

export type Release = { version: string; commit: string; files: { name: string; system: string; size: number; sha256: string }[] }

export const signed = (text: string, key: KeyObject): string => sign(null, Buffer.from(text), key).toString("base64")

/** The list in a release, or an error if none of the keys signed exactly this text. */
export function believed(text: string, signature: string, by = keys): Release {
  const good = by.some((k) => verify(null, Buffer.from(text), createPublicKey({ key: Buffer.from(k, "base64"), format: "der", type: "spki" }), Buffer.from(signature, "base64")))
  if (!good) throw new Error("This isn't signed by Fenir.")
  return JSON.parse(text) as Release
}

export async function sumOf(file: string): Promise<string> {
  const hash = createHash("sha256")
  for await (const part of fs.createReadStream(file)) hash.update(part)
  return hash.digest("hex")
}
