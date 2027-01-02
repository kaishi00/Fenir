// From outside, where a phone's key counts as well: what someone copied from another person opens nothing there.
import assert from "node:assert/strict"
import { test } from "node:test"
import { until } from "../packages/runner/test/helpers.ts"
import { phone } from "../packages/server/test/phone.ts"
import { routes } from "../packages/server/src/routes.ts"
import { household, others } from "./household.ts"

test("from outside, nobody gets at another's things, not even with their secrets", { tags: ["household.isolation", "away.keys"] }, async (t) => {
  const h = await household(t), { ana } = h.people
  await h.ok(ana.key, "PUT", "/v1/away", { way: "straight" })
  let is: any
  await until("a way in", async () => { is = await h.ok(ana.key, "GET", "/v1/away"); return is.at.length > 0 })
  const to = { key: is.key, at: is.at.filter((x: string) => /^\d/.test(x)).map((x: string) => `127.0.0.1:${x.split(":")[1]}`) }
  const phones = new Map<string, Awaited<ReturnType<typeof phone>>>()
  for (const p of Object.values(h.people)) {
    const own = await phone(t, to)
    assert.equal((await own.call("GET", "/v1/me", { secret: p.key })).body.person, p.id)
    phones.set(p.name, own)
  }
  const stranger = await phone(t, to), open = ["house", "set-up", "join-look", "join", "sign-in"]
  await others(h, async (me, them) => {
    // Every route there is, with the secret of their phone and of their computer, and what it says is always the same.
    for (const r of routes) {
      if (open.includes(r.name)) continue
      const at = r.path.replace(/:chat\b/, them.chat).replace(/:bot\b/, them.bot).replace(/:space\b/, them.space).replace(/:\w+/g, h.madeUp)
      for (const from of [phones.get(me.name)!, stranger]) for (const secret of [them.key, them.secret]) assert.deepEqual(await from.call(r.method, at, { secret, ...(r.method === "GET" ? {} : { body: {} }) }), { status: 401, body: { error: "not signed in" } }, `${me.name}: ${r.method} ${at}`)
    }
    // With their own, another's things are as if they weren't there.
    assert.equal((await phones.get(me.name)!.call("GET", `/v1/chats/${them.chat}/messages`, { secret: me.key })).status, 404)
  })
  for (const p of Object.values(h.people)) assert.equal((await phones.get(p.name)!.call("GET", "/v1/me", { secret: p.key })).status, 200)
})
