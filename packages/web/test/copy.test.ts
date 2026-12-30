import assert from "node:assert/strict"
import { test } from "node:test"
import { wordFor } from "../src/copy.ts"

test("a name in a command is only ever a name", () => {
  assert.equal(wordFor("Zoë"), "Zoë")
  assert.equal(wordFor("Mary Jane O'Neil"), `"Mary Jane O'Neil"`)
  for (const name of ["Ben; ls", "$(ls)", "`ls`", 'a"b', "a&b", "%PATH%", "--dir", "a\\b", "a|b", "!x"]) assert.equal(wordFor(name), undefined, name)
})
