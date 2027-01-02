import assert from "node:assert/strict"
import { others, type Cases, type Household } from "../household.ts"

/** Pictures come from a runner, which none has here. gate/browser.test.ts crosses between two real browsers. */
export const reads = (h: Household): string[] => Object.values(h.people).map((p) => `/v1/bots/${p.bot}/allowed`)

async function closed(h: Household, method: string, at: string, body?: unknown): Promise<void> {
  for (const none of [undefined, h.people.ana.secret]) assert.equal((await h.call(none, method, at, body)).status, 401)
}
/** Another's chat reads as one that doesn't exist, and their computer hears nothing of it. */
const theirs = (method: string, end: string, ...bodies: unknown[]) => async (h: Household): Promise<void> => {
  await others(h, async (me, them) => {
    // Their browsers run on Fenir's own computer, where the owner has a runner and everyone else shares another.
    const heard = await h.listen({ secret: them === h.people.ana ? h.localSecret : h.sharedSecret })
    try {
      for (const body of bodies) for (const chat of [them.chat, them.botChat]) await h.same(me.key, method, `/v1/chats/${chat}/browser${end}`, `/v1/chats/${h.madeUp}/browser${end}`, body)
      assert.deepEqual(heard.heard(), [])
      // It would have been heard here.
      const own = h.call(them.key, "PUT", `/v1/chats/${them.chat}/browser/turn`, { turn: "person" })
      assert.equal((await heard.asked())[0].space, them.space)
      heard.cut()
      assert.equal((await own).status, 502)
    } finally { heard.cut() }
  })
  for (const body of bodies) await closed(h, method, `/v1/chats/${h.people.ana.chat}/browser${end}`, body)
}

export const cases: Cases = {
  "browser-watch": theirs("GET", "", undefined),
  "browser-seen": theirs("POST", "/seen", { view: "made-up", n: 1 }),
  "browser-size": theirs("PUT", "/size", { width: 900, height: 700, sharp: 2 }),
  "browser-turn": theirs("PUT", "/turn", { turn: "person" }, { turn: "bot" }),
  "browser-without": theirs("POST", "/without", {}),
  "browser-input": theirs("POST", "/input", { inputs: [{ do: "text", text: "x" }] }, { inputs: [] }),
  // packages/server/test/app-browser.test.ts has who is asked over it, and who can answer.
  "app-asks": (h) => closed(h, "GET", "/v1/app/asks"),
  "app-answers": async (h) => {
    const answer = { asks: h.madeUp, n: 1, result: null }
    await closed(h, "POST", "/v1/app/answers", answer)
    for (const p of Object.values(h.people)) assert.equal((await h.call(p.key, "POST", "/v1/app/answers", answer)).status, 404)
  },
  "browser-here": async (h) => {
    await others(h, (me, them) => h.same(me.key, "PUT", `/v1/bots/${them.bot}/browser/here`, `/v1/bots/${h.madeUp}/browser/here`))
    await closed(h, "PUT", `/v1/bots/${h.people.ana.bot}/browser/here`)
  },
  "approval": async (h) => {
    const state = async () => JSON.stringify(await Promise.all(Object.values(h.people).map((p) => h.ok(p.key, "GET", `/v1/chats/${p.botChat}/messages`)))), before = await state()
    for (const answer of ["chat", "always", "declined"]) {
      await others(h, (me, them) => h.same(me.key, "POST", `/v1/approvals/${them.approval}`, `/v1/approvals/${h.madeUp}`, { answer }))
      await closed(h, "POST", `/v1/approvals/${h.people.ana.approval}`, { answer })
    }
    assert.equal(await state(), before)
    for (const p of Object.values(h.people)) assert.equal((await h.ok(p.key, "POST", `/v1/approvals/${p.approval}`, { answer: "declined" })).approval.value, `${p.name}.test`)
  },
  "bot-allowed": async (h) => {
    await others(h, (me, them) => h.same(me.key, "GET", `/v1/bots/${them.bot}/allowed`, `/v1/bots/${h.madeUp}/allowed`))
    for (const p of Object.values(h.people)) assert.deepEqual((await h.ok(p.key, "GET", `/v1/bots/${p.bot}/allowed`)).allowed.map((x: any) => x.value), ["ls"])
    await closed(h, "GET", `/v1/bots/${h.people.ana.bot}/allowed`)
    // Only the bots of the owner can have more than a box for their commands.
    for (const p of [h.people.ben, h.people.gia]) {
      for (const commands of ["ask", "trusted"]) assert.equal((await h.call(p.key, "PATCH", `/v1/bots/${p.bot}`, { commands })).status, 409)
      assert.deepEqual((await h.ok(p.key, "GET", `/v1/bots/${p.bot}/allowed`)).commands, ["off", "contained"])
    }
  },
  "bot-allowed-remove": async (h) => {
    const body = { of: "command", value: "ls" }
    await others(h, (me, them) => h.same(me.key, "DELETE", `/v1/bots/${them.bot}/allowed`, `/v1/bots/${h.madeUp}/allowed`, body))
    await closed(h, "DELETE", `/v1/bots/${h.people.ana.bot}/allowed`, body)
    for (const p of Object.values(h.people)) assert.equal((await h.ok(p.key, "GET", `/v1/bots/${p.bot}/allowed`)).allowed.length, 1)
  },
}
