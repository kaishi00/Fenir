// Real work, contained. What a system can't do yet is written down by the
// "records" tests, which don't fail.
import assert from "node:assert/strict"
import { execFileSync, spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { computer } from "./contained.ts"
import { fixture, homeFolder, windows } from "./helpers.ts"

const root = path.join(import.meta.dirname, "..", "..", "..")

// Tests that contain or hold commands themselves can't run inside containment.
const inside = ["packages/protocol/test/*.test.ts", "packages/runner/test/records.test.ts", "packages/server/test/pairing.test.ts", "packages/server/test/commands.test.ts", "gate/imports.test.ts"]

test("Fenir installs, checks and tests itself, with the package registry as its only site", async (t) => {
  const dir = path.join(homeFolder(t), "Zoë's projects")
  fs.mkdirSync(dir)
  const c = computer(t, dir)
  const work = c.work("j1")
  const files = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean)
  for (const f of files) if (fs.existsSync(path.join(root, f))) {
    fs.mkdirSync(path.dirname(path.join(work, f)), { recursive: true })
    fs.copyFileSync(path.join(root, f), path.join(work, f))
  }
  // pnpm 12 keeps a lock in the /tmp all accounts and commands share, which stays closed on a Mac.
  const pnpm = process.platform === "darwin" ? "npx --yes pnpm@11.29.1" : "pnpm"
  const steps = [...(pnpm === "pnpm" ? [] : ["export pnpm_config_pm_on_fail=ignore"]), `${pnpm} install --frozen-lockfile`, `${pnpm} typecheck`, `node --test ${inside.map((g) => `"${g}"`).join(" ")}`]
  const command = windows ? steps.map((s) => `${s}\nif ($LASTEXITCODE) { exit $LASTEXITCODE }`).join("\n") : steps.join(" && ")
  const { outcome, printed } = await c.end(c.start(command, { hosts: ["registry.npmjs.org"] }), 400_000)
  assert.deepEqual(outcome, { kind: "ended", exitCode: 0 }, printed.slice(-6000))
})

// `--disable-sandbox`: Swift can't start a sandbox of its own inside this one.
test("a Swift package builds", { skip: process.platform !== "darwin" || spawnSync("xcode-select", ["-p"]).status !== 0 }, async (t) => {
  const c = computer(t)
  fs.cpSync(fixture("ios"), c.work("j1"), { recursive: true })
  const { outcome, printed } = await c.end(c.start("swift build --disable-sandbox"), 400_000)
  assert.deepEqual(outcome, { kind: "ended", exitCode: 0 }, printed.slice(-6000))
})

const records: Record<string, { command: string; hosts?: string[]; web?: true }> = windows ? {
  "git clone": { command: "git clone --depth 1 https://github.com/octocat/Hello-World.git", hosts: ["github.com"] },
  "curl.exe": { command: "curl.exe -sS -o NUL -w '%{http_code}' https://registry.npmjs.org/-/ping", hosts: ["registry.npmjs.org"] },
  "cargo build": { command: "cargo init --name try . ; cargo add itoa ; cargo build", hosts: ["index.crates.io", "static.crates.io", "crates.io"] },
  "dotnet restore": { command: "dotnet new console ; dotnet add package Newtonsoft.Json ; dotnet restore", hosts: ["api.nuget.org"] },
} : {
  "git clone": { command: "git clone --depth 1 https://github.com/octocat/Hello-World.git", hosts: ["github.com"] },
  curl: { command: "curl -fsS https://registry.npmjs.org/-/ping", hosts: ["registry.npmjs.org"] },
  "curl with the web": { command: "curl -fsS https://registry.npmjs.org/-/ping", web: true },
  ...(process.platform === "darwin" ? {
    "pnpm 12": { command: "echo '{\"dependencies\":{\"typescript\":\"7.1.2\"}}' > package.json && pnpm install", hosts: ["registry.npmjs.org"] },
    // Apple's build tool goes by neither TMPDIR nor the name that Apple's libraries use, only by the folder all programs share.
    xcodebuild: { command: "xcodebuild build-for-testing -scheme Try -destination 'generic/platform=iOS Simulator' -derivedDataPath build", hosts: [] },
  } : {}),
}
for (const [name, { command, hosts = [], web }] of Object.entries(records))
  test(`records: ${name}`, async (t) => {
    const tool = command.split(" ")[0]!
    const { status, error } = spawnSync(windows ? "where" : "which", [tool])
    if (error) throw error
    if (status !== 0) return t.diagnostic(`${name}: {"kind":"missing"}`)
    const c = computer(t)
    if (name === "xcodebuild") fs.cpSync(fixture("ios"), c.work("j1"), { recursive: true })
    const { outcome, printed } = await c.end(c.start(command, { hosts, ...(web ? { web } : {}), timeoutMs: 180_000 }), 240_000)
    t.diagnostic(`${name}: ${JSON.stringify(outcome)}\n${printed.length > 6000 ? `${printed.slice(0, 4500)}\n…\n${printed.slice(-1500)}` : printed}`)
  })
