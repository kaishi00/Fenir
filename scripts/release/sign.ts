// Writes the list of a release's files, fenir.json, and its signature, fenir.json.sig, beside them:
//   FENIR_RELEASE_KEY=<private key, PEM> node scripts/release/sign.ts <version> <commit> <folder with the files>
// The key's public half has to be in scripts/setup/release.ts already, or nobody would believe the list.
import { createPrivateKey } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { believed, signed, sumOf, type Release } from "../setup/release.ts"
import { systems } from "./bundle.ts"

const [version, commit, folder] = process.argv.slice(2), key = process.env.FENIR_RELEASE_KEY
if (!version || !commit || !folder || !key) throw new Error("Usage: FENIR_RELEASE_KEY=<private key> sign.ts <version> <commit> <folder with the files>")
const files: Release["files"] = []
for (const system of Object.keys(systems)) {
  const name = `fenir-${version}-${system}.${system.startsWith("windows") ? "zip" : "tar.xz"}`, at = path.join(folder, name)
  files.push({ name, system, size: fs.statSync(at).size, sha256: await sumOf(at) })
}
const text = JSON.stringify({ version, commit, files } satisfies Release, undefined, 2) + "\n", signature = signed(text, createPrivateKey(key))
believed(text, signature)
fs.writeFileSync(path.join(folder, "fenir.json"), text)
fs.writeFileSync(path.join(folder, "fenir.json.sig"), signature + "\n")
