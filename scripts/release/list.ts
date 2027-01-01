// Writes the list of a release's files, fenir.json, and the script that installs it, install.sh, beside them:
//   node scripts/release/list.ts <version> <commit> <folder with the files>
import fs from "node:fs"
import path from "node:path"
import { sumOf, type Release } from "../../packages/server/src/newer/release.ts"
import { systems } from "./bundle.ts"

export async function list(version: string, commit: string, folder: string): Promise<Release> {
  const files: Release["files"] = []
  for (const system of Object.keys(systems)) {
    const name = `fenir-${version}-${system}.${system.startsWith("windows") ? "zip" : "tar.xz"}`, at = path.join(folder, name)
    if (fs.existsSync(at)) files.push({ name, system, size: fs.statSync(at).size, sha256: await sumOf(at) })
  }
  if (!files.length) throw new Error(`${folder} holds nothing of ${version}`)
  fs.writeFileSync(path.join(folder, "fenir.json"), JSON.stringify({ version, commit, files } satisfies Release, undefined, 2) + "\n")
  const lines = files.filter((f) => !f.system.startsWith("windows")).map((f) => `if [ "$system" = ${f.system} ]; then sum=${f.sha256} size=${Math.ceil(f.size / 1e6)}; fi`)
  const script = fs.readFileSync(path.join(import.meta.dirname, "install.sh"), "utf8").replaceAll("@VERSION@", version).replace("# @FILES@", () => lines.join("\n  "))
  fs.writeFileSync(path.join(folder, "install.sh"), script)
  return { version, commit, files }
}

if (import.meta.main) {
  const [version, commit, folder] = process.argv.slice(2)
  if (!version || !commit || !folder) throw new Error("Usage: list.ts <version> <commit> <folder with the files>")
  for (const f of (await list(version, commit, folder)).files) console.log(`${f.sha256}  ${f.name}`)
}
