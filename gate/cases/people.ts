import assert from "node:assert/strict"
import { others, type Cases, type Household } from "../household.ts"

/** The addresses that everyone asks for in the marker search. */
export const reads = (_: Household): string[] => ["/v1/house", "/v1/me", "/v1/people", "/v1/devices", "/v1/invites"]

const device = { device: "A new device", keep: "secret" }
/** These say who is asking, so a computer's secret, or nothing, gets nowhere. */
async function needsSession(h: Household, method: string, at: string, body?: unknown): Promise<void> {
  for (const none of [undefined, h.people.ana.secret, "made-up"]) assert.equal((await h.call(none, method, at, body)).status, 401, `${method} ${at}`)
}
/** Refused alike whether what they name exists or not. */
async function ownerOnly(h: Household, method: string, ats: string[], body?: unknown): Promise<void> {
  for (const p of [h.people.ben, h.people.gia]) for (const at of ats)
    assert.deepEqual(await h.call(p.key, method, at, body), { status: 409, body: { error: "Only the owner can invite people." } }, `${p.name}: ${method} ${at}`)
}
const invites = async (h: Household): Promise<any[]> => (await h.ok(h.people.ana.key, "GET", "/v1/invites")).invites

export const cases: Cases = {
  "house": async (h) => {
    assert.deepEqual(Object.keys(await h.ok(undefined, "GET", "/v1/house")), ["setUp", "key", "port"])
  },
  // Ana has no password yet, so whoever has the code could become her. Nobody else can.
  "set-up": async (h) => {
    const { ana, ben, gia } = h.people, code = h.house.setUpCode()!
    const me = { ...device, name: "ana", password: "ana's password" }
    for (const as of [undefined, ben.key, gia.key]) for (const wrong of ["", "WRONGWRONGWR", ben.code]) assert.equal((await h.call(as, "POST", "/v1/set-up", { ...me, code: wrong })).status, 403)
    const made = await h.ok(undefined, "POST", "/v1/set-up", { ...me, code })
    assert.equal(made.person, ana.id)
    for (const as of [undefined, ben.key]) assert.equal((await h.call(as, "POST", "/v1/set-up", { ...me, name: "eve", code })).status, 403)
    assert.equal(h.house.all().length, 3)
  },
  "sign-in": async (h) => {
    const { ana, ben } = h.people, password = "ben's password"
    await h.house.join(h.house.reset(ben.id), password, "x")
    const made = await h.ok(undefined, "POST", "/v1/sign-in", { ...device, name: "ben", password })
    assert.equal((await h.ok(made.secret, "GET", "/v1/me")).person, ben.id)
    // His password opens nobody else's account, and being signed in as someone else doesn't help.
    for (const name of ["ana", "gia"]) for (const as of [undefined, ana.key]) assert.equal((await h.call(as, "POST", "/v1/sign-in", { ...device, name, password })).status, 403)
    h.house.end(ben.id, made.session)
    // That ended his other devices as well, so he gets the one from before back.
    h.again(ben)
  },
  "sign-out": async (h) => {
    await needsSession(h, "DELETE", "/v1/sign-in")
    const { ana, ben, gia } = h.people
    await h.ok(gia.key, "DELETE", "/v1/sign-in")
    assert.equal((await h.call(gia.key, "GET", "/v1/me")).status, 401)
    for (const p of [ana, ben]) await h.ok(p.key, "GET", "/v1/me")
    h.again(gia)
  },
  "me": async (h) => {
    await needsSession(h, "GET", "/v1/me")
    await others(h, async (me) => {
      const { session, ...rest } = await h.ok(me.key, "GET", "/v1/me")
      assert.deepEqual(rest, { person: me.id, name: me.name, role: me.role, space: me.space })
      assert.equal(session, me.session)
    })
  },
  "password": async (h) => {
    const at = "/v1/me/password", { ana, ben } = h.people
    await needsSession(h, "PUT", at, { now: "x", next: "a new password" })
    await h.house.join(h.house.reset(ben.id), "ben's password", "x")
    h.again(ben)
    // Knowing his password isn't enough to change it from her account, or hers.
    assert.equal((await h.call(ana.key, "PUT", at, { now: "ben's password", next: "a new password" })).status, 403)
    await h.ok(ben.key, "PUT", at, { now: "ben's password", next: "a new password" })
    for (const p of Object.values(h.people)) await h.ok(p.key, "GET", "/v1/me")
  },
  "devices": async (h) => {
    await needsSession(h, "GET", "/v1/devices")
    await others(h, async (me, them) => {
      const { devices } = await h.ok(me.key, "GET", "/v1/devices")
      assert.ok(devices.some((d: any) => d.id === me.session))
      assert.ok(!devices.some((d: any) => d.id === them.session))
    })
  },
  "device-end": async (h) => {
    await needsSession(h, "DELETE", `/v1/devices/${h.people.ana.session}`)
    await others(h, async (me, them) => {
      await h.same(me.key, "DELETE", `/v1/devices/${them.session}`, `/v1/devices/${h.madeUp}`)
      await h.ok(them.key, "GET", "/v1/me")
    })
  },
  "people": async (h) => {
    await needsSession(h, "GET", "/v1/people")
    // Everyone sees who lives here, and no more than that.
    for (const p of Object.values(h.people))
      assert.deepEqual((await h.ok(p.key, "GET", "/v1/people")).people, Object.values(h.people).map(({ id, name, role }) => ({ id, name, role })))
  },
  "invites": async (h) => {
    await needsSession(h, "GET", "/v1/invites")
    await ownerOnly(h, "GET", ["/v1/invites"])
  },
  "invite": async (h) => {
    const body = { name: "Eve", role: "member" }
    await needsSession(h, "POST", "/v1/invites", body)
    await ownerOnly(h, "POST", ["/v1/invites"], body)
    assert.deepEqual(await invites(h), [])
    assert.equal((await h.call(h.people.ana.key, "POST", "/v1/invites", { ...body, role: "owner" })).status, 400)
  },
  "invite-withdraw": async (h) => {
    const { id } = await h.ok(h.people.ana.key, "POST", "/v1/invites", { name: "Dan", role: "guest" })
    await needsSession(h, "DELETE", `/v1/invites/${id}`)
    await ownerOnly(h, "DELETE", [`/v1/invites/${id}`, `/v1/invites/${h.madeUp}`])
    assert.equal((await invites(h)).length, 1)
    await h.ok(h.people.ana.key, "DELETE", `/v1/invites/${id}`)
  },
  // Whoever has a code sees whom it is for and nothing more. An ID or a session is no code.
  "join-look": async (h) => {
    const { ana, ben } = h.people, { id, code } = await h.ok(ana.key, "POST", "/v1/invites", { name: "cal", role: "guest" })
    for (const as of [undefined, ana.key, ben.key]) {
      for (const wrong of [id, ben.id, ben.key, "made-up"]) assert.equal((await h.call(as, "POST", "/v1/join/look", { code: wrong })).status, 403)
      assert.deepEqual(await h.ok(as, "POST", "/v1/join/look", { code }), { kind: "invite", name: "cal", by: "ana" })
    }
    await h.ok(ana.key, "DELETE", `/v1/invites/${id}`)
    assert.equal((await h.call(undefined, "POST", "/v1/join/look", { code })).status, 403)
  },
  "join": async (h) => {
    const { ana, ben } = h.people, body = { ...device, password: "cal's password" }
    const { id, code } = await h.ok(ana.key, "POST", "/v1/invites", { name: "cal", role: "guest" })
    for (const as of [undefined, ben.key]) for (const wrong of [id, ben.code, "made-up"]) assert.equal((await h.call(as, "POST", "/v1/join", { ...body, code: wrong })).status, 403)
    // Whoever is signed in already, the link makes the one it was for, with a space that is new.
    const cal = await h.ok(ben.key, "POST", "/v1/join", { ...body, code }), me = await h.ok(cal.secret, "GET", "/v1/me")
    assert.ok(![...h.spaces].includes(me.space))
    assert.deepEqual([me.name, me.role], ["cal", "guest"])
    for (const s of h.spaces) await h.same(cal.secret, "GET", `/v1/spaces/${s}/runners`, `/v1/spaces/${h.madeUp}/runners`)
    h.server.db.exec("BEGIN; DELETE FROM sessions WHERE person NOT IN (SELECT id FROM people WHERE name <> 'cal'); DELETE FROM members WHERE person IN (SELECT id FROM people WHERE name = 'cal'); DELETE FROM people WHERE name = 'cal'; COMMIT")
  },
}
