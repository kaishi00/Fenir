import assert from "node:assert/strict"
import fs from "node:fs"
import { test } from "node:test"
import { openSites } from "../src/sites.ts"
import { folder } from "./rig.ts"

test("a sign-in counts for the whole site, and a yes for one host alone", { tags: ["browser.ask"] }, (t) => {
  const own = `${folder(t)}/nova`, s = openSites(own)
  for (const at of ["https://login.shop.com/in", "https://www.bank.co.uk/", "http://10.0.0.7:8080/", "http://localhost/", "about:blank", "data:text/html,x"]) s.add(at)
  const asks = (at: string, may?: string[]) => openSites(own).asks(at, may) // as after a restart
  assert.deepEqual(["https://shop.com/", "https://pay.shop.com:8443/", "https://bank.co.uk/", "https://other.co.uk/", "http://10.0.0.7/", "http://11.0.0.7/", "http://localhost:3000/", "https://notshop.com/", "about:blank"].map((x) => asks(x)),
    ["shop.com", "pay.shop.com:8443", "bank.co.uk", undefined, "10.0.0.7", undefined, "localhost:3000", undefined, undefined])
  assert.equal(asks("https://shop.com/", ["shop.com"]), undefined)
  assert.equal(asks("https://pay.shop.com/", ["shop.com"]), "pay.shop.com")
  assert.equal(fs.statSync(`${own}/sites.json`).mode & 0o777, process.platform === "win32" ? 0o666 : 0o600)
})
