import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { zipped } from "../../packages/server/src/zip.ts"
import { others, type Cases, type Household } from "../household.ts"

const own = (h: Household) => Object.values(h.people)
export const reads = (h: Household): string[] => ["/v1/skills", ...own(h).flatMap((p) => [`/v1/skills/${p.skill}`, `/v1/skills/${p.skill}/file?path=notes.md`, `/v1/skills/${p.skill}/file?path=SKILL.md&version=1`])]

const file = (text: string) => ({ zip: zipped([{ path: "SKILL.md", data: Buffer.from(`---\nname: tried\ndescription: Something\n---\n${text}`) }]).toString("base64") })
/** All that everyone has, with each one's files. */
const all = async (h: Household) => JSON.stringify(await Promise.all(own(h).map(async (p) => [await h.ok(p.key, "GET", "/v1/skills"), await h.ok(p.key, "GET", `/v1/skills/${p.skill}`), await h.ok(p.key, "GET", `/v1/skills/${p.skill}/export`)])))
/** Nobody gets at another's, and nothing changed. */
async function closed(h: Household, method: string, rest: string, body?: unknown): Promise<void> {
  const before = await all(h)
  await others(h, (me, them) => h.same(me.key, method, `/v1/skills/${them.skill}${rest}`, `/v1/skills/${h.madeUp}${rest}`, body))
  for (const key of [undefined, h.people.ana.secret]) assert.equal((await h.call(key, method, `/v1/skills/${h.people.ana.skill}${rest}`, body)).status, 401)
  assert.equal(await all(h), before)
}
const signedOut = async (h: Household, method: string, at: string, body?: unknown) => { for (const key of [undefined, h.people.ana.secret]) assert.equal((await h.call(key, method, at, body)).status, 401) }

export const cases: Cases = {
  "skills": async (h) => {
    for (const p of own(h)) {
      const got = JSON.stringify(await h.ok(p.key, "GET", "/v1/skills"))
      assert.deepEqual([...new Set(h.markers.filter((m) => m.where === "skill's description" && got.includes(m.text)).map((m) => m.owner))], [p.name])
    }
    await signedOut(h, "GET", "/v1/skills")
  },
  "skill-limits": async (h) => {
    for (const p of own(h)) assert.deepEqual(await h.ok(p.key, "GET", "/v1/skill-limits"), { files: 200, mb: 5, versions: 20 })
    await signedOut(h, "GET", "/v1/skill-limits")
  },
  "skill-limits-set": async (h) => {
    const { ana, ben, gia } = h.people, more = { files: null, mb: null, versions: null }
    for (const p of [ben, gia]) assert.equal((await h.call(p.key, "PUT", "/v1/skill-limits", more)).status, 409)
    await signedOut(h, "PUT", "/v1/skill-limits", more)
    for (const body of [{ ...more, mb: 51 }, { ...more, files: 0 }, { ...more, versions: 1 }, {}]) assert.equal((await h.call(ana.key, "PUT", "/v1/skill-limits", body)).status, 400)
    assert.deepEqual(await h.ok(ana.key, "GET", "/v1/skill-limits"), { files: 200, mb: 5, versions: 20 })
  },
  "skill": (h) => closed(h, "GET", ""),
  "skill-file": async (h) => { for (const rest of ["/file?path=notes.md", "/file?path=SKILL.md&version=1"]) await closed(h, "GET", rest) },
  "skill-export": (h) => closed(h, "GET", "/export"),
  "skill-look": async (h) => {
    // It says which of the asking person's bots have one of that name, and nothing of anyone else's. Only Ana has this one.
    const { ana } = h.people, id = randomUUID(), look = file("x")
    await h.ok(ana.key, "POST", "/v1/skills", { id, bots: [ana.bot], ...look })
    for (const p of own(h)) assert.deepEqual((await h.ok(p.key, "POST", "/v1/skills/look", look)).look.taken, p === ana ? [ana.bot] : [])
    await h.ok(ana.key, "DELETE", `/v1/skills/${id}`)
    await signedOut(h, "POST", "/v1/skills/look", look)
  },
  "skill-add": async (h) => {
    const before = await all(h)
    await others(h, async (me, them) => { for (const bot of [them.bot, h.madeUp]) assert.deepEqual(await h.call(me.key, "POST", "/v1/skills", { id: randomUUID(), bots: [bot], ...file("x") }), { status: 404, body: { error: "not found" } }) })
    await signedOut(h, "POST", "/v1/skills", { id: randomUUID(), bots: [], ...file("x") })
    assert.equal(await all(h), before)
    // Another person's ID is as free as any other.
    const { ana, ben } = h.people
    await h.ok(ben.key, "POST", "/v1/skills", { id: ana.skill, bots: [], ...file("mine") })
    await h.ok(ben.key, "DELETE", `/v1/skills/${ana.skill}`)
    assert.equal(await all(h), before)
  },
  "skill-change": (h) => closed(h, "PUT", "", { was: 1, ...file("Something else") }),
  "skill-set": async (h) => {
    await closed(h, "PATCH", "", { off: true })
    await others(h, async (me, them) => h.same(me.key, "PATCH", `/v1/skills/${me.skill}`, `/v1/skills/${h.madeUp}`, { bots: [them.bot] }))
  },
  "skill-back": (h) => closed(h, "POST", "/back", { version: 1, was: 2 }),
  "skill-undo": async (h) => {
    await closed(h, "POST", "/undo", { version: 2 })
    for (const p of own(h)) assert.equal((await h.ok(p.key, "POST", `/v1/skills/${p.skill}/undo`, { version: 2 })).skill.version, 3) // nobody had done it for them
  },
  "skill-card": async (h) => {
    const cards = async () => JSON.stringify(await Promise.all(own(h).map((p) => h.ok(p.key, "GET", `/v1/chats/${p.botChat}/messages`)))), before = [await all(h), await cards()]
    for (const answer of ["done", "declined"]) {
      await others(h, (me, them) => h.same(me.key, "POST", `/v1/skill-cards/${them.skillCard}`, `/v1/skill-cards/${h.madeUp}`, { answer }))
      await signedOut(h, "POST", `/v1/skill-cards/${h.people.ana.skillCard}`, { answer })
    }
    assert.deepEqual([await all(h), await cards()], before)
    for (const p of own(h)) assert.equal((await h.ok(p.key, "POST", `/v1/skill-cards/${p.skillCard}`, { answer: "done" })).card.answer, "done")
  },
  "skill-remove": (h) => closed(h, "DELETE", ""),
}
