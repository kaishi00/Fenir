import assert from "node:assert/strict"
import { others, type Cases, type Household } from "../household.ts"

/** The addresses that everyone asks for in the marker search. */
export const reads = (h: Household): string[] => ["/v1/runners", ...h.spaces.map((s) => `/v1/spaces/${s}/runners`)]

export const cases: Cases = {
  "pair": async (h) => {
    const { ana, ben } = h.people
    const { runner } = await h.ok(undefined, "POST", "/v1/pair", { code: ben.code, name: "spare", platform: "linux" })
    assert.ok((await h.ok(ben.key, "GET", "/v1/runners")).runners.some((r: any) => r.id === runner))
    assert.ok(!(await h.ok(ana.key, "GET", "/v1/runners")).runners.some((r: any) => r.id === runner))
    const used = await h.call(undefined, "POST", "/v1/pair", { code: ben.code, name: "x", platform: "x" })
    assert.deepEqual(used, await h.call(undefined, "POST", "/v1/pair", { code: "WRONG234", name: "x", platform: "x" }))
    assert.equal(used.status, 403)
  },
  "runner-sync": (h) => others(h, async (me, them) => {
    const before = await h.ok(them.key, "GET", `/v1/spaces/${them.space}/commands/${them.running}`)
    const end = { state: "settled", outcome: { kind: "ended", exitCode: 0 } } as const
    // Named with their space, with my own space, and one that doesn't exist: all three read the same.
    for (const [id, space] of [[them.running, them.space], [them.running, me.space], [h.madeUp, h.madeUp]] as const) {
      const answer = await h.sync(me, [...h.open.get(me.name)!, { id, space, ...end }])
      assert.deepEqual(answer, { run: [], stop: [], settled: [], notFound: [id] })
    }
    assert.deepEqual(await h.ok(them.key, "GET", `/v1/spaces/${them.space}/commands/${them.running}`), before)
    assert.equal((await h.call(me.key, "POST", "/v1/runner/sync", {})).status, 401)
  }),
  "runners": (h) => others(h, async (me, them) => {
    const { runners } = await h.ok(me.key, "GET", "/v1/runners")
    assert.ok(runners.some((r: any) => r.id === me.runner))
    assert.ok(!runners.some((r: any) => r.id === them.runner))
    assert.equal((await h.call(me.secret, "GET", "/v1/runners")).status, 401, "a runner's secret isn't a person's key")
    assert.equal((await h.call(undefined, "GET", "/v1/runners")).status, 401)
  }),
  "space-runners": async (h) => {
    await others(h, (me, them) => h.same(me.key, "GET", `/v1/spaces/${them.space}/runners`, `/v1/spaces/${h.madeUp}/runners`))
    await h.same(h.people.gia.key, "GET", `/v1/spaces/${h.project}/runners`, `/v1/spaces/${h.madeUp}/runners`)
    const { runners } = await h.ok(h.people.ben.key, "GET", `/v1/spaces/${h.project}/runners`)
    assert.deepEqual(runners.map((r: any) => r.id), [h.people.ana.runner])
    // A Windows computer can't work for two people. The list says so, and the queue refuses.
    const { ana, ben } = h.people
    const pc = await h.ok(undefined, "POST", "/v1/pair", { code: (await h.ok(ana.key, "POST", "/v1/runners/code")).code, name: "pc", platform: "win32" })
    await h.ok(ana.key, "PUT", `/v1/runners/${pc.runner}/spaces/${h.project}`)
    const listed = (await h.ok(ben.key, "GET", `/v1/spaces/${h.project}/runners`)).runners
    assert.deepEqual(listed.map((r: any) => [r.id === pc.runner, r.unusable !== undefined]).sort(), [[false, false], [true, true]])
    assert.equal((await h.call(ben.key, "POST", `/v1/spaces/${h.project}/commands`, h.command(pc.runner, "echo x"))).status, 409)
  },
  "runner-code": async (h) => {
    assert.equal((await h.call(h.people.ana.secret, "POST", "/v1/runners/code")).status, 401)
  },
  "runner-remove": (h) => others(h, async (me, them) => {
    await h.same(me.key, "DELETE", `/v1/runners/${them.runner}`, `/v1/runners/${h.madeUp}`)
    assert.ok((await h.ok(them.key, "GET", "/v1/runners")).runners.some((r: any) => r.id === them.runner))
  }),
  "runner-offer": async (h) => {
    await others(h, async (me, them) => {
      await h.same(me.key, "PUT", `/v1/runners/${them.runner}/spaces/${me.space}`, `/v1/runners/${h.madeUp}/spaces/${me.space}`)
      await h.same(me.key, "PUT", `/v1/runners/${me.runner}/spaces/${them.space}`, `/v1/runners/${me.runner}/spaces/${h.madeUp}`)
    })
    await h.same(h.people.gia.key, "PUT", `/v1/runners/${h.people.gia.runner}/spaces/${h.project}`, `/v1/runners/${h.people.gia.runner}/spaces/${h.madeUp}`)
  },
  "runner-withdraw": (h) => others(h, (me, them) =>
    h.same(me.key, "DELETE", `/v1/runners/${them.runner}/spaces/${h.project}`, `/v1/runners/${h.madeUp}/spaces/${h.project}`)),
}
