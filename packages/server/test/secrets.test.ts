import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { promisify } from "node:util"
import { folder, windows } from "../../runner/test/helpers.ts"
import { openSecrets } from "../src/secrets.ts"

test("a sealed value opens again, after a restart too, and is different every time", (t) => {
  const dir = folder(t), secrets = openSecrets(dir)
  const sealed = secrets.seal("a token — ü", "ana")
  assert.equal(openSecrets(dir).unseal(sealed, "ana"), "a token — ü")
  assert.equal(secrets.unseal(secrets.seal("", "ana"), "ana"), "")
  assert.notEqual(secrets.seal("a token — ü", "ana"), sealed)
  assert.ok(!Buffer.from(sealed, "base64").includes("token"))
  if (!windows) assert.equal(fs.statSync(path.join(dir, "secret.key")).mode & 0o777, 0o600)
})

test("it doesn't open for someone else, with another key, or changed", (t) => {
  const secrets = openSecrets(folder(t)), sealed = secrets.seal("token", "ana")
  assert.throws(() => secrets.unseal(sealed, "ben"), /can't be opened/)
  assert.throws(() => openSecrets(folder(t)).unseal(sealed, "ana"), /can't be opened/)
  const bytes = Buffer.from(sealed, "base64")
  for (const at of [0, 12, bytes.length - 1]) {
    const changed = Buffer.from(bytes)
    changed[at]! ^= 1
    assert.throws(() => secrets.unseal(changed.toString("base64"), "ana"), /can't be opened/)
  }
  for (const nothing of ["", "abcd"]) assert.throws(() => secrets.unseal(nothing, "ana"), /can't be opened/)
})

test("a damaged key is said, not replaced", (t) => {
  const dir = folder(t)
  fs.writeFileSync(path.join(dir, "secret.key"), "short")
  assert.throws(() => openSecrets(dir), /damaged/)
  assert.equal(fs.readFileSync(path.join(dir, "secret.key"), "utf8"), "short")
})

test("programs that start at once on a new server share one key", async (t) => {
  const dir = folder(t), at = Date.now() + 1500
  const code = `const { openSecrets } = await import(${JSON.stringify(new URL("../src/secrets.ts", import.meta.url).href)})
    while (Date.now() < ${at});
    process.stdout.write(openSecrets(${JSON.stringify(dir)}).seal("token", "ana"))`
  const all = await Promise.all(Array.from({ length: 6 }, () => promisify(execFile)(process.execPath, ["--input-type=module", "-e", code])))
  for (const { stdout } of all) assert.equal(openSecrets(dir).unseal(stdout, "ana"), "token")
  assert.deepEqual(fs.readdirSync(dir), ["secret.key"])
})
