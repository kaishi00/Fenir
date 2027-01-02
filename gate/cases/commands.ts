import assert from "node:assert/strict"
import type { SyncResponse } from "@fenir/protocol"
import { others, type Cases, type Household } from "../household.ts"

/** The addresses that everyone asks for in the marker search. */
export const reads = (h: Household): string[] => {
  const ids = [...Object.values(h.people).flatMap((p) => [p.done, p.running])]
  return h.spaces.flatMap((s) => ids.map((id) => `/v1/spaces/${s}/commands/${id}`))
}

export const cases: Cases = {
  "portion": async (h) => {
    for (const none of [undefined, h.people.ana.secret]) assert.equal((await h.call(none, "GET", "/v1/portion")).status, 401)
    for (const p of Object.values(h.people)) assert.deepEqual(Object.keys(await h.ok(p.key, "GET", "/v1/portion")), ["memory", "processes", "disk", "hours"])
  },
  "portion-change": async (h) => {
    const { ana, ben, gia } = h.people, before = await h.ok(ana.key, "GET", "/v1/portion"), more = { memory: null, processes: null, disk: null, hours: null }
    for (const none of [undefined, ana.secret]) assert.equal((await h.call(none, "PUT", "/v1/portion", more)).status, 401)
    for (const p of [ben, gia]) assert.equal((await h.call(p.key, "PUT", "/v1/portion", more)).status, 409)
    for (const body of [{ ...more, memory: 101 }, { ...more, disk: 0 }, { ...more, hours: "x" }, {}]) assert.equal((await h.call(ana.key, "PUT", "/v1/portion", body)).status, 400)
    assert.deepEqual(await h.ok(ana.key, "GET", "/v1/portion"), before)
    // Nobody brings a share of their own along with a command.
    const { runner: _, ...unnamed } = h.command("", "echo x"), { id } = await h.ok(gia.key, "POST", `/v1/spaces/${gia.space}/commands`, { ...unnamed, portion: more, web: true })
    assert.doesNotMatch(String(h.server.space(h.server.access(gia.id, gia.space)).prepare("SELECT command FROM commands WHERE id = ?").get(id)!.command), /portion|web/)
    await h.ok(gia.key, "POST", `/v1/spaces/${gia.space}/commands/${id}/stop`, {})
    await h.ok(ana.key, "PUT", "/v1/portion", { ...before, hours: 1 })
    assert.match(JSON.stringify(await h.call(gia.key, "POST", `/v1/spaces/${gia.space}/commands`, { ...unnamed, timeoutMs: 2 * 3600_000 })), /409.*1 hour at most/)
    await h.ok(ana.key, "PUT", "/v1/portion", before)
  },
  "command-queue": async (h) => {
    await others(h, async (me, them) => {
      await h.same(me.key, "POST", `/v1/spaces/${them.space}/commands`, `/v1/spaces/${h.madeUp}/commands`, h.command(them.runner, "echo x"))
      const at = `/v1/spaces/${me.space}/commands`
      const theirs = await h.call(me.key, "POST", at, h.command(them.runner, "echo x"))
      assert.deepEqual(theirs, { status: 404, body: { error: "not found" } }, `${me.name} used ${them.name}'s computer`)
      assert.deepEqual(await h.call(me.key, "POST", at, h.command(h.madeUp, "echo x")), theirs)
    })
    // On Fenir's own computer there are two runners. Ana's never gets anyone else's command, and the household's never gets hers.
    const { runner: _, ...unnamed } = h.command("", "echo x"), sent = new Map<string, string>()
    const told = async (secret: string, reports: unknown[]) => await h.ok(secret, "POST", "/v1/runner/sync", { protocol: 1, record: { id: "record-shared", changes: 1 }, turn: { start: "t", n: sent.size + reports.length }, reports }) as SyncResponse
    for (const who of [h.people.ben, h.people.gia]) {
      const at = `/v1/spaces/${who.space}/commands`
      sent.set(who.space, (await h.ok(who.key, "POST", at, unnamed)).id)
      assert.deepEqual(await h.call(who.key, "POST", at, h.command(h.local, "echo x")), { status: 404, body: { error: "not found" } })
      assert.equal((await h.call(who.key, "POST", at, { ...unnamed, level: "trusted" })).status, 409)
    }
    const { ana: owner } = h.people, hers = (await h.ok(owner.key, "POST", `/v1/spaces/${owner.space}/commands`, unnamed)).id
    assert.deepEqual(await h.call(owner.key, "POST", `/v1/spaces/${owner.space}/commands`, h.command(h.shared, "echo x")), { status: 404, body: { error: "not found" } })
    const got = await told(h.sharedSecret, [])
    assert.deepEqual(got.run.map((c) => [c.space, c.id]).sort(), [...sent].sort())
    // It can't say anything about a command of hers.
    assert.deepEqual((await told(h.sharedSecret, [{ id: hers, space: owner.space, state: "running" }])).notFound, [hers])
    assert.equal((await h.ok(owner.key, "GET", `/v1/spaces/${owner.space}/commands/${hers}`)).state, "queued")
    assert.equal((await h.call(h.people.ben.key, "POST", `/v1/spaces/${h.project}/commands`, unnamed)).status, 409)
    // A project they share opens nobody's computer to the other, nor their own to it.
    const { ben, ana } = h.people
    for (const who of [ana, ben]) for (const on of [ana, ben]) assert.equal((await h.call(who.key, "POST", `/v1/spaces/${h.project}/commands`, h.command(on.runner, "echo x"))).status, 404)
    // On a computer of their own, a member and a guest are held in all the same, and can't open the whole home. One device is theirs to open there (gate/computers.test.ts).
    for (const who of [h.people.ben, h.people.gia]) {
      const own = h.command(who.runner, "echo x")
      for (const more of [{ level: "ask" }, { level: "trusted" }, { hosts: ["*"] }, { hosts: ["192.168.1.*"] }, { hosts: ["*.local"] }])
        assert.equal((await h.call(who.key, "POST", `/v1/spaces/${who.space}/commands`, { ...own, ...more })).status, 409, JSON.stringify(more))
    }
  },
  "command": async (h) => {
    await others(h, async (me, them) => {
      await h.same(me.key, "GET", `/v1/spaces/${them.space}/commands/${them.done}`, `/v1/spaces/${h.madeUp}/commands/${h.madeUp}`)
      await h.same(me.key, "GET", `/v1/spaces/${me.space}/commands/${them.done}`, `/v1/spaces/${me.space}/commands/${h.madeUp}`)
    })
    const { ana, ben, gia } = h.people
    await h.same(ben.key, "GET", `/v1/spaces/${h.project}/commands/${ana.done}`, `/v1/spaces/${h.project}/commands/${h.madeUp}`)
    await h.same(gia.key, "GET", `/v1/spaces/${h.project}/commands/${ana.done}`, `/v1/spaces/${h.madeUp}/commands/${ana.done}`)
  },
  "command-stop": (h) => others(h, async (me, them) => {
    await h.same(me.key, "POST", `/v1/spaces/${them.space}/commands/${them.running}/stop`, `/v1/spaces/${h.madeUp}/commands/${h.madeUp}/stop`)
    await h.same(me.key, "POST", `/v1/spaces/${me.space}/commands/${them.running}/stop`, `/v1/spaces/${me.space}/commands/${h.madeUp}/stop`)
    const answer = await h.sync(them, [...h.open.get(them.name)!, { id: h.madeUp, space: "nowhere", state: "running" }])
    assert.deepEqual(answer.stop, [])
  }),
}
