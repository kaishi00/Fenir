// A long text of one person, or of one bot, is nowhere for another, by its code or its address.
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import type { Long } from "../packages/server/src/long/store.ts"
import { app, type Device } from "../packages/server/test/app.ts"

test("another's page or file gives the same as one that doesn't exist", async (t) => {
  let long!: Long
  const a = await app(t, { tools: (l) => { long = l; return [l.tool] } }), ana = a.person("Ana", "owner"), ben = a.person("Ben"), address = "https://garden.invalid/"
  const all = [{ d: ana, bot: a.bot(ana, "Fern").id }, { d: ana, bot: a.bot(ana, "Moss").id }, { d: ben, bot: a.bot(ben, "Reed").id }]
  const saved = await Promise.all(all.map(async ({ d, bot }, i) => {
    const chat = await a.chat(d, bot), at = a.server.access(d.person, d.space), page = await long.save(at, { kind: "page", bot, chat, name: `Page ${i}`, ...(i ? {} : { address }), texts: [{ text: `Secret ${i} of a page` }] })
    return { d, chat, codes: [page.code, (await long.save(at, { kind: "file", bot, name: `File ${i}`, texts: [{ text: `Secret ${i} of a file` }] })).code] }
  }))
  async function read(d: Device, chat: string, input: object): Promise<string> { a.ai.next.push({ name: "read", input }); await a.send(d, chat, "Go on"); return (await a.answered(d, chat)).text }
  for (const [i, me] of saved.entries()) {
    const none = await read(me.d, me.chat, { what: "f-00000000" })
    for (const [k, them] of saved.entries()) for (const what of them.codes) for (const more of [{}, { piece: 1 }, { words: "secret" }]) {
      const got = await read(me.d, me.chat, { what, ...more })
      if (i === k) assert.match(got, new RegExp(`Secret ${i} of a`))
      else assert.equal(got, none)
    }
    // Its address is one like any other that nobody gave: it is looked for anew, and says nothing of who has read it.
    if (i) assert.equal(await read(me.d, me.chat, { what: address }), await read(me.d, me.chat, { what: "https://nobody-read-it.invalid/" }))
  }
  // Nor can anything be saved with another's bot or chat.
  const at = a.server.access(ben.person, ben.space)
  for (const o of [{ bot: all[0]!.bot }, { bot: all[2]!.bot, chat: saved[0]!.chat }]) await assert.rejects(long.save(at, { kind: "page", chat: saved[2]!.chat, name: "x", texts: [{ text: "x" }], ...o }))
})

test("only a test can let a bot open an address at home", () => {
  const packages = path.join(import.meta.dirname, "..", "packages")
  const gives = fs.globSync(["*/src/**/*.{ts,tsx}", "../scripts/**/*.ts"], { cwd: packages }).filter((f) => fs.readFileSync(path.join(packages, f), "utf8").includes("openAt")).map((f) => f.replaceAll("\\", "/"))
  assert.deepEqual(gives, ["server/src/http.ts"])
})
