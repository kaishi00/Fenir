import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { until } from "../../packages/runner/test/helpers.ts"
import { signedIn } from "../../packages/server/test/session.ts"
import { others, type Cases, type Household } from "../household.ts"

/** The addresses that everyone asks for in the marker search. */
export const reads = (_: Household): string[] => ["/v1/notices/key"]

const device = (id: string, name: string) => ({ id, transport: "test", address: `to:${name}`, preview: true })
const needsSession = async (h: Household, method: string, at: string, body?: unknown) => {
  for (const none of [undefined, h.people.ana.secret, "made-up"]) assert.equal((await h.call(none, method, at, body)).status, 401, `${method} ${at}`)
}

export const cases: Cases = {
  // It is the server's own, and the same for everyone.
  "notice-key": async (h) => {
    await needsSession(h, "GET", "/v1/notices/key")
    const keys = await Promise.all(Object.values(h.people).map((p) => h.ok(p.key, "GET", "/v1/notices/key")))
    assert.equal(new Set(keys.map((k) => JSON.stringify(k))).size, 1)
    assert.deepEqual(Object.keys(keys[0]), ["key"])
  },
  // Everyone's device has the same ID, which each app makes for itself, and each is told only of its own person's answers.
  "notice-device": async (h) => {
    const id = randomUUID(), before = h.told.length
    await needsSession(h, "PUT", "/v1/notices/device", device(id, "nobody"))
    for (const p of Object.values(h.people)) await h.ok(p.key, "PUT", "/v1/notices/device", device(id, p.name))
    // Ana signed in once more, with a device there, and that session ended.
    const { ana } = h.people, ended = signedIn(h.server, ana.id, "Lent phone")
    await h.ok(ended.secret, "PUT", "/v1/notices/device", device(randomUUID(), "ended"))
    await h.ok(ana.key, "DELETE", `/v1/devices/${ended.id}`)
    // Until then it was hers, so an earlier answer of hers that was due just now may have reached it. Nothing does from here on.
    const over = h.told.length
    for (const p of Object.values(h.people)) await h.ok(p.key, "POST", `/v1/chats/${p.botChat}/messages`, { id: randomUUID(), text: `say ${h.mark(p.name, "message that is told")}` })
    await until("everyone to be told", () => Object.keys(h.people).every((name) => h.told.slice(before).some((x) => x.person === name)))
    for (const x of h.told) for (const m of h.markers) if (m.owner !== (x.person === "ended" ? "ana" : x.person)) assert.ok(!x.text.includes(m.text), `${x.person} was told ${m.owner}'s ${m.where}`)
    for (const p of Object.values(h.people)) assert.ok(h.told.some((x) => x.person === p.name && h.markers.some((m) => m.owner === p.name && x.text.includes(m.text))))
    assert.ok(!h.told.slice(over).some((x) => x.person === "ended"), "the device of an ended session was told")
    // The same browser, with someone else signed in.
    await h.ok(h.people.ben.key, "PUT", "/v1/notices/device", device(randomUUID(), "ana"))
    assert.equal((await h.call(h.people.ana.key, "POST", `/v1/notices/device/${id}/test`)).status, 404)
    for (const p of Object.values(h.people)) h.server.db.prepare("DELETE FROM targets WHERE person = ?").run(p.id)
  },
  "notice-device-remove": async (h) => {
    const id = randomUUID()
    await needsSession(h, "DELETE", `/v1/notices/device/${id}`)
    await others(h, async (me, them) => {
      await h.ok(them.key, "PUT", "/v1/notices/device", device(id, them.name))
      await h.same(me.key, "DELETE", `/v1/notices/device/${id}`, `/v1/notices/device/${h.madeUp}`)
      await h.ok(them.key, "DELETE", `/v1/notices/device/${id}`)
    })
  },
  "notice-device-test": async (h) => {
    const id = randomUUID()
    await needsSession(h, "POST", `/v1/notices/device/${id}/test`)
    await others(h, async (me, them) => {
      await h.ok(them.key, "PUT", "/v1/notices/device", device(id, them.name))
      // An answer of their own can be due just now, so only tests count.
      const tests = () => h.told.filter((x) => JSON.parse(x.text).why === "test").length, before = tests()
      await h.same(me.key, "POST", `/v1/notices/device/${id}/test`, `/v1/notices/device/${h.madeUp}/test`)
      assert.equal(tests(), before)
      await h.ok(them.key, "DELETE", `/v1/notices/device/${id}`)
    })
  },
}
