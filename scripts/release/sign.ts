// Signs a release's list, once its files are still what the list says:
//   FENIR_RELEASE_KEY=<private key, PEM> node scripts/release/sign.ts <folder with fenir.json and the files>
// The key's public half has to be in packages/server/src/newer/release.ts already, or nobody would believe the list.
import { createPrivateKey } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { believed, signed, sumOf } from "../../packages/server/src/newer/release.ts"
import { systems } from "./bundle.ts"

const folder = process.argv[2], key = process.env.FENIR_RELEASE_KEY
if (!folder || !key) throw new Error("Usage: FENIR_RELEASE_KEY=<private key> sign.ts <folder with fenir.json and the files>")
const text = fs.readFileSync(path.join(folder, "fenir.json"), "utf8"), signature = signed(text, createPrivateKey(key)), { files } = believed(text, signature)
if (files.length !== Object.keys(systems).length) throw new Error("A release has a file for every system")
for (const f of files) if (await sumOf(path.join(folder, f.name)) !== f.sha256) throw new Error(`${f.name} isn't what the list says`)
fs.writeFileSync(path.join(folder, "fenir.json.sig"), signature + "\n")
