// What the tests with a real model have in common: a server on a copy of a data
// folder, a person who talks to bots there, what that used, and when it has to stop.
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import fs from "node:fs"
import type http from "node:http"
import type { AddressInfo } from "node:net"
import os from "node:os"
import path from "node:path"
import type { Did, ModelRef } from "@fenir/protocol"
import type { Asker } from "../../packages/engine/src/types.ts"
import { openChats } from "../../packages/server/src/chats.ts"
import { openPeople } from "../../packages/server/src/people.ts"
import { serve } from "../../packages/server/src/routes.ts"
import { openServer, type Db, type Server } from "../../packages/server/src/storage.ts"
import { signedIn } from "../../packages/server/test/session.ts"

export type Person = { id: string; secret: string }
/** `cached`: null if the provider didn't say it for all. */
export type Used = { input: number; output: number; cached: number | null }
/** `message`: the person's. `last`: the answer to it. `firstMs`: until its first word was there. */
export type Said = { chat: string; message: string; last: string; text: string; did: Did[]; firstMs: number }
export type Options = {
  dir: string; standin?: Asker
  /** It stops before the next question once this many tokens were used. */
  most: number
  together?: number
  tell?(line: string): void
}
class Enough extends Error {}
/** How long it waits, in milliseconds, before it asks again after a provider said that this was too often. */
const waits = [10_000, 20_000, 40_000, 60_000, 90_000]

/** `people`: those whose requests count, asked for each time. */
export function openTrial(o: Options, people: () => Person[]) {
  const tell = o.tell ?? (() => {}), failed: string[] = []
  let server!: Server, web!: http.Server, base = "", stopped = false, before: Used = { input: 0, output: 0, cached: 0 }

  // In the copy, no old chat gets read for a summary, and no device gets a notification.
  server = openServer(o.dir)
  for (const p of openPeople(server).all()) openChats(server).open(server.access(p.id, server.personalSpace(p.id))).exec("DELETE FROM chats")
  server.db.exec("DELETE FROM targets")
  server.changeSetting("meaning", "off") // it is asked by words alone first
  server.close()

  const db = (p: Person): Db => server.space(server.access(p.id, server.personalSpace(p.id)))
  const all = (): Used => people().map((p) => db(p).prepare("SELECT total(coalesce(input, estimate)) AS input, total(output) AS output, CASE WHEN count(*) = count(cached) THEN total(cached) END AS cached FROM requests").get() as Used)
    .reduce((x, y) => ({ input: x.input + y.input, output: x.output + y.output, cached: x.cached === null || y.cached === null ? null : x.cached + y.cached }))
  /** Since `begin`. */
  const used = (): Used => { const end = all(); return { input: end.input - before.input, output: end.output - before.output, cached: end.cached === null || before.cached === null ? null : end.cached - before.cached } }
  async function api(p: Person, method: string, at: string, body?: unknown): Promise<any> {
    const r = await fetch(base + at, { method, headers: { connection: "close", authorization: `Bearer ${p.secret}` }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    const said = await r.json() as any
    if (!r.ok) throw new Error(`${method} ${at.replace(/[\w-]{36}/g, "…")}: ${said.error ?? r.status}`)
    return said
  }

  return {
    db, api, used, failed, tell,
    get server() { return server },
    get stopped() { return stopped },
    begin(): void { before = all() },
    async start(more: Parameters<typeof serve>[1] = {}): Promise<void> {
      server = openServer(o.dir)
      web = serve(server, { people: openPeople(server), ...(o.standin ? { standin: o.standin } : {}), ...more })
      web.listen(0, "127.0.0.1")
      await once(web, "listening")
      base = `http://127.0.0.1:${(web.address() as AddressInfo).port}`
    },
    async stop(): Promise<void> {
      const closed = once(web, "close")
      web.close()
      web.closeAllConnections()
      await closed
      server.close()
    },
    enter: (id: string): Person => ({ id, secret: signedIn(server, id).secret }),
    /** Until something is so, ten minutes at most. */
    async until(what: string, so: () => boolean | Promise<boolean>): Promise<void> {
      for (const end = Date.now() + 600_000; !await so();) {
        if (Date.now() > end) throw new Error(`${what} took more than ten minutes`)
        await new Promise((go) => setTimeout(go, o.standin ? 5 : 250))
      }
    },
    /** Says something, in a session of its own unless there is one, and waits for the answer. `enough`: when what is there of it says all that the test wants to know, so that the rest isn't written. `skills`: those that the person picks for it. */
    async say(p: Person, bot: string, text: string, chat: string = randomUUID(), enough: (text: string) => boolean = () => false, skills: string[] = []): Promise<Said> {
      const spent = used()
      if (spent.input + spent.output >= o.most) { stopped = true; throw new Enough() }
      const message = randomUUID()
      if (!db(p).prepare("SELECT 1 FROM chats WHERE id = ?").get(chat)) await api(p, "POST", "/v1/chats", { id: chat, bot })
      let tries = 0, asked = Date.now(), first: number | undefined, cut = false
      await api(p, "POST", `/v1/chats/${chat}/messages`, { id: message, text, ...(skills.length ? { skills } : {}) })
      const did: Did[] = [] // an answer that ended early can have done something too
      for (const end = Date.now() + 600_000; ;) {
        const last = (await api(p, "GET", `/v1/chats/${chat}/messages`)).messages.at(-1)
        if (last.from === "model" && last.text) first ??= Date.now()
        if (last.from === "model" && last.state === "writing" && !cut && enough(last.text)) {
          cut = true
          await api(p, "POST", `/v1/chats/${chat}/stop`, { message: last.id }).catch(() => {}) // it can have ended just now
          continue
        }
        if (last.from === "model" && last.state !== "writing") {
          if (last.state !== "done" && /\b429\b|rate limit/i.test(last.problem ?? "") && tries < waits.length && Date.now() + waits[tries]! < end) { // nothing was answered, so asking again repeats nothing
            did.push(...last.did ?? [])
            await new Promise((go) => setTimeout(go, (o.standin ? 0.001 : 1) * waits[tries++]!))
            asked = Date.now()
            first = undefined
            await api(p, "POST", `/v1/chats/${chat}/again`, { message: last.id })
            continue
          }
          if (last.state !== "done" && !(cut && last.state === "stopped")) throw new Error(`An answer ended as ${last.state}: ${last.problem ?? ""}`)
          return { chat, message, last: last.id, text: last.text, did: [...did, ...last.did ?? []], firstMs: (first ?? Date.now()) - asked }
        }
        if (Date.now() > end) throw new Error("An answer took more than ten minutes")
        await new Promise((go) => setTimeout(go, o.standin ? 5 : first === undefined ? 50 : 250))
      }
    },
    /** Takes back what an answer saved and forgot, and deletes its chat, so that the next one finds nothing of this. */
    async undone(p: Person, bot: string, { chat, did }: Pick<Said, "chat" | "did">): Promise<void> {
      for (const d of did.toReversed()) {
        if (d.kind === "remembered") await api(p, "POST", `/v1/bots/${bot}/memory/${d.memory}/undo`)
        if (d.kind === "forgot") await api(p, "POST", `/v1/bots/${bot}/forgets/${d.forget}/undo`)
        if (d.kind === "skill" && d.version !== null && d.what !== "used") await api(p, "POST", `/v1/skills/${d.skill}/undo`, { version: d.version })
      }
      await api(p, "DELETE", `/v1/chats/${chat}`)
    },
    /** Does something with each, a few at a time. One that fails is said, and counts as an error of its own. `enough`: when the rest needn't be tried. */
    async each<T>(list: T[], name: (x: T) => string, f: (x: T) => Promise<void>, enough = () => false): Promise<void> {
      const left = [...list]
      await Promise.all(Array.from({ length: o.together ?? 4 }, async () => {
        for (let x; !stopped && !enough() && (x = left.shift()) !== undefined;) {
          try { await f(x) } catch (e) { if (!(e instanceof Enough)) { failed.push(name(x)); tell(`${name(x)} couldn't be tried: ${(e as Error).message}`) } }
        }
      }))
    },
  }
}
export type Trial = ReturnType<typeof openTrial>

/** Copies a data folder, finds the account and the model there by a part of their names, and deletes the copy at the end. */
export async function onCopy(from: string, account: string, model: string | undefined, f: (dir: string, owner: string, model: ModelRef, name: string) => Promise<void>): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fenir-measure-"))
  try {
    fs.cpSync(from, dir, { recursive: true })
    const server = openServer(dir), like = (name: string, part: string) => name.toLowerCase().includes(part.toLowerCase())
    let owner: string, ref: ModelRef, name: string
    try {
      const [one] = openPeople(server).all().flatMap((p) => {
        const a = server.access(p.id, server.personalSpace(p.id))
        return (openChats(server).open(a).prepare("SELECT a.id, a.name, l.models FROM accounts a JOIN lists l ON l.account = a.id").all() as { id: string; name: string; models: string }[]).filter((x) => like(x.name, account)).map((x) => ({ p, a: x }))
      })
      if (!one) throw new Error(`No account here is called ${account}`)
      const all = JSON.parse(one.a.models) as { id: string; name: string }[], m = all.find((m) => !model || like(`${m.name} ${m.id}`, model))
      if (!m) throw new Error(`${one.a.name} has no model called ${model}. It has: ${all.map((m) => m.name).join(", ")}`)
      ;[owner, ref, name] = [one.p.id, { account: one.a.id, model: m.id }, `${m.name} at ${one.a.name}`]
    } finally { server.close() }
    await f(dir, owner, ref, name)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}
/** What was used, for a report. */
export const spent = (u: Used): string => `${Math.round(u.input + u.output).toLocaleString("en")} tokens, ${u.cached === null ? "how many of them were cached isn't known" : `${Math.round(u.cached).toLocaleString("en")} of them cached`}.`
