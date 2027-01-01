import assert from "node:assert/strict"
import { test } from "node:test"
import { openWay } from "../src/way.ts"

test("the bots' browser in the app opens the internet, and neither the home nor Fenir, by whatever name it is reached", { tags: ["browser.app"] }, async () => {
  const way = openWay({ networks: () => ["203.0.113.0/24"], doors: () => ["fenir.example.com", "nas.example.net:8443"], at: () => "https://box.example.ts.net:8420" }), out = "93.184.216.34"
  for (const [ip, name, port] of [["192.168.1.5", "192.168.1.5", 80], ["127.0.0.1", "localhost", 8420], ["203.0.113.7", "203.0.113.7", 443], [out, "fenir.example.com", 443], [out, "FENIR.example.com.", 80], [out, "nas.example.net", 8443], [out, "box.example.ts.net", 8420]] as const) assert.equal(await way.has(ip, name, port), true, `${name}:${port}`)
  for (const [name, port] of [["example.com", 443], ["nas.example.net", 443], ["box.example.ts.net", 443]] as const) assert.equal(await way.has(out, name, port), false, `${name}:${port}`)
})

test("before someone said where Fenir is, the home is closed all the same", { tags: ["browser.app"] }, async () => {
  const way = openWay({ networks: () => [], doors: () => [], at: () => undefined })
  assert.deepEqual([await way.has("93.184.216.34", "example.com", 443), await way.has("10.0.0.1", "10.0.0.1", 443)], [false, true])
})
