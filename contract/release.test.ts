// What a release is made of and who is believed about it: scripts/release and scripts/setup.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { generateKeyPairSync } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import node from "../scripts/release/node.json" with { type: "json" }
import { believed, signed } from "../scripts/setup/release.ts"

const root = path.join(import.meta.dirname, "..")

test("only a list that one of Fenir's keys signed is believed, word for word", () => {
  const make = () => { const { publicKey, privateKey } = generateKeyPairSync("ed25519"); return { privateKey, open: publicKey.export({ format: "der", type: "spki" }).toString("base64") } }
  const ours = make(), spare = make(), stranger = make(), text = JSON.stringify({ version: "0.1.0", commit: "abc", files: [] })
  assert.equal(believed(text, signed(text, ours.privateKey), [ours.open, spare.open]).version, "0.1.0")
  assert.equal(believed(text, signed(text, spare.privateKey), [ours.open, spare.open]).version, "0.1.0")
  for (const [said, signature] of [[text, signed(text, stranger.privateKey)], [text.replace("0.1.0", "0.2.0"), signed(text, ours.privateKey)], [text, ""]] as const)
    assert.throws(() => believed(said, signature, [ours.open, spare.open]), /isn't signed by Fenir/)
  assert.throws(() => believed(text, signed(text, ours.privateKey), []), /isn't signed by Fenir/)
})

test("a release's own packages are found again on every system, also when it is done twice", (t) => {
  const at = fs.mkdtempSync(path.join(os.tmpdir(), "fenir-links-"))
  t.after(() => fs.rmSync(at, { recursive: true, force: true }))
  for (const p of ["one", "two"]) {
    fs.mkdirSync(path.join(at, "packages", p), { recursive: true })
    fs.writeFileSync(path.join(at, "packages", p, "package.json"), JSON.stringify({ name: `@fenir/${p}`, type: "module", exports: "./index.ts" }))
  }
  fs.writeFileSync(path.join(at, "packages/one/index.ts"), 'import { x } from "@fenir/two"\nconsole.log(x satisfies string)')
  fs.writeFileSync(path.join(at, "packages/two/index.ts"), 'export const x: string = "found"')
  for (let i = 0; i < 2; i++) execFileSync(process.execPath, [path.join(root, "scripts/setup/links.ts"), at])
  assert.equal(execFileSync(process.execPath, [path.join(at, "packages/one/index.ts")], { encoding: "utf8" }).trim(), "found")
})

test("a release brings the Node that Fenir asks for at least", () => {
  const least = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).engines.node.replace(">=", "").split(".").map(Number), has = node.version.split(".").map(Number)
  const first = has.findIndex((n, i) => n !== least[i])
  assert.ok(first < 0 || has[first]! > least[first], `${node.version} is older than ${least.join(".")}`)
})
