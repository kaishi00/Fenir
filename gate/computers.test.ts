// What a member or a guest opens around a computer of their own stays there: it
// opens neither Fenir's computer nor another computer or person's bot.
import assert from "node:assert/strict"
import { once } from "node:events"
import http from "node:http"
import type { AddressInfo } from "node:net"
import os from "node:os"
import { test } from "node:test"
import { hasPublicName } from "../packages/home/src/index.ts"
import { windows } from "../packages/runner/test/helpers.ts"
import { connected, home, other } from "../packages/server/test/coding.ts"

const lan = Object.values(os.networkInterfaces()).flat().find((i) => i && !i.internal && i.family === "IPv4")?.address

for (const role of ["member", "guest"] as const) test(`a ${role}'s yes to a device counts from that computer alone, and never opens Fenir's`, { tags: ["household.isolation", "computers.near"], timeout: 120_000 }, async (t) => {
  const h = await home(t, { role }), c = await other(t, h), d = await other(t, h, "Laptop"), curl = windows ? "curl.exe" : "curl"
  await connected(h, c.runner)
  await connected(h, d.runner)
  // Both run on Fenir's own computer here, so everything that answers on it has to stay closed.
  let reached = 0
  const s = http.createServer((_, res) => { reached++; res.end("reached") }).listen(0, "0.0.0.0")
  await once(s, "listening")
  t.after(() => { s.closeAllConnections(); s.close() })
  const at = (s.address() as AddressInfo).port, fenir = new URL(h.a.base).port, questions = async () => h.cards("approval", h.chat)
  const ask = async (command: string, sites: string[], machine?: string) => { h.a.ai.next.push({ name: "run", input: { command, sites, ...(machine ? { machine } : {}) } }); await h.a.send(h.ana, h.chat, "Go on") }
  const said = async () => (await h.a.answered(h.ana, h.chat)).text

  // From Fenir's own computer nobody is even asked.
  await ask("echo x", ["nas"])
  assert.match(await said(), /Only Fenir's owner can let a command reach nas from Fenir's computer/)
  for (const wide of ["*", "*.local"]) { await ask("echo x", [wide], "Studio"); assert.doesNotMatch(await said(), /^exit 0/) }
  assert.equal((await questions()).length, 0)

  await ask("echo first", ["nas"], "Studio")
  const q = await h.open(h.chat)
  assert.deepEqual([q.of, q.value, /on Studio that reaches nas/.test(q.title)], ["site", "nas", true], q.title)
  await h.say(q, "always")
  assert.match(await said(), /first/)
  await ask("echo second", ["nas"], "Studio")
  assert.match(await said(), /second/)
  assert.equal((await questions()).length, 1, "it was allowed for good")
  await ask("echo third", ["nas"], "Laptop")
  await h.say(await h.open(h.chat), "declined")
  assert.doesNotMatch(await said(), /^exit 0/)
  assert.equal((await questions()).length, 2, "from the other computer it was asked again")

  // With a yes to each, Fenir and what else its computer has stay closed.
  for (const host of [...(lan ? [lan, ...(hasPublicName(os.hostname()) ? [] : [os.hostname()])] : []), "0.0.0.0", "localhost", "127.0.0.1"]) {
    await ask([at, fenir].map((port) => `${curl} -sS -m 5 http://${host}:${port}/v1/bots`).join("; "), [host], "Studio")
    const q = await h.open(h.chat)
    assert.equal(q.value, host.toLowerCase())
    await h.say(q, "once")
    const text = await said()
    assert.doesNotMatch(text, /reached|"error"/, host)
  }
  assert.equal(reached, 0)

  // Without the computer, nothing that was allowed from it is left.
  const bot = (await h.a.bots(h.ana))[0]!.id, left = async () => (await h.a.ok(h.ana, "GET", `/v1/bots/${bot}/allowed`)).allowed.length
  assert.equal(await left(), 1)
  await h.a.ok(h.ana, "DELETE", `/v1/runners/${c.runner}`)
  assert.equal(await left(), 0)
  // And another person can't name it.
  const eve = h.a.person("Eve", "member"), chat = await h.a.chat(eve)
  h.a.db(eve).prepare("UPDATE bots SET commands = 'contained'").run()
  h.a.ai.next.push({ name: "run", input: { command: "echo x", sites: ["nas"], machine: "Laptop" } })
  await h.a.send(eve, chat, "Go on")
  assert.match((await h.a.answered(eve, chat)).text, /There is no machine of this name/)
})
