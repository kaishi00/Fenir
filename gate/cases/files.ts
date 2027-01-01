import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { until } from "../../packages/runner/test/helpers.ts"
import { jpeg } from "../../packages/server/test/made.ts"
import { others, type Cases, type Household } from "../household.ts"

const own = (h: Household) => Object.values(h.people)
/** Neither another person's file nor one's own goes to a bot across two people. */
async function shared(h: Household, method: string): Promise<void> {
  const bots = async () => JSON.stringify(await Promise.all(own(h).map(async (p) => (await h.ok(p.key, "GET", `/v1/files/${p.file}`)).file.bots))), before = await bots()
  await others(h, async (me, them) => {
    for (const bot of [me.bot, them.bot]) await h.same(me.key, method, `/v1/files/${them.file}/bots/${bot}`, `/v1/files/${h.madeUp}/bots/${h.madeUp}`)
    await h.same(me.key, method, `/v1/files/${me.file}/bots/${them.bot}`, `/v1/files/${me.file}/bots/${h.madeUp}`)
  })
  await none(h, method, `/${h.people.ana.file}/bots/${h.people.ana.bot}`)
  assert.equal(await bots(), before)
}
/** The addresses that everyone asks for in the marker search. */
export const reads = (h: Household): string[] => ["/v1/files", "/v1/files?words=mark", "/v1/space", ...own(h).flatMap((p) => [p.file, p.arriving]).flatMap((f) => [`/v1/files/${f}`, `/v1/files/${f}/content`, `/v1/files/${f}/picture`])]

/** Another person's files, one that is there and one that is on its way. */
async function closed(h: Household, method: string, rest = "", body?: unknown): Promise<void> {
  const before = await all(h)
  await others(h, async (me, them) => { for (const f of [them.file, them.arriving]) await h.same(me.key, method, `/v1/files/${f}${rest}`, `/v1/files/${h.madeUp}${rest}`, body) })
  await none(h, method, `/${h.people.ana.file}${rest}`, body)
  assert.equal(await all(h), before)
}
async function none(h: Household, method: string, rest: string, body?: unknown): Promise<void> {
  for (const key of [undefined, h.people.ana.secret]) assert.equal((await h.call(key, method, `/v1/files${rest}`, body)).status, 401)
}
/** Everyone's files, as each sees their own, with what is in them. */
const all = async (h: Household) => JSON.stringify(await Promise.all(own(h).flatMap((p) => ["/v1/files", `/v1/files/${p.file}/content`].map((at) => h.ok(p.key, "GET", at)))))

/** What a bot wrote for a file that it made, which only its own person sees. */
async function written(h: Household, rest: string): Promise<void> {
  const mine = new Map<string, string>(), before = new Set(own(h).map((p) => p.file))
  for (const p of own(h)) {
    const chat = randomUUID()
    await h.ok(p.key, "POST", "/v1/chats", { id: chat, bot: p.bot, model: { account: "stand-in", model: "stand-in" } })
    await h.ok(p.key, "POST", `/v1/chats/${chat}/messages`, { id: randomUUID(), text: `use make_file 1 ${JSON.stringify({ name: "x.html", content: `<p>${p.id}</p>` })}` })
    await until("the file", async () => { const f = (await h.ok(p.key, "GET", "/v1/files?words=x.html")).files[0]; if (f) mine.set(p.id, f.id); return f && !before.has(f.id) })
    assert.equal((await h.call(p.key, "GET", `/v1/files/${mine.get(p.id)}${rest}`)).status, 200)
  }
  await others(h, (me, them) => h.same(me.key, "GET", `/v1/files/${mine.get(them.id)}${rest}`, `/v1/files/${h.madeUp}${rest}`))
  await none(h, "GET", `/${mine.get(h.people.ana.id)}${rest}`)
  for (const p of own(h)) await h.ok(p.key, "DELETE", `/v1/files/${mine.get(p.id)}`)
  await closed(h, "GET", rest)
}

export const cases: Cases = {
  "files": async (h) => {
    for (const p of own(h)) for (const rest of ["", "?words=mark"]) assert.deepEqual((await h.ok(p.key, "GET", `/v1/files${rest}`)).files.map((f: any) => f.id), [p.arriving, p.file])
    await others(h, (me, them) => h.same(me.key, "GET", `/v1/files?before=${them.file}`, `/v1/files?before=${h.madeUp}`))
    await none(h, "GET", "")
  },
  "file-begin": async (h) => {
    const before = await all(h), body = { name: "x", size: 3 }
    await none(h, "POST", "", { id: randomUUID(), ...body })
    // An ID that is taken elsewhere says nothing about that file, and doesn't touch it.
    await others(h, async (me, them) => {
      const { file } = await h.ok(me.key, "POST", "/v1/files", { id: them.file, ...body })
      assert.deepEqual([file.name, file.has, file.chats], ["x", 0, []])
      await h.ok(me.key, "DELETE", `/v1/files/${them.file}`)
    })
    // Nobody gives another's picture a copy, or hears that it is there.
    await others(h, async (me, them) => {
      for (const f of [them.file, them.arriving]) for (const smallOf of [f, h.madeUp]) assert.equal((await h.call(me.key, "POST", "/v1/files", { id: randomUUID(), ...body, smallOf })).status, 404)
    })
    assert.equal(await all(h), before)
  },
  "file": (h) => closed(h, "GET"),
  "file-bytes": (h) => closed(h, "PUT", "/bytes?at=0", Buffer.from("mine")),
  "file-said": (h) => closed(h, "GET", "/heard"),
  "file-hear": (h) => closed(h, "PUT", "/heard", { language: "en" }),
  "hearing": async (h) => { for (const p of own(h)) assert.deepEqual((await h.ok(p.key, "GET", "/v1/hearing")).mine, []) },
  "hearing-set": async (h) => {
    const [one, ...rest] = own(h)
    await h.ok(one!.key, "PUT", "/v1/hearing", { mine: ["de"] })
    for (const p of rest) assert.deepEqual((await h.ok(p.key, "GET", "/v1/hearing")).mine, [])
  },
  "file-content": (h) => closed(h, "GET", "/content"),
  "file-picture": async (h) => {
    const mine = new Map<string, string>(), png = Buffer.from("89504e470d0a1a0a00", "hex")
    for (const p of own(h)) {
      const id = randomUUID(), copy = randomUUID(), small = jpeg(40, 30, p.id)
      mine.set(p.id, id)
      await h.ok(p.key, "POST", "/v1/files", { id, name: "x", size: png.length })
      await h.ok(p.key, "PUT", `/v1/files/${id}/bytes?at=0`, png)
      await h.ok(p.key, "POST", "/v1/files", { id: copy, name: "x", size: small.length, smallOf: id })
      await h.ok(p.key, "PUT", `/v1/files/${copy}/bytes?at=0`, small)
      await until("the picture", async () => (await h.ok(p.key, "GET", `/v1/files/${id}`)).file.state === "ready")
      assert.equal((await h.call(p.key, "GET", `/v1/files/${id}/picture`)).status, 200)
    }
    await others(h, (me, them) => h.same(me.key, "GET", `/v1/files/${mine.get(them.id)}/picture`, `/v1/files/${h.madeUp}/picture`))
    await none(h, "GET", `/${mine.get(h.people.ana.id)}/picture`)
    for (const p of own(h)) await h.ok(p.key, "DELETE", `/v1/files/${mine.get(p.id)}`)
    await closed(h, "GET", "/picture")
  },
  "file-text": (h) => written(h, "/text"),
  "file-page": (h) => written(h, "/page"),
  "file-give": (h) => shared(h, "PUT"),
  "file-take-back": (h) => shared(h, "DELETE"),
  "file-remove": (h) => closed(h, "DELETE"),
  "largest": async (h) => {
    for (const p of Object.values(h.people)) assert.deepEqual(await h.ok(p.key, "GET", "/v1/largest"), { bytes: 500_000_000 })
    for (const key of [undefined, h.people.ana.secret]) assert.equal((await h.call(key, "GET", "/v1/largest")).status, 401)
  },
  "largest-set": async (h) => {
    const { ana, ben, gia } = h.people
    for (const p of [ben, gia]) for (const bytes of [null, 600_000_000]) assert.equal((await h.call(p.key, "PUT", "/v1/largest", { bytes })).status, 409)
    for (const key of [undefined, ana.secret]) assert.equal((await h.call(key, "PUT", "/v1/largest", { bytes: null })).status, 401)
    assert.deepEqual(await h.ok(ana.key, "GET", "/v1/largest"), { bytes: 500_000_000 })
  },
  "space": async (h) => {
    const { ana, ben, gia } = h.people, seen = async (key: string) => (await h.ok(key, "GET", "/v1/space")).people.map((p: any) => p.person)
    assert.deepEqual([await seen(ana.key), await seen(ben.key), await seen(gia.key)], [[ana.id, ben.id, gia.id], [ben.id], [gia.id]])
    for (const key of [undefined, ana.secret]) assert.equal((await h.call(key, "GET", "/v1/space")).status, 401)
  },
  "space-limit": async (h) => {
    const { ana, ben, gia } = h.people, body = { person: ben.id, limit: 1 }
    for (const p of [ben, gia]) for (const person of [ana.id, ben.id, h.madeUp]) assert.equal((await h.call(p.key, "PUT", "/v1/space", { ...body, person })).status, 409)
    for (const key of [undefined, ana.secret]) assert.equal((await h.call(key, "PUT", "/v1/space", body)).status, 401)
    assert.ok((await h.ok(ana.key, "GET", "/v1/space")).people.every((p: any) => p.limit === null))
  },
}
