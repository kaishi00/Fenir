// Makes a release's folder for one system, with everything Fenir needs in it, Node included. It can be made on any
// system, since nothing in Fenir is built for one but Node:
//   pnpm --filter @fenir/web build
//   node scripts/release/bundle.ts <system> <version> <folder to put it in>
// It prints the folder. scripts/setup/server.sh or server.ps1 in there installs it, with no Node, pnpm or Git on the computer.
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { sumOf } from "../../packages/server/src/newer/release.ts"
import node from "./node.json" with { type: "json" }

/** Node's own name for each, and what pnpm calls it. */
export const systems: Record<string, { file: keyof typeof node.sums; os: string; cpu: string }> = {
  "linux-x64": { file: "linux-x64.tar.gz", os: "linux", cpu: "x64" },
  "linux-arm64": { file: "linux-arm64.tar.gz", os: "linux", cpu: "arm64" },
  "mac-arm64": { file: "darwin-arm64.tar.gz", os: "darwin", cpu: "arm64" },
  "mac-x64": { file: "darwin-x64.tar.gz", os: "darwin", cpu: "x64" },
  "windows-x64": { file: "win-x64.zip", os: "win32", cpu: "x64" },
}
const root = path.join(import.meta.dirname, "..", "..")

/** Node's program and license from nodejs.org, kept only if they are what node.json says. */
async function putNode(system: string, to: string): Promise<void> {
  const { file } = systems[system]!, name = `node-v${node.version}-${file.replace(/\.(tar\.gz|zip)$/, "")}`, windows = file.endsWith(".zip")
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "fenir-node-")), at = path.join(work, file)
  try {
    const r = await fetch(`https://nodejs.org/dist/v${node.version}/node-v${node.version}-${file}`)
    if (!r.ok) throw new Error(`nodejs.org answered ${r.status} for ${file}`)
    fs.writeFileSync(at, Buffer.from(await r.arrayBuffer()))
    if (await sumOf(at) !== node.sums[file]) throw new Error(`${file} isn't what node.json says`)
    const program = windows ? "node.exe" : "bin/node", wanted = [program, "LICENSE"].map((f) => `${name}/${f}`)
    // Windows' own tar opens zips too. Git's, which can come first there, doesn't.
    if (windows && process.platform !== "win32") execFileSync("unzip", ["-q", at, ...wanted, "-d", work])
    else execFileSync(process.platform === "win32" ? path.join(process.env.SystemRoot!, "System32", "tar.exe") : "tar", ["-xf", at, "-C", work, ...wanted])
    fs.copyFileSync(path.join(work, name, program), path.join(to, path.basename(program)))
    fs.copyFileSync(path.join(work, name, "LICENSE"), path.join(to, "LICENSE.node"))
  } finally { fs.rmSync(work, { recursive: true, force: true }) }
}

export async function bundle(system: string, version: string, into: string): Promise<string> {
  const its = systems[system]
  if (!its) throw new Error(`Fenir has no release for ${system}. There are: ${Object.keys(systems).join(", ")}`)
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error("A version is three numbers, such as 0.1.0")
  if (!fs.existsSync(path.join(root, "packages/web/dist/index.html"))) throw new Error("Build the web app first: pnpm --filter @fenir/web build")
  const to = path.resolve(into, `fenir-${version}-${system}`)
  fs.rmSync(to, { recursive: true, force: true })
  fs.mkdirSync(to, { recursive: true })
  for (const f of ["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "LICENSE", "scripts/setup"]) fs.cpSync(path.join(root, f), path.join(to, f), { recursive: true })
  // The lockfile speaks of every package, so each has its package.json there. The web app is only what was built.
  for (const p of fs.readdirSync(path.join(root, "packages"))) for (const f of ["package.json", p === "web" ? "dist" : "src"]) fs.cpSync(path.join(root, "packages", p, f), path.join(to, "packages", p, f), { recursive: true })

  // All in one folder, without pnpm's links.
  execFileSync("pnpm", ["install", "--prod", "--frozen-lockfile", "--ignore-scripts", "--config.node-linker=hoisted", `--os=${its.os}`, `--cpu=${its.cpu}`, "--filter", "!@fenir/web"], { cwd: to, stdio: ["ignore", "ignore", "inherit"], shell: process.platform === "win32" })
  // pnpm goes on without one it couldn't download, and then no phone would find this Fenir from outside.
  const iroh = Object.keys(JSON.parse(fs.readFileSync(path.join(root, "packages/server/package.json"), "utf8")).optionalDependencies).filter((n) => n.startsWith(`@number0/iroh-${its.os}-${its.cpu}`))
  if (!iroh.length || !iroh.every((n) => fs.existsSync(path.join(to, "node_modules", n)))) throw new Error(`Iroh for ${system} is missing`)
  for (const f of ["node_modules/.bin", "node_modules/@fenir", ...fs.readdirSync(path.join(to, "packages")).map((p) => `packages/${p}/node_modules`)]) fs.rmSync(path.join(to, f), { recursive: true, force: true })
  // Only for people who write programs with them.
  for (const f of fs.readdirSync(path.join(to, "node_modules"), { recursive: true, withFileTypes: true })) {
    const at = path.join(f.parentPath, f.name)
    if (f.isSymbolicLink()) throw new Error(`${at} is a link, which a release can't hold`)
    if (f.isFile() && /\.(map|d\.[cm]?ts)$/.test(f.name)) fs.rmSync(at)
  }
  await putNode(system, to)
  const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim()
  fs.writeFileSync(path.join(to, "release.json"), JSON.stringify({ version, commit, system, node: node.version }) + "\n")
  return to
}

if (import.meta.main) {
  const [system, version, into] = process.argv.slice(2)
  if (!system || !version || !into) throw new Error("Usage: bundle.ts <system> <version> <folder to put it in>")
  console.log(await bundle(system, version, into))
}
