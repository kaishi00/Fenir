import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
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
