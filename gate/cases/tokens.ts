import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { until } from "../../packages/runner/test/helpers.ts"
import { others, type Cases, type Household } from "../household.ts"

const own = (h: Household) => Object.values(h.people)
/** The addresses that everyone asks for in the marker search. */
export const reads = (h: Household): string[] => ["/v1/tokens?since=0", ...own(h).flatMap((p) => [p.botChat, p.chat]).map((c) => `/v1/chats/${c}/requests`)]

export const cases: Cases = {
  "chat-requests": async (h) => {
    await others(h, async (me, them) => {
      for (const chat of [them.botChat, them.chat]) await h.same(me.key, "GET", `/v1/chats/${chat}/requests`, `/v1/chats/${h.madeUp}/requests`)
      // Another's request as the place to go on from reads like one that doesn't exist.
      const [first] = (await h.ok(them.key, "GET", `/v1/chats/${them.chat}/requests`)).requests, at = `/v1/chats/${me.chat}/requests?before=`
      await h.same(me.key, "GET", `${at}${first.id}`, `${at}${h.madeUp}`)
    })
    for (const none of [undefined, h.people.ana.secret]) assert.equal((await h.call(none, "GET", `/v1/chats/${h.people.ana.chat}/requests`)).status, 401)
  },
  "tokens": async (h) => {
    const at = "/v1/tokens?since=0", all = async () => await Promise.all(own(h).map((p) => h.ok(p.key, "GET", at)))
    for (const none of [undefined, h.people.ana.secret]) assert.equal((await h.call(none, "GET", at)).status, 401)
    // Each one's own requests, and what one of them adds changes nobody else's.
    const before = await all(), { gia } = h.people
    await h.ok(gia.key, "PATCH", `/v1/bots/${gia.bot}`, { model: { account: "stand-in", model: "stand-in" } })
    const asked = async () => (await h.ok(gia.key, "GET", `/v1/chats/${gia.chat}/requests`)).requests, { length } = await asked()
    await h.ok(gia.key, "POST", `/v1/chats/${gia.chat}/messages`, { id: randomUUID(), text: "say More of mine" })
    await until("the answer", async () => { const all = await asked(); return all.length > length && all[0].ended !== null })
    const after = await all(), [ana, ben, hers] = own(h).map((_, i) => [before[i], after[i]])
    assert.deepEqual([ana![1], ben![1]], [ana![0], ben![0]])
    assert.notDeepEqual(hers![1], hers![0])
  },
}
