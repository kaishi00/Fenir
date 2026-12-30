import assert from "node:assert/strict"
import { others, type Cases, type Household } from "../household.ts"

/** The addresses that everyone asks for in the marker search. */
export const reads = (h: Household): string[] => {
  const ids = [h.shared, ...Object.values(h.people).flatMap((p) => [p.done, p.running])]
  return h.spaces.flatMap((s) => ids.map((id) => `/v1/spaces/${s}/commands/${id}`))
}

export const cases: Cases = {
  "command-queue": async (h) => {
    await others(h, async (me, them) => {
      await h.same(me.key, "POST", `/v1/spaces/${them.space}/commands`, `/v1/spaces/${h.madeUp}/commands`, h.command(them.runner, "echo x"))
      const at = `/v1/spaces/${me.space}/commands`
      const theirs = await h.call(me.key, "POST", at, h.command(them.runner, "echo x"))
      assert.deepEqual(theirs, { status: 404, body: { error: "not found" } }, `${me.name} used ${them.name}'s computer`)
      assert.deepEqual(await h.call(me.key, "POST", at, h.command(h.madeUp, "echo x")), theirs)
    })
    // Fenir's own computer works for Ana alone, named or not.
    const { runner: _, ...unnamed } = h.command("", "echo x")
    for (const who of [h.people.ben, h.people.gia]) {
      const at = `/v1/spaces/${who.space}/commands`
      assert.equal((await h.call(who.key, "POST", at, unnamed)).status, 409)
      assert.deepEqual(await h.call(who.key, "POST", at, h.command(h.local, "echo x")), { status: 404, body: { error: "not found" } })
    }
    assert.equal((await h.call(h.people.ben.key, "POST", `/v1/spaces/${h.project}/commands`, unnamed)).status, 409)
    // In the project Ben may use Ana's computer, but only contained.
    const { ben, ana } = h.people
    for (const level of ["ask", "trusted"])
      assert.equal((await h.call(ben.key, "POST", `/v1/spaces/${h.project}/commands`, { ...h.command(ana.runner, "echo x"), level })).status, 409)
  },
  "command": async (h) => {
    await others(h, async (me, them) => {
      await h.same(me.key, "GET", `/v1/spaces/${them.space}/commands/${them.done}`, `/v1/spaces/${h.madeUp}/commands/${h.madeUp}`)
      await h.same(me.key, "GET", `/v1/spaces/${me.space}/commands/${them.done}`, `/v1/spaces/${me.space}/commands/${h.madeUp}`)
    })
    // Sharing a project shows Ben the project's commands, not Ana's own on the same computer.
    const { ana, ben, gia } = h.people
    await h.ok(ben.key, "GET", `/v1/spaces/${h.project}/commands/${h.shared}`)
    await h.same(ben.key, "GET", `/v1/spaces/${h.project}/commands/${ana.done}`, `/v1/spaces/${h.project}/commands/${h.madeUp}`)
    await h.same(gia.key, "GET", `/v1/spaces/${h.project}/commands/${h.shared}`, `/v1/spaces/${h.madeUp}/commands/${h.shared}`)
  },
  "command-stop": (h) => others(h, async (me, them) => {
    await h.same(me.key, "POST", `/v1/spaces/${them.space}/commands/${them.running}/stop`, `/v1/spaces/${h.madeUp}/commands/${h.madeUp}/stop`)
    await h.same(me.key, "POST", `/v1/spaces/${me.space}/commands/${them.running}/stop`, `/v1/spaces/${me.space}/commands/${h.madeUp}/stop`)
    const answer = await h.sync(them, [...h.open.get(them.name)!, { id: h.madeUp, space: "nowhere", state: "running" }])
    assert.deepEqual(answer.stop, [])
  }),
}
