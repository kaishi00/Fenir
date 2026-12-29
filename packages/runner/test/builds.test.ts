// Real work, contained. What a system can't do yet is written down by the
// "records" tests, which don't fail.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { computer } from "./contained.ts"
import { fixture, folder, windows } from "./helpers.ts"

const root = path.join(import.meta.dirname, "..", "..", "..")

// Tests that contain or hold commands themselves can't run inside containment.
const inside = ["packages/protocol/test/*.test.ts", "packages/runner/test/records.test.ts", "packages/server/test/pairing.test.ts", "packages/server/test/commands.test.ts", "gate/imports.test.ts"]

test("Fenir installs, checks and tests itself, with the package registry as its only site", async (t) => {
  const dir = path.join(folder(t), "Zoë's projects")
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

const records: Record<string, { command: string; hosts?: string[] }> = windows ? {
  // TEMPORARY
  where: { command: "Get-Location | Out-String; [Environment]::CurrentDirectory; whoami; $w = $env:HOME -replace 'home$','work'; try { Set-Location -LiteralPath $w -ErrorAction Stop; 'direct works' } catch { $_.Exception.Message; $_.ScriptStackTrace }; $p = $w; while ($p) { try { $null = [IO.File]::GetAttributes($p); \"attributes ok $p\" } catch { \"attributes no $p\" }; try { $null = [IO.Directory]::GetFileSystemEntries($p); \"list ok $p\" } catch { \"list no $p\" }; $p = Split-Path $p }; node -p 'process.cwd()'" },
  "git clone": { command: "git clone --depth 1 https://github.com/octocat/Hello-World.git", hosts: ["github.com"] },
  "curl.exe": { command: "curl.exe -sS -o NUL -w '%{http_code}' https://registry.npmjs.org/-/ping", hosts: ["registry.npmjs.org"] },
  "cargo build": { command: "cargo init --name try . ; cargo add itoa ; cargo build", hosts: ["index.crates.io", "static.crates.io", "crates.io"] },
  "dotnet restore": { command: "dotnet new console ; dotnet add package Newtonsoft.Json ; dotnet restore", hosts: ["api.nuget.org"] },
} : {
  "git clone": { command: "git clone --depth 1 https://github.com/octocat/Hello-World.git", hosts: ["github.com"] },
  curl: { command: "curl -fsS https://registry.npmjs.org/-/ping", hosts: ["registry.npmjs.org"] },
  ...(process.platform === "darwin" ? {
    "pnpm 12": { command: "echo '{\"dependencies\":{\"typescript\":\"7.1.2\"}}' > package.json && pnpm install", hosts: ["registry.npmjs.org"] },
    xcodebuild: { command: "xcodebuild test -scheme Try -destination 'platform=iOS Simulator,name=iPhone 17' -derivedDataPath build", hosts: [] },
    "swift build": { command: "swift build --disable-sandbox", hosts: [] },
  } : {}),
}
for (const [name, { command, hosts = [] }] of Object.entries(records))
  test(`records: ${name}`, async (t) => {
    const c = computer(t)
    if (/xcode|swift/.test(name)) fs.cpSync(fixture("ios"), c.work("j1"), { recursive: true })
    const { outcome, printed } = await c.end(c.start(command, { hosts, timeoutMs: 180_000 }), 240_000)
    t.diagnostic(`${name}: ${JSON.stringify(outcome)}\n${printed.slice(-1500)}`)
  })
