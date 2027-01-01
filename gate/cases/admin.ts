import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { others, type Cases, type Household, type Person } from "../household.ts"

/** Only a command's key opens it, so everyone's session gets nothing. */
export const reads = (_: Household): string[] => ["/v1/admin"]

let turn = 0
/** What a command of their bot brings along, on the runner that it would have, with the switch on. For Ben and Gia that is only in their database, since nobody can turn it on for theirs. */
async function keyOf(h: Household, p: Person): Promise<{ key: string | undefined; end(): void }> {
  const db = h.server.space(h.server.access(p.id, p.space)), id = randomUUID(), owner = p === h.people.ana, { message } = db.prepare("SELECT message FROM web LIMIT 1").get() as { message: string }
  db.prepare("UPDATE bots SET administers = 1 WHERE id = ?").run(p.bot)
  db.prepare("INSERT INTO commands (id, runner, person, created, command, chat, message) VALUES (?, ?, ?, 1, ?, ?, ?)").run(id, owner ? h.local : h.shared, p.id, JSON.stringify({ id, space: p.space, job: p.botChat, command: "echo x", shell: "bash", level: "trusted", hosts: [], timeoutMs: 1000 }), p.botChat, message)
  const { run } = await h.ok(owner ? h.localSecret : h.sharedSecret, "POST", "/v1/runner/sync", { protocol: 1, record: { id: owner ? "own" : "shared", changes: 1 }, turn: { start: "admin", n: ++turn }, reports: [{ id: h.madeUp, space: "nowhere", state: "running" }] })
  const key = run.find((c: any) => c.id === id)?.key as string | undefined
  if (key) h.belongs(key, p.name)
  return { key, end: () => { db.prepare("UPDATE commands SET state = 'settled' WHERE id = ?").run(id) } }
}
const tries = (method: string, ...bodies: unknown[]) => async (h: Household): Promise<void> => {
  const { ana, ben, gia } = h.people
  for (const body of bodies) for (const as of [undefined, ana.key, ben.key, gia.key, ana.secret, ben.secret, h.localSecret, h.sharedSecret]) assert.equal((await h.call(as, method, "/v1/admin", body)).status, 401)
  for (const p of [ben, gia]) assert.equal((await keyOf(h, p)).key, undefined)
  const { key, end } = await keyOf(h, ana)
  assert.ok(key)
  for (const body of bodies) {
    const r = await h.call(key, method, "/v1/admin", body), said = JSON.stringify(r.body)
    assert.equal(r.status, 200, said)
    for (const m of h.markers) assert.ok(m.owner === "ana" || !said.includes(m.text), `${m.owner}'s ${m.where}`)
    for (const x of [ben, gia]) for (const id of [x.id, x.space, x.bot, x.chat!, x.runner]) assert.ok(!said.includes(id))
  }
  // It is no session, neither Ana's nor anyone's.
  await others(h, async (me) => { assert.equal((await h.call(key, "GET", `/v1/bots/${me.bot}/allowed`)).status, 401) })
  for (const at of ["/v1/bots", "/v1/chats", "/v1/people", "/v1/accounts"]) assert.equal((await h.call(key, "GET", at)).status, 401, at)
  end()
  for (const body of bodies) assert.equal((await h.call(key, method, "/v1/admin", body)).status, 401)
}

export const cases: Cases = {
  "admin-help": tries("GET", undefined),
  "admin": async (h) => {
    await tries("POST", ...["status", "problems", "logs", "models", "settings"].filter((x) => x !== "logs").map((x) => ({ do: x })))(h)
    // Another's bot is one that doesn't exist, by its name and its ID.
    const { key } = await keyOf(h, h.people.ana)
    for (const p of [h.people.ben, h.people.gia]) for (const bot of [p.bot, (await h.ok(p.key, "GET", "/v1/bots")).bots.find((b: any) => b.id === p.bot).name]) {
      const r = await h.call(key, "POST", "/v1/admin", { do: "set", name: "model", value: "stand-in/stand-in", bot })
      assert.equal(r.status, 409)
      assert.match(r.body.error, /^There is no bot with that name/)
    }
    // And nobody but the owner turns it on.
    for (const p of [h.people.ben, h.people.gia]) {
      assert.equal((await h.call(p.key, "PATCH", `/v1/bots/${p.bot}`, { administers: true })).status, 409)
      assert.equal((await h.call(p.key, "POST", "/v1/bots", { id: randomUUID(), name: "Mine", administers: true })).status, 409)
      assert.equal((await h.ok(p.key, "GET", `/v1/bots/${p.bot}/allowed`)).administer, false)
    }
  },
}
