import assert from "node:assert/strict"
import { createHmac, randomUUID } from "node:crypto"
import { openChats } from "../../packages/server/src/chats.ts"
import { addWait } from "../../packages/server/src/events/waits.ts"
import { transaction } from "../../packages/server/src/storage.ts"
import type { EventSource } from "@fenir/protocol"
import { others, type Cases, type Household } from "../household.ts"

const own = (h: Household) => Object.values(h.people)
/** The addresses that everyone asks for in the marker search. */
export const reads = (): string[] => ["/v1/events"]

/** Each person has somewhere that events come from, and a chat that waits for the same pull request as everyone else's. */
async function set(h: Household): Promise<Map<string, { source: EventSource; wait: string }>> {
  const all = new Map<string, { source: EventSource; wait: string }>()
  for (const p of own(h)) {
    const { source } = await h.ok(p.key, "POST", "/v1/events/sources", { id: randomUUID(), name: h.mark(p.name, "where events come from"), kind: "github" }), wait = randomUUID()
    const db = openChats(h.server).open(h.server.access(p.id, p.space))
    transaction(db, () => addWait(db, wait, p.chat, null, { source: source.id, kind: "review", about: "kai/shop#12", words: [], what: h.mark(p.name, "what is waited for"), until: Date.now() + 1e9 }, Date.now()))
    all.set(p.name, { source, wait })
  }
  return all
}
const seen = async (h: Household) => JSON.stringify(await Promise.all(own(h).map((p) => h.ok(p.key, "GET", "/v1/events"))))
/** Or the next case would find them, and their bots would answer. */
async function ended(h: Household, all: Map<string, { source: EventSource }>): Promise<void> {
  for (const p of own(h)) {
    openChats(h.server).open(h.server.access(p.id, p.space)).prepare("DELETE FROM event_waits").run()
    await h.ok(p.key, "DELETE", `/v1/events/sources/${all.get(p.name)!.source.id}`)
  }
}

export const cases: Cases = {
  "events": async (h) => {
    const all = await set(h)
    for (const p of own(h)) { const e = await h.ok(p.key, "GET", "/v1/events"), mine = all.get(p.name)!; assert.deepEqual([e.sources.map((s: EventSource) => s.id), e.waits.map((w: any) => w.id)], [[mine.source.id], [mine.wait]]) }
    for (const none of [undefined, h.people.ana.secret]) assert.equal((await h.call(none, "GET", "/v1/events")).status, 401)
    await ended(h, all)
  },
  "event-source-add": async (h) => {
    const all = await set(h)
    // The same ID as another person's makes one of their own, and gives nothing of the other.
    await others(h, async (me, them) => {
      const theirs = all.get(them.name)!.source, { source } = await h.ok(me.key, "POST", "/v1/events/sources", { id: theirs.id, name: "Mine", kind: "other" })
      assert.ok(source.name === "Mine" && source.address !== theirs.address && source.secret !== theirs.secret)
      await h.ok(me.key, "DELETE", `/v1/events/sources/${theirs.id}`)
    })
    for (const none of [undefined, h.people.ana.secret]) assert.equal((await h.call(none, "POST", "/v1/events/sources", { id: randomUUID(), name: "None", kind: "other" })).status, 401)
    for (const p of own(h)) assert.deepEqual((await h.ok(p.key, "GET", "/v1/events")).sources, [all.get(p.name)!.source])
    await ended(h, all)
  },
  "event-source-remove": async (h) => {
    const all = await set(h), before = await seen(h)
    await others(h, (me, them) => h.same(me.key, "DELETE", `/v1/events/sources/${all.get(them.name)!.source.id}`, `/v1/events/sources/${h.madeUp}`))
    for (const none of [undefined, h.people.ana.secret]) assert.equal((await h.call(none, "DELETE", `/v1/events/sources/${all.get(h.people.ana.name)!.source.id}`)).status, 401)
    assert.equal(await seen(h), before)
    await ended(h, all)
  },
  "event-source-change": async (h) => {
    const all = await set(h), before = await seen(h)
    await others(h, (me, them) => h.same(me.key, "PATCH", `/v1/events/sources/${all.get(them.name)!.source.id}`, `/v1/events/sources/${h.madeUp}`, { asks: true }))
    for (const none of [undefined, h.people.ana.secret]) assert.equal((await h.call(none, "PATCH", `/v1/events/sources/${all.get(h.people.ana.name)!.source.id}`, { asks: true })).status, 401)
    assert.equal(await seen(h), before)
    await ended(h, all)
  },
  "event-wait-end": async (h) => {
    const all = await set(h), before = await seen(h)
    await others(h, (me, them) => h.same(me.key, "DELETE", `/v1/events/waits/${all.get(them.name)!.wait}`, `/v1/events/waits/${h.madeUp}`))
    for (const none of [undefined, h.people.ana.secret]) assert.equal((await h.call(none, "DELETE", `/v1/events/waits/${all.get(h.people.ana.name)!.wait}`)).status, 401)
    assert.equal(await seen(h), before)
    await ended(h, all)
  },
  // Everyone waits for the same pull request here, and only the one whose address it was sent to hears of it.
  "event-in": async (h) => {
    const all = await set(h), body = (n: number) => Buffer.from(JSON.stringify({ action: "submitted", repository: { full_name: "kai/shop" }, sender: { login: "mia" }, pull_request: { number: n }, review: { state: "approved", body: "Good" } }))
    const send = async (address: string, secret: string, n = 12) => {
      const b = body(n), res = await fetch(`${h.base}/v1/events/in/${address}`, { method: "POST", body: new Uint8Array(b), headers: { connection: "close", "x-github-event": "pull_request_review", "x-github-delivery": randomUUID(), "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(b).digest("hex")}` } })
      return { status: res.status, body: await res.json() }
    }
    const before = await seen(h)
    await others(h, async (me, them) => { assert.equal((await send(all.get(them.name)!.source.address, all.get(me.name)!.source.secret)).status, 403) })
    assert.equal((await send(h.madeUp, all.get(h.people.ana.name)!.source.secret)).status, 404)
    assert.equal(await seen(h), before)
    // It gets to know nothing, not even whether anybody waited.
    for (const p of own(h)) {
      const { source, wait } = all.get(p.name)!, rest = await Promise.all(own(h).filter((x) => x !== p).map((x) => h.ok(x.key, "GET", "/v1/events")))
      assert.deepEqual([await send(source.address, source.secret, 13), (await h.ok(p.key, "GET", "/v1/events")).waits.map((w: any) => w.id)], [{ status: 200, body: {} }, [wait]])
      assert.deepEqual(await Promise.all(own(h).filter((x) => x !== p).map((x) => h.ok(x.key, "GET", "/v1/events"))), rest)
    }
    await ended(h, all)
  },
}
