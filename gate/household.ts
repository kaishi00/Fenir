// A household with a marker in everything that belongs to one person. For each
// route, cases/ holds the ways someone else could try to get at it.
import assert from "node:assert/strict"
import { once } from "node:events"
import { randomBytes, randomUUID } from "node:crypto"
import path from "node:path"
import type { AddressInfo } from "node:net"
import type { TestContext } from "node:test"
import { provider } from "../e2e/provider.ts"
import type { Report, SyncResponse } from "@fenir/protocol"
import { folder, until } from "../packages/runner/test/helpers.ts"
import { openChats } from "../packages/server/src/chats.ts"
import { openClaude } from "../packages/server/src/claude.ts"
import { openAsks } from "../packages/server/src/memory/asks.ts"
import { openBoundary } from "../packages/server/src/memory/boundary.ts"
import { openMemory } from "../packages/server/src/memory/store.ts"
import { openPeople } from "../packages/server/src/people.ts"
import { openPairing } from "../packages/server/src/pairing.ts"
import { openRunnerAsks } from "../packages/server/src/runner-asks.ts"
import { openAwake } from "../packages/server/src/awake.ts"
import { openKeeper } from "../packages/server/src/newer/keeper.ts"
import { openProfile } from "../packages/server/src/profile.ts"
import { serve } from "../packages/server/src/routes.ts"
import { add } from "../packages/server/src/reader/summaries.ts"
import { openServer, transaction, type Role } from "../packages/server/src/storage.ts"
import { follow, model as standinModel } from "../packages/server/test/app.ts"
import { carrier } from "../packages/server/test/carrier.ts"
import { openai, streams } from "../packages/server/test/openai.ts"
import { signedIn } from "../packages/server/test/session.ts"
import { standin } from "../packages/server/test/standin.ts"
import { meaningStandIn } from "../packages/server/test/meaning.ts"
import { services } from "../packages/server/test/search-services.ts"
import * as away from "./cases/away.ts"
import * as bots from "./cases/bots.ts"
import * as admin from "./cases/admin.ts"
import * as browser from "./cases/browser.ts"
import * as chats from "./cases/chats.ts"
import * as chatgpt from "./cases/chatgpt.ts"
import * as claude from "./cases/claude.ts"
import * as code from "./cases/code.ts"
import * as commands from "./cases/commands.ts"
import * as follows from "./cases/follows.ts"
import * as files from "./cases/files.ts"
import * as events from "./cases/events.ts"
import * as grok from "./cases/grok.ts"
import * as handing from "./cases/handing.ts"
import * as machines from "./cases/machines.ts"
import * as memory from "./cases/memory.ts"
import * as models from "./cases/models.ts"
import * as awake from "./cases/awake.ts"
import * as welcome from "./cases/welcome.ts"
import * as newer from "./cases/newer.ts"
import * as notices from "./cases/notices.ts"
import * as people from "./cases/people.ts"
import * as runners from "./cases/runners.ts"
import * as schedules from "./cases/schedules.ts"
import * as tasks from "./cases/tasks.ts"
import * as skills from "./cases/skills.ts"
import * as tokens from "./cases/tokens.ts"
import * as web from "./cases/web.ts"

export type Marker = { owner: string; where: string; text: string }
export type Captured = { person: string; from: string; text: string }
export type Reply = { status: number; body: any }
export type Person = {
  name: string; role: Role; id: string; space: string
  /** A signed-in device: its secret, and its id. */
  key: string; session: string
  runner: string; secret: string; code: string
  /** One that has finished, and one that is running. */
  done: string; running: string
  /** A bot, and a session with it. That and its Bot Chat each have a question and its answer. */
  bot: string; botChat: string; chat: string
  /** Something that the bot suggested, which they haven't answered. */
  suggestion: string
  /** A card about something to remember, which they haven't answered either. */
  ask: string
  /** What it asked before it did it, which they haven't answered. It may always run `ls`. */
  approval: string
  /** Something that bot remembers. */
  memory: string
  /** A file that is in their session, and one that is still on its way. */
  file: string; arriving: string
  /** Something that bot knows how to do, in two versions. */
  skill: string
  /** A repository that their tasks can work in. */
  repository: string
  /** What a bot of theirs wants to save as a skill, which waits for their answer. */
  skillCard: string
  /** Another machine, only the owner's. */
  machine?: string
  /** What Claude Code saved for them. Gia has nothing. */
  claude?: string
}
export type Household = Awaited<ReturnType<typeof household>>
/** By the route's name. */
export type Cases = Record<string, (h: Household) => Promise<void>>

const areas = () => [runners, newer, awake, welcome, people, commands, chats, tasks, code, machines, schedules, events, follows, files, bots, handing, admin, browser, memory, skills, notices, tokens, models, web, away, claude, grok, chatgpt] // the last three sign people out of their plans
const madeUp = "00000000-0000-4000-8000-000000000000"

export async function household(t: TestContext) {
  const logs: string[] = []
  for (const kind of ["log", "error", "warn", "info"] as const) t.mock.method(console, kind, (...x: unknown[]) => { logs.push(x.join(" ")) })

  // ChatGPT says back what it was asked, so that an answer holds a marker as well.
  const ai = openai(t, { model: (body) => streams([`You said: ${body.input.findLast((i: any) => i.role === "user").content.map((c: any) => c.text).join("")}`]) })
  const canned = standin(), home = await provider()
  t.after(() => home.close())
  const server = openServer(path.join(folder(t), "server"))
  // Nothing here cuts the power, and waiting for the disk after every step took much of the gate's time.
  const quick = (db: { exec(sql: string): void }) => db.exec("PRAGMA synchronous = OFF")
  quick(server.db)
  // Claude Code's stand-in, which says whose sign-in it was given.
  const claude = [process.execPath, path.join(import.meta.dirname, "..", "packages", "server", "test", "claude-stand-in.ts"), path.join(folder(t), "claude.log")]
  /** What each person's devices were told, by the name in their address. */
  const told: Captured[] = [], post = carrier((s) => { told.push({ person: s.to.slice(3), from: "a notification", text: JSON.stringify(s.told) }); return "handed-over" })
  // The computers here report once and not all the time, so none counts as gone while a slow run lasts.
  const keeper = openKeeper(server, { than: { version: "0.1.0", system: "none" }, looks: false, folder: folder(t), install: () => {} })
  t.after(() => keeper.close())
  const stays = openAwake(server, { does: { file: process.execPath, args: ["-e", "setInterval(() => {}, 1000)"] } })
  t.after(() => stays.close())
  const searching = await services(t), house = openPeople(server), runnerAsks = openRunnerAsks(server), web = serve(server, { goneAfterMs: 3_600_000, log: { async *read() { yield [...logs] }, gone: () => false }, people: house, runnerAsks, standin: canned, providers: home.providers, claude, transports: [post], settleMs: 50, meaning: await meaningStandIn(t), parallelAt: searching.parallelAt, openAt: { address: "127.0.0.1", port: Number(new URL(searching.base).port) }, newer: keeper, awake: stays })
  web.listen(0, "127.0.0.1")
  await once(web, "listening")
  t.after(() => { web.closeAllConnections(); web.close(); server.close() })
  const base = `http://127.0.0.1:${(web.address() as AddressInfo).port}`

  const markers: Marker[] = []
  const mark = (owner: string, where: string) => {
    const text = `mark/+${randomBytes(9).toString("hex").replace(/\d/g, (d) => "ghijklmnop"[Number(d)]!)}` // without digits, since some of those would be a card number, which no bot remembers
    markers.push({ owner, where, text })
    return text
  }

  /** Every answer the server gave, and whose key, secret or code asked for it. */
  const answers: Captured[] = []
  const who = new Map<string, string>()
  async function call(as: string | undefined, method: string, at: string, body?: unknown, signal?: AbortSignal): Promise<Reply> { // bytes go as they are
    const res = await fetch(base + at, {
      method, ...(signal ? { signal } : {}), headers: { connection: "close", ...(as ? { authorization: `Bearer ${as}` } : {}) }, ...(body === undefined ? {} : { body: body instanceof Buffer ? new Uint8Array(body) : JSON.stringify(body) }),
    })
    const text = await res.text()
    // A pairing code stands for the person it was made for.
    const person = who.get(as ?? "") ?? who.get((body as { code?: string } | undefined)?.code ?? "") ?? "nobody"
    answers.push({ person, from: at, text: `${JSON.stringify([...res.headers])} ${text}` })
    return { status: res.status, body: res.headers.get("content-type") === "application/json" ? JSON.parse(text) : text } // a file comes as it is
  }
  async function ok(as: string | undefined, method: string, at: string, body?: unknown): Promise<any> {
    const r = await call(as, method, at, body)
    assert.equal(r.status, 200, `${method} ${at}: ${JSON.stringify(r.body)}`)
    return r.body
  }

  let n = 0
  async function sync(p: Person, reports: Report[]): Promise<SyncResponse> {
    const body = await ok(p.secret, "POST", "/v1/runner/sync", { protocol: 1, record: { id: `record-${p.name}`, changes: 1 }, turn: { start: "t", n: n++ }, reports })
    return body
  }
  const command = (runner: string, text: string) => ({ runner, job: "j1", command: text, shell: "bash", level: "contained", hosts: [], timeoutMs: 60_000 })
  /** Queues a command, runs it on that person's runner and leaves it running or settled. */
  async function run(who: Person, on: Person, space: string, owner: string, finish: boolean): Promise<string> {
    const { id } = await ok(who.key, "POST", `/v1/spaces/${space}/commands`, command(on.runner, `echo ${mark(owner, "command")}`))
    const sent = await sync(on, open.get(on.name) ?? [])
    assert.deepEqual(sent.run.map((c) => c.id), [id])
    const report: Report = finish
      ? { id, space, state: "settled", outcome: { kind: "ended", exitCode: 0 }, output: { bytes: 9, head: mark(owner, "output"), tail: mark(owner, "end of the output") } }
      : { id, space, state: "running" }
    if (!finish) open.set(on.name, [...(open.get(on.name) ?? []), report])
    await sync(on, [...(open.get(on.name) ?? []), ...(finish ? [report] : []), { id: madeUp, space: "nowhere", state: "running" }]) // the last one so that it answers at once
    return id
  }
  const open = new Map<string, Report[]>()
  /** Waits for the answer to be done. One that ended any other way says how, and one that doesn't come says where it is. */
  async function answered(as: string, chat: string): Promise<void> {
    let last: any
    await until("the answer", async () => {
      last = (await ok(as, "GET", `/v1/chats/${chat}/messages`)).messages.at(-1)
      return last.from === "model" && last.state !== "writing"
    }).catch((e) => { throw new Error(`${e.message}. Last seen: ${JSON.stringify(last)}`) })
    if (last.state !== "done") throw new Error(`The answer is ${last.state}: ${last.problem}`)
  }

  /** Signs a person in on another device, which they use from then on. */
  function again(p: Person): void {
    const { id, secret } = signedIn(server, p.id, mark(p.name, "device's name"))
    Object.assign(p, { session: id, key: secret })
    who.set(secret, p.name)
    markers.push({ owner: p.name, where: "session's secret", text: secret })
  }
  async function person(name: string, role: Role): Promise<Person> {
    const id = server.addPerson(name, role)
    const p = { name, role, id, space: server.personalSpace(id) } as Person
    quick(server.space(server.access(id, p.space)))
    again(p)
    const { code } = await ok(p.key, "POST", "/v1/runners/code")
    who.set(code, name)
    const pair = await ok(undefined, "POST", "/v1/pair", { code, name: mark(name, "computer's name"), platform: "linux" })
    Object.assign(p, pair)
    who.set(p.secret, name)
    p.code = (await ok(p.key, "POST", "/v1/runners/code")).code
    who.set(p.code, name)
    for (const [where, text] of [["runner's secret", p.secret], ["pairing code", p.code]] as const) markers.push({ owner: name, where, text })
    return p
  }
  const people = { ana: await person("ana", "owner"), ben: await person("ben", "member"), gia: await person("gia", "guest") }
  for (const p of Object.values(people)) {
    p.done = await run(p, p, p.space, p.name, true)
    p.running = await run(p, p, p.space, p.name, false)
  }
  const { runner: local, secret: localSecret } = openPairing(server).local(people.ana.id, mark("ana", "Fenir's own computer"), "linux")
  // The one that works for Ben and Gia there, started by the system, so its secret was handed to it.
  const sharedSecret = openPairing(server).handOver("household"), { runner: shared } = openPairing(server).local(people.ana.id, "Fenir's own computer", "linux", "household")
  // Both are running. One that never asked for work isn't kept connected.
  server.db.prepare("UPDATE runners SET seen = ? WHERE id IN (?, ?)").run(Date.now(), local, shared)
  // Ana lets others use ChatGPT plans of their own. She and Ben are signed in to theirs, and Gia
  // isn't. The tokens end far in the future, so nothing asks to renew them.
  await ok(people.ana.key, "PUT", "/v1/chatgpt/others", { on: true })
  for (const p of [people.ana, people.ben]) {
    const signIn = JSON.stringify({ type: "oauth", access: mark(p.name, "ChatGPT token"), refresh: mark(p.name, "ChatGPT renewal token"), expires: Date.now() + 1e10, clientId: "c" })
    server.space(server.access(p.id, p.space)).prepare("INSERT INTO sign_ins (provider, sealed) VALUES ('openai', ?)").run(server.secrets.seal(signIn, `sign-in/${p.space}/openai`))
  }
  // The same for Grok plans, which others may use from the start.
  for (const p of [people.ana, people.ben]) {
    const signIn = JSON.stringify({ type: "oauth", access: mark(p.name, "Grok token"), refresh: mark(p.name, "Grok renewal token"), expires: Date.now() + 1e10 })
    server.space(server.access(p.id, p.space)).prepare("INSERT INTO sign_ins (provider, sealed) VALUES ('xai', ?)").run(server.secrets.seal(signIn, `sign-in/${p.space}/xai`))
  }
  // The same for Claude plans.
  await ok(people.ana.key, "PUT", "/v1/claude/plans", { on: true })
  for (const p of [people.ana, people.ben]) {
    const plan = openClaude(server, claude), a = server.access(p.id, p.space)
    assert.ok(await plan.signIn(a))
    // Asked at once, and not read from where it should be, so that a sign-in kept in the wrong place gets as far as the routes.
    p.claude = (await plan.ask(a, { model: "sonnet", system: "", messages: [{ from: "person", text: "who" }], tools: [], signal: AbortSignal.timeout(20_000), write() {}, heard() {} }) as { text: string }).text
    markers.push({ owner: p.name, where: "Claude sign-in", text: p.claude })
  }
  // Bots may search the web, with a key of Ana's.
  await ok(people.ana.key, "PUT", "/v1/web", { on: true, key: mark("ana", "key for searching") })
  // Ana has a model service at home, with a name, a key and a model of her own.
  // Ben has a key of his own at a provider.
  home.models = [{ id: mark("ana", "address's model") }]
  const address = (await ok(people.ana.key, "POST", "/v1/accounts", { id: randomUUID(), kind: "address", address: home.address, name: mark("ana", "address's name"), key: mark("ana", "address's key") })).account.id as string
  // And a second one that she shares with everyone. The others know its name, and nothing else of it.
  const family = randomUUID()
  await ok(people.ana.key, "POST", "/v1/accounts", { id: family, kind: "address", address: home.address, name: "Family", models: ["small"], key: mark("ana", "shared address's key") })
  await ok(people.ana.key, "PUT", `/v1/accounts/${family}/share`, { on: true, limits: [{ person: people.gia.id, tokens: 1_000_000, days: 30 }] })
  const key = (await ok(people.ben.key, "POST", "/v1/accounts", { id: randomUUID(), kind: "key", provider: "openai", name: mark("ben", "key's name"), key: mark("ben", "key") })).account.id as string
  // A project that Ana and Ben are in.
  const project = server.addProject("Garden", [people.ana.id, people.ben.id])

  /** Each one's place in the updates from before there was anything in them. */
  const places = new Map<string, string>()
  for (const p of Object.values(people)) {
    const f = follow(base, { person: p.id, space: p.space, session: p.session, secret: p.key })
    await f.has("start")
    places.set(p.name, f.place!)
    await f.cut()
  }
  // A bot, its Bot Chat and a session, with a marker in every name, title, question and answer.
  for (const p of Object.values(people)) {
    const texts = () => ({ personality: mark(p.name, "bot's personality"), instructions: mark(p.name, "bot's instructions") }), a = server.access(p.id, p.space), mine = openChats(server)
    const { bot } = await ok(p.key, "POST", "/v1/bots", { id: randomUUID(), name: mark(p.name, "bot's name"), ...texts() })
    Object.assign(p, { bot: bot.id, botChat: bot.chat, chat: randomUUID() })
    await ok(p.key, "PATCH", `/v1/bots/${p.bot}`, texts()) // the ones before are older versions now
    for (const where of ["older profile", "profile"]) await ok(p.key, "PUT", "/v1/profile", { text: mark(p.name, where) })
    p.suggestion = openProfile(mine, () => {}).suggest(a, bot.chat, { to: "profile", line: mark(p.name, "suggestion") }).id!
    // A card is about an answer, so there has to be one. This one says nothing.
    const answer = randomUUID(), card = openAsks(openBoundary(openMemory(server, mine), mine, () => {}), mine)
    mine.open(a).prepare("INSERT INTO messages (id, chat, n, created, text, sender, account, model, state) VALUES (?, ?, 0, 1, '', 'model', 'stand-in', 'stand-in', 'done')").run(answer, bot.chat)
    p.ask = (await card.ask(a, answer, { what: "remember", text: mark(p.name, "card") }, new AbortController().signal)).id!
    mine.open(a).prepare("UPDATE messages SET did = ? WHERE id = ?").run(JSON.stringify([{ kind: "asks", id: p.ask }, { kind: "approval", id: p.approval = randomUUID() }, { kind: "web", id: answer }]), answer)
    mine.open(a).prepare("INSERT INTO approvals (id, message, of, value, title, may) VALUES (?, ?, 'command', ?, ?, '[\"chat\",\"always\"]')").run(p.approval, answer, `${p.name}.test`, mark(p.name, "question"))
    mine.open(a).prepare("INSERT INTO allowed (bot, of, value, title, at) VALUES (?, 'command', 'ls', ?, 1)").run(p.bot, mark(p.name, "permission"))
    // It also searched and read a page.
    for (const kind of ["search", "page"]) mine.open(a).prepare("INSERT INTO web (message, kind, text, address, done, at) VALUES (?, ?, ?, ?, 1, 1)").run(answer, kind, mark(p.name, `words of a ${kind}`), kind === "page" ? `https://example.org/${mark(p.name, "address of a page")}` : null)
    await ok(p.key, "PATCH", `/v1/bots/${p.bot}`, { model: p.name === "gia" ? standinModel : { account: "chatgpt", model: "gpt-5.4" } })
    await ok(p.key, "POST", "/v1/chats", { id: p.chat, bot: p.bot, title: mark(p.name, "chat's title") })
    p.memory = (await ok(p.key, "POST", `/v1/bots/${p.bot}/memory`, { id: randomUUID(), text: `Marker: ${mark(p.name, "memory")}` })).memory.id
    p.repository = randomUUID()
    mine.open(a).prepare("INSERT INTO repositories (id, name, address, base, remote, setup, sites, files, created) VALUES (?, ?, ?, 'main', ?, ?, '[]', ?, 1)")
      .run(p.repository, mark(p.name, "repository's name"), `https://example.org/${mark(p.name, "repository's address")}`, `https://example.org/${mark(p.name, "where a repository is from")}`, `echo ${mark(p.name, "set-up command")}`, JSON.stringify([mark(p.name, "file to copy")]))
    if (p.name === "ana") mine.open(a).prepare("INSERT INTO machines (id, name, host, user, key, plain, system, created) VALUES (?, ?, ?, ?, ?, 0, ?, 1)")
      .run(p.machine = randomUUID(), mark(p.name, "machine's name"), `${mark(p.name, "machine's address")}.example`, mark(p.name, "name on a machine"), `ssh-ed25519 ${mark(p.name, "machine's key")}`, mark(p.name, "machine's system"))
    p.skill = randomUUID()
    const skill = () => [["SKILL.md", `---\nname: ${named}\ndescription: ${mark(p.name, "skill's description")}\n---\n${mark(p.name, "skill's text")}`], ["notes.md", mark(p.name, "skill's file")]].map(([path, text]) => ({ path, data: Buffer.from(text!).toString("base64") })), named = mark(p.name, "skill's name")
    await ok(p.key, "POST", "/v1/skills", { id: p.skill, bots: [p.bot], files: skill() })
    await ok(p.key, "PUT", `/v1/skills/${p.skill}`, { was: 1, files: skill() })
    // As if they had agreed to one that their bot suggested, and not answered another.
    p.skillCard = randomUUID()
    const save = mine.open(a).prepare("INSERT INTO skill_saves (id, message, skill, made, version, wanted) VALUES (?, ?, ?, ?, ?, ?)"), saved = randomUUID()
    save.run(saved, answer, p.skill, 0, 2, null)
    save.run(p.skillCard, answer, randomUUID(), 1, null, JSON.stringify({ name: "wanted", description: mark(p.name, "skill card"), text: "Do it" }))
    mine.open(a).prepare("UPDATE messages SET did = ? WHERE id = ?").run(JSON.stringify([{ kind: "asks", id: p.ask }, { kind: "skill", id: p.skill }, { kind: "skill-card", id: saved }, { kind: "skill-card", id: p.skillCard }]), answer)
    for (const chat of [p.botChat, p.chat]) {
      await ok(p.key, "POST", `/v1/chats/${chat}/messages`, { id: randomUUID(), text: `say ${mark(p.name, "message")}` })
      await answered(p.key, chat)
    }
  }

  // A file in each session, with a marker in its name and in its text, and one of which only the beginning came.
  for (const p of Object.values(people)) {
    Object.assign(p, { file: randomUUID(), arriving: randomUUID() })
    const content = Buffer.from(`The file says ${mark(p.name, "file's text")}`)
    for (const [id, more] of [[p.file, 0], [p.arriving, 1]] as const) {
      await ok(p.key, "POST", "/v1/files", { id, name: `${mark(p.name, "file's name")}.txt`, size: content.length + more })
      await ok(p.key, "PUT", `/v1/files/${id}/bytes?at=0`, content)
    }
    await until("the file", async () => (await ok(p.key, "GET", `/v1/files/${p.file}`)).file.state === "ready")
    await ok(p.key, "POST", `/v1/chats/${p.chat}/messages`, { id: randomUUID(), text: `say ${mark(p.name, "message with a file")}`, files: [p.file] })
    await answered(p.key, p.chat)
  }

  // An older part of each session that is only a summary now, with a marker.
  for (const p of Object.values(people)) {
    const db = openChats(server).open(server.access(p.id, p.space)), id = randomUUID()
    transaction(db, () => { add(db, p.chat!, { id, upto: 0, places: [], words: { asked: "", decided: "", open: "", facts: mark(p.name, "summary") } }, undefined, 1); db.prepare("UPDATE summaries SET used = 1 WHERE id = ?").run(id) })
  }

  // Ben and Gia each used the shared one, in a chat with markers in its title, question and answer.
  for (const p of [people.ben, people.gia]) {
    const chat = randomUUID()
    await ok(p.key, "POST", "/v1/chats", { id: chat, bot: p.bot, title: mark(p.name, "title of a chat with a shared model"), model: { account: family, model: "small" } })
    await ok(p.key, "POST", `/v1/chats/${chat}/messages`, { id: randomUUID(), text: `say ${mark(p.name, "message to a shared model")}` })
    await answered(p.key, chat)
  }

  /** A refused try has to look just like one for something that doesn't exist. */
  async function same(as: string, method: string, at: string, madeUpAt: string, body?: unknown): Promise<void> {
    const real = await call(as, method, at, body), none = await call(as, method, madeUpAt, body)
    assert.deepEqual(real, { status: 404, body: { error: "not found" } }, `${method} ${at}`)
    assert.deepEqual(none, real)
  }

  /** What a person's computer hears, on the connection that it is asked over. */
  async function listen(p: { secret: string }) {
    const stop = new AbortController(), lines: any[] = []
    const res = await fetch(`${base}/v1/runner/asks`, { signal: stop.signal, headers: { authorization: `Bearer ${p.secret}` } })
    let rest = ""
    void (async () => { for await (const text of res.body!.pipeThrough(new TextDecoderStream())) { const all = (rest + text).split("\n"); rest = all.pop()!; lines.push(...all.filter(Boolean).map((l) => JSON.parse(l))) } })().catch(() => {})
    await until("the connection", () => lines.length > 0)
    const heard = () => lines.slice(1)
    return { id: (): string => lines[0].asks, heard, asked: async () => { await until("a question", () => heard().length > 0); return heard() }, cut: () => stop.abort() }
  }

  const h = {
    web: searching, runnerAsks, listen, server, house, told, mark, again, ai, canned, home, address, family, key, people, local, localSecret: localSecret!, shared, sharedSecret, project, places, base, markers, logs, call, ok, same, sync, command, madeUp, open,
    /** What every model was sent. */
    asked: () => [...[...canned.read, ...canned.noticed].map((r) => ({ token: undefined, text: JSON.stringify([r.system, r.messages]) })), ...canned.asked.map((r, i) => ({ token: undefined, text: JSON.stringify([r.system, r.messages, canned.notes[i]]) })), ...ai.asks().map((s) => ({ token: s.token, text: JSON.stringify(s.body) }))],
    /** Whose key this is, for one that the server made later. */
    belongs: (key: string, person: string) => { who.set(key, person) },
    /** Every space there is, the project first. */
    spaces: [project, ...Object.values(people).map((p) => p.space)],
    /** All that each person can get out of the server, and what each one's computer was told. */
    async everything(): Promise<Captured[]> {
      for (const p of Object.values(people)) for (const at of areas().flatMap((a) => a.reads(h))) await call(p.key, "GET", at)
      // All that ever changed, as an app that was away from the start gets it.
      for (const p of Object.values(people)) {
        const f = follow(base, { person: p.id, space: p.space, session: p.session, secret: p.key }, { after: places.get(p.name)! })
        await until(`${p.name}'s updates`, () => f.state.messages[p.botChat]?.length && f.state.messages[p.chat]?.length)
        answers.push({ person: p.name, from: "/v1/updates", text: JSON.stringify(f.got) })
        await f.cut()
      }
      return [...answers, ...told]
    },
  }
  return h
}

/** Every other person's things, tried by each person who shouldn't get them. */
export async function others(h: Household, f: (me: Person, them: Person) => Promise<void>): Promise<void> {
  const all = Object.values(h.people)
  for (const me of all) for (const them of all) if (me !== them) await f(me, them)
}

export const cases: Cases = Object.assign({}, ...areas().map((a) => a.cases))
