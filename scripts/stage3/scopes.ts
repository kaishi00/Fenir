// Has a real model read made-up old conversations through Fenir's own reader, and says what it remembered of each and
// when it says that matters. It works in a copy of a data folder. Another request, which gets only the plain facts, writes
// requests to try those on. With --tries it then answers new messages with what it remembers, so that a person can read
// whether the answers keep to it. Usage: scopes.ts --dir <data folder> --account <part of its name> --model <part> --talks <file> --facts <file> --out <file> [--tries <file>] [--most <tokens>] [--again <times>]
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import fs from "node:fs"
import type http from "node:http"
import os from "node:os"
import path from "node:path"
import { parseArgs } from "node:util"
import type { Asker } from "../../packages/engine/src/types.ts"
import type { ModelRef } from "@fenir/protocol"
import { openChats } from "../../packages/server/src/chats.ts"
import { serve } from "../../packages/server/src/routes.ts"
import { openPeople } from "../../packages/server/src/people.ts"
import { openServer } from "../../packages/server/src/storage.ts"
import { signedIn } from "../../packages/server/test/session.ts"

export type Talk = { id: string; turns: string[] }
export type Read = { talk: string; round: number; state: string; memories: Record<string, unknown>[] }
/** New chats with the bot that read a talk, or with one that has these facts from the memory page. `before`: said first, with an answer that is made up. */
export type Try = { talk?: string; facts?: string[]; name: string; asks: { say: string; before?: [string, string] }[] }
export type Tried = { name: string; say: string; given: string[]; answer: string }
export async function scopes(o: { dir: string; owner: string; model: ModelRef; talks: Talk[]; asks: string[]; tries?: Try[]; most: number; again: number; standin?: Asker }) {
  const server = openServer(o.dir), people = openPeople(server)
  for (const p of people.all()) openChats(server).open(server.access(p.id, server.personalSpace(p.id))).exec("DELETE FROM chats")
  server.db.exec("DELETE FROM targets")
  server.changeSetting("meaning", "off")
  const web: http.Server = serve(server, { people, readEveryMs: 200, tools: () => [], ...(o.standin ? { standin: o.standin } : {}) })
  web.listen(0, "127.0.0.1")
  await once(web, "listening")
  const base = `http://127.0.0.1:${(web.address() as { port: number }).port}`, { secret } = signedIn(server, o.owner)
  const api = async (method: string, at: string, body?: unknown) => {
    const r = await fetch(base + at, { method, headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), all = await r.json() as any
    if (!r.ok) throw new Error(`${method} ${at}: ${r.status} ${JSON.stringify(all).slice(0, 200)}`)
    return all
  }
  const db = openChats(server).open(server.access(o.owner, server.personalSpace(o.owner)))
  const used = () => { const u = db.prepare("SELECT coalesce(sum(input), 0) AS i, coalesce(sum(output), 0) AS o FROM requests WHERE started >= ?").get(began)!; return Number(u.i) + Number(u.o) }
  const began = Date.now(), read: Read[] = [], wrote: string[] = [], tried: Tried[] = [], bots = new Map<string, string>()
  const makeBot = async (notices: boolean) => { const id = randomUUID(); await api("POST", "/v1/bots", { id, name: "Fenir", model: o.model, notices }); return id }
  try {
    for (const say of o.asks) {
      const bot = await makeBot(false), chat = randomUUID()
      await api("POST", "/v1/chats", { id: chat, bot })
      await api("POST", `/v1/chats/${chat}/messages`, { id: randomUUID(), text: say })
      for (const end = Date.now() + 600_000; Date.now() < end;) {
        const last = (await api("GET", `/v1/chats/${chat}/messages`)).messages.at(-1)
        if (last.from === "model" && last.state !== "writing") { wrote.push(`${last.state}: ${last.text}${last.problem ?? ""}`); break }
        await new Promise((go) => setTimeout(go, 250))
      }
    }
    for (let round = 1; round <= o.again; round++) for (const t of o.talks) {
      if (used() >= o.most) { read.push({ talk: t.id, round, state: "not tried: enough tokens used", memories: [] }); continue }
      const bot = await makeBot(true), chat = randomUUID(), at = Date.now() - 3600_000
      await api("POST", "/v1/chats", { id: chat, bot })
      const put = db.prepare("INSERT INTO messages (id, chat, n, created, day, text, sender, state) VALUES (?, ?, 0, ?, ?, ?, ?, ?)")
      for (const [i, x] of t.turns.entries()) put.run(randomUUID(), chat, at + i * 60_000, new Date(at).toISOString().slice(0, 10), x, i % 2 ? "model" : "person", i % 2 ? "done" : null)
      await api("POST", "/v1/chats", { id: randomUUID(), bot }) // another chat has the one before read at once
      const state = db.prepare("SELECT state FROM requests WHERE bot = ? AND purpose = 'notice' ORDER BY rowid DESC LIMIT 1"), waits = db.prepare("SELECT 1 FROM messages m JOIN chats c ON c.id = m.chat WHERE c.id = ? AND m.sender = 'person' AND m.created > c.noticed")
      for (const end = Date.now() + 300_000; Date.now() < end && waits.get(chat);) await new Promise((go) => setTimeout(go, 100))
      await api("PATCH", `/v1/bots/${bot}`, { notices: false })
      const memories = db.prepare("SELECT text, quote, basis, applies, matters, serious FROM memories WHERE bot = ? ORDER BY nr").all(bot).map((r) => ({ ...r }))
      read.push({ talk: t.id, round, state: String(state.get(bot)?.state ?? "never asked"), memories })
      console.log(`${t.id} (${round}): ${memories.length} remembered, ${memories.filter((m) => m.matters).length} with when they matter, ${used()} tokens so far`)
      bots.set(t.id, bot)
    }
    if (o.tries?.length) {
      await api("PUT", "/v1/meaning", { on: true })
      for (const end = Date.now() + 600_000; ;) {
        const s = await api("GET", "/v1/meaning")
        if (s.ready) break
        if (s.problem || Date.now() > end) throw new Error(`Search by meaning didn't start: ${s.problem ?? "it took more than ten minutes"}`)
        await new Promise((go) => setTimeout(go, 500))
      }
    }
    for (const t of o.tries ?? []) {
      const bot = (t.talk && bots.get(t.talk)) || await makeBot(false)
      for (const text of t.facts ?? []) await api("POST", `/v1/bots/${bot}/memory`, { id: randomUUID(), text })
      const waits = db.prepare("SELECT 1 FROM memories WHERE bot = ? AND replaced_by IS NULL AND (matters IS NULL OR nr NOT IN (SELECT nr FROM meanings))")
      for (const end = Date.now() + 180_000; Date.now() < end && waits.get(bot);) await new Promise((go) => setTimeout(go, 100))
      if (t.facts) read.push({ talk: t.name, round: 1, state: waits.get(bot) ? "not ready" : "done", memories: db.prepare("SELECT text, matters, serious FROM memories WHERE bot = ? ORDER BY nr").all(bot).map((r) => ({ ...r })) })
      for (const { say, before } of t.asks) {
        if (used() >= o.most) { tried.push({ name: t.name, say, given: [], answer: "not tried: enough tokens used" }); continue }
        const chat = randomUUID(), id = randomUUID()
        await api("POST", "/v1/chats", { id: chat, bot })
        for (const [i, x] of (before ?? []).entries()) db.prepare("INSERT INTO messages (id, chat, n, created, day, text, sender, state) VALUES (?, ?, 0, ?, ?, ?, ?, ?)").run(randomUUID(), chat, Date.now() - 60_000 + i, new Date().toISOString().slice(0, 10), x, i % 2 ? "model" : "person", i % 2 ? "done" : null)
        await api("POST", `/v1/chats/${chat}/messages`, { id, text: say })
        for (const end = Date.now() + 600_000; Date.now() < end;) {
          const last = (await api("GET", `/v1/chats/${chat}/messages`)).messages.at(-1)
          if (last.from === "model" && last.state !== "writing") { tried.push({ name: t.name, say, given: db.prepare("SELECT text FROM given WHERE message = ? ORDER BY nr").all(id).map((r) => String(r.text)), answer: `${last.state}: ${last.text}${last.problem ?? ""}` }); break }
          await new Promise((go) => setTimeout(go, 250))
        }
        console.log(`${t.name}: ${tried.length} answers, ${used()} tokens so far`)
      }
    }
    return { model: o.model.model, tokens: used(), read, wrote, tried }
  } finally { web.closeAllConnections(); await new Promise((r) => web.close(r)); server.close() }
}

if (import.meta.main) {
  const { values: v } = parseArgs({ options: { dir: { type: "string" }, account: { type: "string" }, model: { type: "string" }, talks: { type: "string" }, asks: { type: "string" }, tries: { type: "string" }, out: { type: "string" }, most: { type: "string", default: "50000" }, again: { type: "string", default: "1" } } })
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fenir-scopes-")), like = (name: string, part: string) => name.toLowerCase().includes(part.toLowerCase())
  try {
    fs.cpSync(v.dir!, dir, { recursive: true })
    const server = openServer(dir), found = openPeople(server).all().flatMap((p) => (openChats(server).open(server.access(p.id, server.personalSpace(p.id))).prepare("SELECT a.id, a.name, l.models FROM accounts a JOIN lists l ON l.account = a.id").all() as { id: string; name: string; models: string }[]).filter((x) => like(x.name, v.account!)).map((a) => ({ owner: p.id, a })))
    server.close()
    const one = found[0], m = one && (JSON.parse(one.a.models) as { id: string; name: string }[]).find((m) => like(`${m.name} ${m.id}`, v.model!))
    if (!m) throw new Error("There is no such account or model here")
    const out = await scopes({ dir, owner: one!.owner, model: { account: one!.a.id, model: m.id }, talks: JSON.parse(fs.readFileSync(v.talks!, "utf8")), asks: v.asks ? JSON.parse(fs.readFileSync(v.asks, "utf8")) : [], tries: v.tries ? JSON.parse(fs.readFileSync(v.tries, "utf8")) : [], most: Number(v.most), again: Number(v.again) })
    fs.writeFileSync(v.out!, JSON.stringify(out, null, 1))
    console.log(`${out.tokens} tokens, ${v.out}`)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}
