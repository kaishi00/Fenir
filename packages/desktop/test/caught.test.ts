import assert from "node:assert/strict"
import { once } from "node:events"
import http from "node:http"
import type { AddressInfo } from "node:net"
import { test } from "node:test"
import { catches, endOf } from "../src/caught.ts"

const opens = (port: number, o: { at?: string; host?: string; state?: string } = {}) => `${o.at ?? "https://auth.openai.com"}/api/accounts/authorize?${new URLSearchParams({ redirect_uri: `http://${o.host ?? "127.0.0.1"}:${port}/auth/callback`, state: o.state ?? "s1" })}`
/** A port that was free a moment ago. */
async function free(): Promise<number> { const s = http.createServer().listen(0, "127.0.0.1"); await once(s, "listening"); const { port } = s.address() as AddressInfo; s.close(); await once(s, "close"); return port }

test("the app catches where OpenAI's sign-in ends, and nothing else that asks there", { tags: ["chatgpt.by-itself"] }, async () => {
  const port = await free(), stop = new AbortController(), c = await catches(opens(port), stop.signal), at = `http://127.0.0.1:${port}/auth/callback`
  assert.equal(c.there, true)
  for (const wrong of [at, `${at}?code=x&state=other`, `http://127.0.0.1:${port}/?code=x&state=s1`]) assert.equal((await fetch(wrong)).status, 404)
  const answer = await fetch(`${at}?code=x&state=s1&client_id=c`)
  assert.equal(answer.status, 200)
  assert.doesNotMatch(await answer.text(), /code=x|s1/)
  assert.equal(await c.address, `${at}?code=x&state=s1&client_id=c`)
  await assert.rejects(fetch(at)) // it let go of the place
})

test("one that is given up, or whose place is taken, catches nothing", { tags: ["chatgpt.by-itself"] }, async (t) => {
  const port = await free(), stop = new AbortController(), first = await catches(opens(port), stop.signal)
  const second = await catches(opens(port, { state: "s2" }), new AbortController().signal)
  assert.deepEqual([second.there, await second.address], [false, undefined])
  stop.abort()
  assert.equal(await first.address, undefined)
  const again = new AbortController(), third = await catches(opens(port), again.signal)
  t.after(() => again.abort())
  assert.equal(third.there, true)
})

test("it waits only for OpenAI's page, and only at this computer's own address", { tags: ["chatgpt.by-itself"] }, () => {
  assert.ok(endOf(opens(1455)))
  for (const no of [opens(1455, { at: "https://auth.openai.com.example.com" }), opens(1455, { host: "0.0.0.0" }), opens(1455, { host: "192.168.1.5" }), opens(80), opens(1455, { state: "" }), "https://auth.openai.com/", "no address"]) assert.equal(endOf(no), undefined, no)
})
