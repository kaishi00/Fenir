import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { until } from "../../packages/runner/test/helpers.ts"
import { model } from "../../packages/server/test/app.ts"
import { others, type Cases, type Household } from "../household.ts"

const own = (h: Household) => Object.values(h.people), now = "a".repeat(40)
export const reads = (): string[] => ["/v1/repositories"]

/** Everyone's own, as each sees it. */
const seen = async (h: Household) => JSON.stringify(await Promise.all(own(h).map((p) => h.ok(p.key, "GET", "/v1/repositories"))))
async function closed(h: Household, method: string, at: string, body?: unknown): Promise<void> {
  for (const none of [undefined, h.people.ana.secret]) assert.equal((await h.call(none, method, at, body)).status, 401)
}
/** Another's repository reads as one that doesn't exist, and stays as it is. */
const theirs = (method: string, body?: unknown) => async (h: Household): Promise<void> => {
  const before = await seen(h)
  await others(h, (me, them) => h.same(me.key, method, `/v1/repositories/${them.repository}`, `/v1/repositories/${h.madeUp}`, body))
  await closed(h, method, `/v1/repositories/${h.people.ana.repository}`, body)
  assert.equal(await seen(h), before)
}
/** Another's task has no changes that anyone else hears of, and the computer that has them isn't asked. */
const changed = (method: string, end: string, ...bodies: unknown[]) => async (h: Household): Promise<void> => {
  const tasks = new Map<string, string>(), chats: [(typeof h.people)["ana"], string][] = []
  for (const p of own(h)) {
    const { chat } = await h.ok(p.key, "POST", "/v1/chats", { id: randomUUID(), bot: p.bot, model }), { chat: task } = await h.ok(p.key, "POST", "/v1/tasks", { id: randomUUID(), from: chat.id, goal: "say Hello", repository: p.repository })
    tasks.set(p.name, task.id)
    chats.push([p, chat.id])
    await until("its end", async () => (await h.ok(p.key, "GET", `/v1/chats/${task.id}`)).chat.task.state === "done")
  }
  await others(h, async (me, them) => {
    const heard = await h.listen({ secret: them === h.people.ana ? h.localSecret : h.sharedSecret })
    try {
      for (const body of bodies) await h.same(me.key, method, `/v1/tasks/${tasks.get(them.name)!}${end}`, `/v1/tasks/${h.madeUp}${end}`, body)
      assert.deepEqual(heard.heard(), [])
      // It would have been heard here, and says whose it is.
      const mine = h.call(them.key, "GET", `/v1/tasks/${tasks.get(them.name)!}/changes`), asked = (await heard.asked())[0]
      assert.deepEqual([asked.space, asked.what.repository.id, asked.what.chat], [them.space, them.repository, tasks.get(them.name)!])
      heard.cut()
      assert.equal((await mine).status, 502)
    } finally { heard.cut() }
  })
  for (const body of bodies) await closed(h, method, `/v1/tasks/${tasks.get("ana")!}${end}`, body)
  // What is left of them is removed there too, and of nobody else's.
  for (const [p, chat] of chats) {
    const heard = await h.listen({ secret: p === h.people.ana ? h.localSecret : h.sharedSecret })
    await h.ok(p.key, "DELETE", `/v1/chats/${chat}`)
    assert.deepEqual((await heard.asked()).map((x: any) => [x.space, x.what]), [[p.space, { do: "tidy", repositories: [{ id: p.repository, chats: [] }], home: [], portion: await h.ok(h.people.ana.key, "GET", "/v1/portion") }]])
    heard.cut()
  }
}

export const cases: Cases = {
  "repositories": async (h) => {
    for (const p of own(h)) assert.deepEqual((await h.ok(p.key, "GET", "/v1/repositories")).repositories.map((r: any) => r.id), [p.repository])
    await closed(h, "GET", "/v1/repositories")
    // Nor does a task of one's own work in another's.
    await others(h, async (me, them) => {
      const { chat } = await h.ok(me.key, "POST", "/v1/chats", { id: randomUUID(), bot: me.bot, model })
      for (const repository of [them.repository, h.madeUp]) assert.deepEqual(await h.call(me.key, "POST", "/v1/tasks", { id: randomUUID(), from: chat.id, goal: "say Let me in", repository }), { status: 404, body: { error: "not found" } })
      await h.ok(me.key, "DELETE", `/v1/chats/${chat.id}`)
    })
  },
  "repository-add": async (h) => {
    const before = await seen(h)
    // Only the owner has folders on this computer, and nobody else's is ever asked about.
    for (const p of [h.people.ben, h.people.gia]) {
      const heard = await h.listen({ secret: h.sharedSecret })
      try {
        for (const folder of ["/home/ana/code", "~"]) assert.equal((await h.call(p.key, "POST", "/v1/repositories", { id: randomUUID(), folder })).status, 409)
        assert.equal((await h.call(p.key, "POST", "/v1/repositories", { id: randomUUID(), address: "https://example.org/x", sites: ["printer"] })).status, 409)
        assert.deepEqual(heard.heard(), [])
      } finally { heard.cut() }
    }
    await closed(h, "POST", "/v1/repositories", { id: randomUUID(), address: "https://example.org/x" })
    assert.equal(await seen(h), before)
  },
  "repository-change": theirs("PATCH", { setup: "echo mine" }),
  "repository-remove": theirs("DELETE"),
  "task-changes": changed("GET", "/changes", undefined),
  "task-patch": changed("GET", `/patch?now=${now}`, undefined),
  "task-hand": changed("POST", "/changes", { how: "bring", now }, { how: "push", now }, { how: "merge", now }),
}
