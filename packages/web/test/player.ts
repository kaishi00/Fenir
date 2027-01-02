// Stands in for the server: gives the built app, and answers with what a recording says (contract/recordings).
// It shows how the app draws and asks. Whether both really work together is for e2e/.
import { once } from "node:events"
import fs from "node:fs"
import http from "node:http"
import type { AddressInfo } from "node:net"
import path from "node:path"
import { isDeepStrictEqual } from "node:util"
import { apply, type AppState, type BrowserView, type Update } from "@fenir/protocol"
import { play as shows, type Recording, type Step } from "../../../contract/recording.ts"
import { painted } from "../../../e2e/paint.ts"
import { files } from "../../server/src/files.ts"

const root = path.join(import.meta.dirname, "..", "..", "..")
type Asked = Extract<Step, { ask: unknown }>
export type Player = {
  url: string
  /** What the app asked, such as "GET /v1/me". */
  asked: string[]
  /** Where each sent message said that the person is. */
  zones: unknown[]
  /** What it asked that the recording doesn't know. */
  unknown: string[]
  /** How long an answer takes. */
  slowMs: number
  /** The same for the app's own files. */
  slowFilesMs: number; /** Whether there is a newer version of the app. */ newer?: boolean; /** What gets its answer only then. A request that leaves while keep.js has just taken over never comes by `page.route`. */ holds?: { ask: string; until: Promise<void> }; /** A language that Fenir doesn't offer, by its file. */ words?: Record<string, Record<string, string>>
  /** Nobody answers, and what was open breaks. */
  down: boolean
  /** Not even the app's own files come. */
  gone: boolean
  /** What gets no answer, such as "GET /v1/me". */
  lost: string[]
  /** Updates wait for `next`. */
  byHand: boolean
  /** Sends the next updates of the recording. False if there are none before the app does something. */
  next(): boolean
  /** Sends these, which aren't in the recording. */
  tell(...updates: Update[]): void
  /** What a bot's browser shows, to whoever watches it now or later. No recording has one, since its pictures are never saved. */
  show(view: BrowserView): void
  /** What was done to that browser: whose turn it is, and what the person did, one after the other. */
  acts: unknown[]
  /** Goes on behind this change, which another device made. */
  skipTo(change: string): void
  /** Breaks the connection for updates. */
  cut(): void
  /** As if the session was ended from somewhere else. */
  end(): void
  close(): Promise<void>
}

/** By its name in contract/recordings, or in drafts/ as long as the server can't do it yet. */
export function recording(name: string): Recording {
  const file = [path.join(root, "contract", "recordings"), path.join(import.meta.dirname, "drafts")].map((d) => path.join(d, `${name}.json`)).find((f) => fs.existsSync(f))
  if (!file) throw new Error(`There is no recording ${name}`)
  return JSON.parse(fs.readFileSync(file, "utf8")) as Recording
}
const newer = (n: number) => `place-${n}`

/** `most`: how much a page holds. `after`: the change the recording starts behind, such as someone else leaving. `signedIn`: that the browser already is. */
export async function play(from: string | Recording, o: { after?: string; signedIn?: boolean; byHand?: boolean; most?: number } = {}): Promise<Player> {
  const { steps } = typeof from === "string" ? recording(from) : from
  const { most = 100 } = o
  const reads = (method: string, where: string) => method === "GET" || where === "/v1/join/look" // looking changes nothing
  const isAsked = (s: Step): s is Asked => "ask" in s, what = (s: Asked) => `${s.ask.method} ${s.ask.path}`, all = steps.filter(isAsked)
  const changes = (s: Step) => isAsked(s) && !reads(s.ask.method, s.ask.path)
  /** "DELETE /v1/chats/chat-3", or "POST /v1/chats #2" for the second one. */
  const behind = (which: string) => { const [name, n] = which.split(" #"); return steps.flatMap((s, i) => (isAsked(s) && what(s) === name ? [i] : []))[Number(n ?? 1) - 1] ?? -1 }
  let at = o.after === undefined ? -1 : behind(o.after), signedIn = !!o.signedIn
  if (at < 0 && signedIn) at = steps.findIndex((s) => isAsked(s) && what(s) === "POST /v1/sign-in")
  if (o.after !== undefined && at < 0) throw new Error(`${from} has no ${o.after}`)
  // Behind a change, what came of it is there already.
  let told = at + 1
  const more = () => { while (told < steps.length && !changes(steps[told]!) && !("updates" in steps[told]!)) told++; return told < steps.length && "updates" in steps[told]! ? (steps[told] as Extract<Step, { updates: unknown }>) : undefined }
  if (o.after !== undefined) while (more()) told++
  const extra: Update[] = []

  // The app makes its own ids, and the recording has others. Each side sees its own.
  const theirs = new Map<string, string>(), ours = new Map<string, string>()
  const pair = (recorded: unknown, given: unknown) => { if (typeof recorded === "string" && typeof given === "string") { theirs.set(recorded, given); ours.set(given, recorded) } }
  /** What can be taken back for some minutes was recorded long ago. So the minutes begin now. */
  const lately = <T>(x: T): T => (x === undefined ? x : JSON.parse(JSON.stringify(x), (_, v) => (typeof v?.forget === "string" && typeof v.until === "number" ? { ...v, until: Date.now() + 10 * 60_000 } : v)) as T)
  const swap = <T>(x: T, by: Map<string, string>): T => (by.size && x !== undefined ? JSON.parse(JSON.stringify(x), (_, v) => (typeof v === "string" ? by.get(v) ?? v : v)) as T : x)
  /** What the app gets: with its own ids, and with what it has read. */
  const given = <T>(x: T): T => lately(swap(readTo.size && x !== undefined ? JSON.parse(JSON.stringify(x), (_, v) => (typeof v?.read === "number" && readTo.has(v.id) ? { ...v, read: Math.max(v.read, readTo.get(v.id)!) } : v)) as T : x, theirs))
  /** The app says what was read when it was, which is another moment than in the recording. So that is kept here. */
  const readTo = new Map<string, number>()
  const known = (where: string) => where.replace(/&zone=[^&]*/, "").split("/").map((p) => ours.get(p) ?? p).join("/")

  /** What a client that kept up knows now. Recordings about signing in have no bots, so those come from another. */
  const beginning = steps.some((s) => "updates" in s) ? [] : recording("first-chat").steps.filter((s) => isAsked(s) && /^GET \/v1\/(bots|chats)$/.test(what(s))).slice(0, 2)
  let last: { key: string; state: AppState } | undefined
  function now(): AppState {
    const next = steps.findIndex((s, i) => i > at && changes(s)), key = `${at} ${told}`
    if (last?.key !== key) last = { key, state: extra.reduce(apply, shows({ steps: [...beginning, ...steps.slice(0, next < 0 ? steps.length : next).filter((s, i) => isAsked(s) || i < told)] })) }
    return last.state
  }
  const until0 = () => { const i = steps.findIndex((s, i) => i > at && changes(s)); return i < 0 ? steps.length : i }
  function read(where: string): unknown {
    const [, chat, before] = /^\/v1\/chats\/([^/]+)\/messages(?:\?before=(.+))?$/.exec(where) ?? []
    if (where.startsWith("/v1/room")) return { bots: [] }
    if (where === "/v1/bots") return { bots: Object.values(now().bots) }
    const one = /^\/v1\/chats\/([^/]+)$/.exec(where)?.[1]
    if (one) { const said = steps.slice(0, told).filter(isAsked).findLast((s) => what(s) === `GET ${where}`)?.answer as { memories?: number; files?: unknown[] } | undefined; return { chat: now().chats[one], memories: said?.memories ?? 0, files: said?.files ?? [] } }
    if (/^\/v1\/chats(\?|$)/.test(where)) {
      const from = where.split("before=")[1], chats = Object.values(now().chats)
      const sessions = chats.filter((c) => c.kind === "session").sort((x, y) => y.active - x.active || (x.id < y.id ? 1 : -1)), i = from ? sessions.findIndex((c) => c.id === from) + 1 : 0
      const page = sessions.slice(i, i + most)
      return { chats: [...(from ? [] : chats.filter((c) => c.kind === "bot-chat" || (c.task && c.task.ended === null))), ...page], next: i + most < sessions.length ? page.at(-1)!.id : null }
    }
    if (/^\/v1\/tasks(\?|$)/.test(where)) {
      const q = new URL(where, "http://x").searchParams, words = (q.get("words") ?? "").toLowerCase(), { chats, messages } = now()
      const said = (id: string) => [chats[id]!.title, ...(messages[id] ?? []).map((m) => m.text)].join(" ").toLowerCase()
      const some = Object.values(chats).filter((c) => c.kind === "task" && (!q.get("bot") || [c.bot, c.task?.giver].includes(q.get("bot")!)) && said(c.id).includes(words)).sort((x, y) => y.active - x.active || (x.id < y.id ? 1 : -1))
      const i = q.get("before") ? some.findIndex((c) => c.id === q.get("before")) + 1 : 0, page = some.slice(i, i + most)
      return { tasks: page, next: i + most < some.length ? page.at(-1)!.id : null, atOnce: (steps.slice(0, until0()).filter(isAsked).findLast((s) => what(s) === "PUT /v1/tasks/at-once")?.answer as { n: number } | undefined)?.n ?? 8, budget: { one: 2_000_000, together: 4_000_000 } }
    }
    if (chat) {
      const list = now().messages[chat] ?? [], end = before ? list.findIndex((m) => m.id === before) : list.length, page = list.slice(Math.max(0, end - most), end)
      return { messages: page, next: end > most ? page[0]!.id : null }
    }
    const next = steps.findIndex((s, i) => i > at && changes(s)), until = next < 0 ? steps.length : next
    if (where === "/v1/accounts") {
      // What the changes so far left, and what the server found out by itself once that was told.
      let have: { id: string }[] = []
      for (const [i, s] of steps.slice(0, until).entries()) {
        if (!isAsked(s) || s.status !== 200 || !s.ask.path.startsWith("/v1/accounts")) continue
        const { account, accounts } = s.answer as { account?: { id: string }; accounts?: { id: string }[] }
        if (accounts && i < told) have = accounts
        else if (account) have = have.some((x) => x.id === account.id) ? have.map((x) => (x.id === account.id ? account : x)) : [...have, account]
        else if (s.ask.method === "DELETE") have = have.filter((x) => !s.ask.path.endsWith(x.id))
      }
      return { accounts: have }
    }
    if (where === "/v1/chatgpt") return { allowed: true, signedIn: false, others: false, note: "Each person signs in to their own ChatGPT plan. OpenAI could end a person's access: https://openai.com/policies/sign-in-with-chatgpt-terms/" }
    if (where === "/v1/grok") return { allowed: true, signedIn: false, others: true, note: "Each person signs in to their own Grok plan. Its terms: https://x.ai/legal/terms-of-service" }
    if (where === "/v1/hearing") return steps.slice(0, until).filter(isAsked).findLast((s) => s.status === 200 && s.ask.path === where)?.answer ?? { on: true, languages: ["yue", "zh-Hans", "zh-Hant", "en", "es", "fr", "de"], mine: ["en"] }
    if (where === "/v1/meaning") return { on: false, ready: false, size: 173_325_567, got: 0 }
    if (where === "/v1/awake") return { on: null }
    if (where === "/v1/welcome") return { chat: null, left: [] }
    if (where === "/v1/newer") return { version: null, owner: null }
    if (where === "/v1/claude") return { on: false, signedIn: false, note: "Fenir runs Claude Code, Anthropic's own program. Its Commercial Terms: https://www.anthropic.com/legal/commercial-terms. The rules: https://code.claude.com/docs/en/legal-and-compliance" }
    if (/^\/v1\/bots\/[^/]+\/allowed$/.test(where)) return { allowed: [], browser: false }
    if (/^\/v1\/bots\/[^/]+\/follows(\?|$)/.test(where)) return { on: false, model: null, plan: false, waits: null, failing: false, tokens: 0, follows: [] }
    if (where === "/v1/profile") return { text: (steps.slice(0, until).filter(isAsked).findLast((s) => s.status === 200 && !(s.answer as { missing?: true }).missing && (s.ask.path === where || (s.answer as { suggestion?: { to: string } }).suggestion?.to === "profile"))?.answer as { text: string } | undefined)?.text ?? "" }
    if (where.startsWith("/v1/tokens")) return steps.slice(0, until).filter(isAsked).findLast((s) => s.ask.path.startsWith("/v1/tokens"))?.answer ?? { days: [] }
    if (where === "/v1/schedules") return steps.slice(0, until).filter(isAsked).findLast((s) => s.status === 200 && s.ask.path === where && s.ask.method === "GET")?.answer ?? { schedules: [], zone: { own: null, here: null } }
    if (where === "/v1/events") return { sources: [], waits: [], events: [] }
    if (where === "/v1/inbox") return steps.slice(0, until).filter(isAsked).findLast((s) => what(s) === "GET /v1/inbox")?.answer ?? { runs: [], next: null }
    if (where === "/v1/repositories") return { repositories: [] }
    if (where === "/v1/machines") return { machines: [] }
    if (where === "/v1/runners") return { runners: [] }
    if (where === "/v1/reader") return steps.slice(0, until).filter(isAsked).findLast((s) => s.status === 200 && s.ask.path === where)?.answer ?? { model: null }
    if (where === "/v1/people" && !all.some((s) => what(s) === "GET /v1/people")) { const me = steps.slice(0, until).filter(isAsked).findLast((s) => what(s) === "GET /v1/me" && s.status === 200)?.answer as { person: string; name: string; role: string } | undefined; return { people: me ? [{ id: me.person, name: me.name, role: me.role }] : [] } }
    if (where === "/v1/away") return steps.slice(0, until).filter(isAsked).findLast((s) => s.status === 200 && s.ask.path === where)?.answer ?? { way: null, key: "5e".repeat(32), relay: null, address: null, at: ["192.168.1.20:45203"], up: false, trouble: null, ready: true }
    if (where === "/v1/web") return steps.slice(0, until).filter(isAsked).findLast((s) => s.status === 200 && s.ask.path === where)?.answer ?? { on: false, service: "parallel", limit: null, today: 0, month: 0, note: "Parallel gets what a bot searches for.", owner: { key: null, searxng: null, firecrawl: null, home: [], browsers: "auto", people: [] } }
    if (where === "/v1/space") return steps.slice(0, until).filter(isAsked).findLast((s) => s.status === 200 && s.ask.path === where)?.answer ?? { people: [], largest: { file: null, media: null }, memory: 4 * 2 ** 30 }
    if (where === "/v1/skill-limits") return { files: 200, mb: 5, versions: 5 }
    if (where === "/v1/portion") return { memory: 50, processes: 1024, disk: 10, hours: null }
    if (where === "/v1/files") return steps.slice(0, told).filter(isAsked).findLast((s) => what(s) === "GET /v1/files")?.answer ?? { files: [], next: null }
    if (where === "/v1/models") return (steps.slice(0, until).filter(isAsked).findLast((s) => what(s) === "GET /v1/models") ?? all.find((s) => what(s) === "GET /v1/models") ?? (recording("first-chat").steps.filter(isAsked).find((s) => what(s) === "GET /v1/models")!)).answer
    return undefined
  }
  function answer(method: string, path: string, sent: unknown): { status: number; answer: unknown; wait?: number } {
    const asked = `${method} ${path}`, where = known(path), body = swap(sent, ours), key = `${method} ${where}`
    if (method === "POST" && /\/messages$/.test(path)) p.zones.push((sent as { zone?: unknown }).zone)
    p.asked.push(asked)
    if (method === "GET") {
      if (key !== "GET /v1/house" && !signedIn) return { status: 401, answer: { error: "not signed in" } }
      if (/^\/v1\/chats\/[^/]+/.test(where) && !Object.hasOwn(now().chats, where.split("/")[3]!)) return { status: 404, answer: { error: "not found" } }
      const have = read(where)
      if (have !== undefined) return { status: 200, answer: given(have) }
      // What held after the last change, or what comes next if the app asks sooner than the recorded one did.
      const next = steps.findIndex((s, i) => i > at && changes(s)), until = next < 0 ? steps.length : next
      const found = (steps.slice(0, until).filter(isAsked).findLast((s) => what(s) === key && s.status !== 401) ?? all.find((s) => what(s) === key && s.status !== 401))
      if (found) return found
      if (key === "GET /v1/devices") { // most recordings never ask
        const me = steps.filter(isAsked).findLast((s) => what(s) === "GET /v1/me" && s.status === 200)?.answer as { session: string } | undefined
        return { status: 200, answer: { devices: me ? [{ id: me.session, device: "Browser", created: 0, seen: 0 }] : [] } }
      }
      if (key === "GET /v1/house") return { status: 200, answer: { setUp: true } }
    } else if (reads(method, where)) {
      const found = all.find((s) => what(s) === key && isDeepStrictEqual(s.ask.body, body))
      if (found) return found
    } else if (/\/read$/.test(where) && what(steps.slice(at + 1).find(changes) as Asked ?? all[0]!) !== key) {
      const chat = where.split("/")[3]!, m = now().messages[chat]?.find((m) => m.id === (body as { message: string }).message)
      if (!m) return { status: 404, answer: { error: "not found" } }
      readTo.set(chat, Math.max(readTo.get(chat) ?? 0, m.created))
      return { status: 200, answer: given({ chat: now().chats[chat] }) }
    } else {
      // Sent twice with the same id, it is there once.
      const id = (body as { id?: string } | undefined)?.id, before = id !== undefined && steps.slice(0, at + 1).filter(isAsked).find((s) => s.status === 200 && what(s) === key && (s.ask.body as { id?: string }).id === id)
      if (before) return { ...before, answer: given(before.answer) }
      // What is forgotten twice was forgotten once, and the answer is the same.
      const same = steps[at]
      if (method === "DELETE" && where.includes("/memory/") && same && isAsked(same) && what(same) === key && isDeepStrictEqual(same.ask.body, body)) return { ...same, answer: given(same.answer) }
      const plain = (x: unknown) => (x === undefined ? {} : { ...(x as object), device: "", id: "", zone: "" }) // each browser has a name, ids and a time zone of its own
      const i = steps.findIndex((s, i) => i > at && isAsked(s) && what(s) === key && isDeepStrictEqual(plain(s.ask.body), plain(body)))
      if (i >= 0) {
        const s = steps[i] as Asked
        while (told < i) told++
        at = i
        told = i + 1
        pair((s.ask.body as { id?: string } | undefined)?.id, (sent as { id?: string } | undefined)?.id)
        if (s.status === 200 && /^POST \/v1\/(set-up|sign-in|join)$/.test(key)) signedIn = true
        if (s.status === 200 && key === "DELETE /v1/sign-in") signedIn = false
        if (!p.byHand) queueMicrotask(() => { while (p.next()); })
        return s.status === 429 ? { ...s, wait: 1 } : { ...s, answer: given(s.answer) }
      }
    }
    p.unknown.push(`${asked} ${JSON.stringify(sent) ?? ""}`)
    return { status: 404, answer: { error: "not found" } }
  }

  // Everything that was said, so that an app that comes back gets what it missed.
  const said: { place: string; update: Update }[] = [], open = new Set<http.ServerResponse>()
  const write = (res: http.ServerResponse, { place, update }: { place: string; update: Update }) => res.write(`id: ${place}\ndata: ${JSON.stringify(given(update))}\n\n`)
  const say = (update: Update) => { const one = { place: newer(said.length + 1), update }; said.push(one); for (const res of open) write(res, one) }
  function listen(res: http.ServerResponse, after: string | null): void {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" }).write("retry: 1000\n\n")
    const from = after === null ? -1 : after === "place-0" ? 0 : said.findIndex((s) => s.place === after) + 1
    if (after === null || (from === 0 && after !== "place-0")) res.write(`id: ${newer(said.length)}\ndata: ${JSON.stringify({ kind: after === null ? "start" : "start-over" })}\n\n`)
    else for (const one of said.slice(from)) write(res, one)
    open.add(res)
    res.on("close", () => open.delete(res))
  }

  // A bot's browser, as far as an app sees it.
  const seen: BrowserView[] = [], watching = new Set<http.ServerResponse>()
  const show = (v: BrowserView, res: http.ServerResponse) => res.write(`data: ${JSON.stringify(v)}\n\n`)
  function browser(res: http.ServerResponse, method: string, what: string | undefined, sent: any): void {
    if (method === "GET") {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" }).write("retry: 1000\n\n")
      show({ view: "view-1" }, res)
      const last = seen.at(-1)
      if (last) show(last, res)
      watching.add(res)
      return void res.on("close", () => watching.delete(res))
    }
    if (what === "turn") { p.acts.push(sent.turn); const last = seen.at(-1); if (last && "picture" in last) p.show({ picture: { ...last.picture, turn: sent.turn } }) }
    if (what === "input") p.acts.push(...sent.inputs)
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(what === "input" ? { done: true } : {}))
  }

  const app = files(path.join(import.meta.dirname, "..", "dist"))
  let down = false
  const server = http.createServer(async (req, res) => {
    if (p.gone) return res.destroy()
    if (p.slowFilesMs && !req.url!.startsWith("/v1/")) await new Promise((go) => setTimeout(go, p.slowFilesMs))
    if (p.words?.[req.url ?? ""]) return void res.writeHead(200, { "content-type": "application/json", "cache-control": "no-cache" }).end(JSON.stringify(p.words[req.url!]))
    if (p.newer && req.url === "/assets/index-newer.js") return void res.writeHead(200, { "content-type": "text/javascript" }).end()
    if (p.newer && req.url === "/keep.js") return void res.writeHead(200, { "content-type": "text/javascript", "cache-control": "no-cache" }).end(fs.readFileSync(path.join(import.meta.dirname, "..", "dist", "keep.js"), "utf8").replace(/"fenir-/, '"fenir-newer-').replace(/\/assets\/index-[\w-]{8}\.js/, "/assets/index-newer.js"))
    if (await app(req, res)) return
    if (p.down) return res.destroy()
    let text = ""
    try { for await (const part of req) text += part } catch { return } // the page closed while it still sent
    if (p.slowMs) await new Promise((go) => setTimeout(go, p.slowMs))
    if (p.holds?.ask === `${req.method} ${req.url}`) await p.holds.until
    if (p.down) return res.destroy()
    const url = new URL(req.url!, "http://fenir")
    if (url.pathname === "/v1/updates" && signedIn) { p.asked.push("GET /v1/updates"); return listen(res, url.searchParams.get("after")) }
    if (signedIn && /^\/v1\/files\/[^/]+\/picture$/.test(url.pathname)) { p.asked.push(`GET ${url.pathname}`); return res.writeHead(200, { "content-type": "image/png" }).end(painted(1200, 900)) }
    const its = /^\/v1\/chats\/[^/]+\/browser(?:\/(\w+))?$/.exec(url.pathname)
    if (its) return browser(res, req.method!, its[1], text ? JSON.parse(text) : undefined)
    const { status, answer: body, wait } = answer(req.method!, req.url!, text && url.pathname.endsWith("/bytes") ? undefined : text ? JSON.parse(text) : undefined)
    if (p.lost.some((l) => new RegExp(`^${l}$`).test(`${req.method} ${req.url}`))) return res.writeHead(status, { "content-length": 9 }).write("{", () => res.destroy()) // cut short, or the browser asks again itself
    res.writeHead(status, { "content-type": "application/json", ...(wait ? { "retry-after": String(wait) } : {}) }).end(JSON.stringify(body))
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  const p: Player = {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, asked: [], zones: [], unknown: [], slowMs: 0, slowFilesMs: 0, gone: false, lost: [], acts: [], byHand: !!o.byHand,
    get down() { return down },
    set down(is) { down = is; if (is) p.cut() },
    next() {
      const s = more()
      if (!s) return false
      told++
      for (const { update } of s.updates) if (!["start", "start-over", "far-behind"].includes(update.kind) && !(update.kind === "changed" && update.what !== "models" && update.what !== "files")) say(update)
      return true
    },
    tell(...updates) { for (const u of updates) { extra.push(u); if (last) last.state = apply(last.state, u); say(u) } },
    skipTo(change) { at = behind(change); while (told <= at || more()) told++ },
    show(view) { seen.push(view); for (const res of watching) show(view, res) },
    cut() { for (const res of [...open, ...watching]) res.destroy() },
    end() { signedIn = false; p.cut() },
    async close() { const closed = once(server, "close"); server.close(); server.closeAllConnections(); await closed },
  }
  return p
}
