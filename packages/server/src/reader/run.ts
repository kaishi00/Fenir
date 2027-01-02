// Reads chats beside everything else: it writes down their older part in short
// before it is needed, and notices what is worth remembering. No message ever waits for it. What it has to do follows from
// what is saved, so a restart loses nothing, and no request is sent again as it was.
import { randomUUID } from "node:crypto"
import { EngineError, type Answer, type Request, type Wait } from "@fenir/engine"
import type { Choice, ModelRef } from "@fenir/protocol"
import type { Chats } from "../chats.ts"
import { Refused } from "../commands.ts"
import { added, contextOf, total, type For, type Parts } from "../context.ts"
import { followsUp, mayUse } from "../follows/is.ts"
import { changesIn, forgotIn, readable } from "../memory/readable.ts"
import { withoutSecrets } from "../memory/secrets.ts"
import type { Boundary as Memory } from "../memory/boundary.ts"
import type { Models } from "../models.ts"
import { isMarked } from "../outside.ts"
import { NotFound, transaction, type Access, type Db, type Server } from "../storage.ts"
import { estimate, settle, type How } from "../tokens.ts"
import { askAfter, askWith, bytesOf, draftOf, parse, transcript, type Beside, type Draft, type Mark } from "./ask.ts"
import { limitsOf } from "./next.ts"
import { followsFor, followsIn, saveFound } from "./follow.ts"
import { besideWith, known, notices, noticedIn, noticeSystem, noticeText, partsOf, read, save, lastIn, sizeIn, unread, unreadChats, type Asks, type From, type Unread as Part, type Talk, type Upto } from "./notice.ts"
import { mostScoped, scopeSystem, scopesIn, scopeText } from "./scope.ts"
import { add, exchanges, inUse, older, sizeOf, waiting, type Exchange, type Summary } from "./summaries.ts"
import { againAfter, dueAt, type Limits } from "./when.ts"

const day = 24 * 3600_000
/** How often a chat is summarized for a smaller model that is to take over. After that it does as it is. */
const mostTries = 3
/** What a model that was chosen to read has room for at least, to be asked for a summary: the last one, all rules and some of the chat. */
const leastRoom = 10_000
/** Of one message, in tokens, in one request at least. */
const leastRead = 50

export interface Reader {
  /** Something changed in this chat, or it is new. It and what else its bot has to read are looked at right after, never at once. */
  look(a: Access, chat: string): void
  /** Something was remembered or forgotten for this person. */
  remembered(a: Access): void
  /** The chat is gone. What is being asked about it ends, and saves nothing. */
  drop(a: Access, chat: string): void
  /** Looks at what was left open when the server stopped. */
  start(): Promise<void>
  /** The model that reads this person's chats. Null: that of each chat. */
  model(a: Access): ModelRef | null
  choose(a: Access, model: ModelRef | null): void
  /** Its account is gone. */
  forget(a: Access, account: string): void
  close(): void
}
/** What there is to do in a chat. `l`: the numbers of the model that the summary is for. `cover`: what it is to cover, the newest first. */
type Job = { db: Db; ref: Choice; l: Limits; cover: Exchange[]; base: Summary | undefined; at: number }
/** What there is to notice in a bot's chats that can go to one model. */
type Unread = { db: Db; ref: Choice; chats: string[]; at: number }
/** Memories of which nobody has said yet when they matter. */
type Unscoped = { db: Db; ref: Choice; at: number }
/** What to look at: a chat for its summary, or a bot for what its chats have that wasn't read, and for when its memories matter. */
type Work = { a: Access; kind: "chat" | "bot"; id: string }
/** `parts`: what it is made of. Without `rules`, those are all that is left. */
type Sent = Omit<Request, "model"> & { began?: string; summary?: string | null; parts: Parts }
type Got = { id: string; text: string; end(how: "done" | "failed"): void }

export function openReader(server: Server, chats: Chats, models: Models, memory: Pick<Memory, "find" | "notice" | "forgot" | "unscoped" | "scoped">, talk: Talk, by: (a: Access, chat: string, ref: Choice) => For, o: { now?: () => number; readEveryMs?: number } = {}): Reader {
  const { now = Date.now, readEveryMs = 15_000 } = o, stop = new AbortController()
  const key = (a: Access, id: string, kind: Work["kind"] = "chat") => `${a.space}/${kind}/${id}`
  /** What to look at, and when. */
  const due = new Map<string, Work & { at: number }>()
  /** By space, since each person has one at a time. `chats`: those that it reads. */
  const running = new Map<string, { chats: string[]; stop: AbortController }>()
  /** How often a chat was summarized for the model that waits. */
  const tries = new Map<string, { next: string; n: number }>()

  const waitsFor = (a: Access, chat: string): Choice | null | undefined => {
    const { next } = chats.get(a, chat)
    return next ? chats.wouldUse(a, chat, next.model) : undefined
  }
  const waitingFor = (a: Access, chat: string) => JSON.stringify(chats.get(a, chat).next)
  const triesOf = (a: Access, chat: string) => { const t = tries.get(key(a, chat)); return t && t.next === waitingFor(a, chat) ? t.n : 0 }
  /** Gives a chat the model that waited for a summary. If that is gone, or not even the last exchange fits it any more, the chat keeps the one it has. */
  function giveNext(a: Access, chat: string): void {
    const { next, model } = chats.get(a, chat), ref = waitsFor(a, chat)
    tries.delete(key(a, chat))
    if (next) chats.change(a, chat, { model: ref && models.find(a, ref) && !contextOf(chats.open(a), chat, by(a, chat, ref), { all: true }).full ? next.model : model })
  }
  const chosen = (a: Access): ModelRef | null => (chats.open(a).prepare("SELECT account, model FROM reader").get() as ModelRef | undefined) ?? null
  /** What reads for them: the model that they chose for that, as long as it is there, or else this one. */
  function readerOr(a: Access, ref: Choice): Choice {
    const own = chosen(a)
    return own && models.find(a, own) ? own : ref
  }
  const lacks = (a: Access, db: Db, chat: string, ref: Choice, l: Limits) => contextOf(db, chat, by(a, chat, ref), { all: true, summary: waiting(db, chat) ?? inUse(db, chat) }).needs > l.room

  /** What there is to do in a chat, and when. */
  function jobIn(a: Access, chat: string): Job | undefined {
    const db = chats.open(a), ref = chats.modelOf(a, chat), next = waitsFor(a, chat)
    if (!ref) return undefined
    const ready = waiting(db, chat), has = inUse(db, chat), base = ready ?? has, to = next ?? ref, l = limitsOf(db, to, models.known(a, to))
    const answering = db.prepare("SELECT id, created FROM messages WHERE chat = ? AND state = 'writing'").get(chat) as { id: string; created: number } | undefined
    // What is being answered stays whole, also if the person has already written more.
    const all = exchanges(db, chat, base?.upto ?? -1), cover = older(answering ? all.filter((e) => e.from <= answering.created) : all, l.keep), job = { db, ref, l, cover, base }
    if (next !== undefined) {
      // Whatever happens, it doesn't wait forever.
      if (!next || !cover.length || !models.find(a, next) || triesOf(a, chat) >= mostTries || !lacks(a, db, chat, next, l)) { giveNext(a, chat); return jobIn(a, chat) }
      return { ...job, at: 0 }
    }
    if (!cover.length) return undefined
    const ended = db.prepare("SELECT max(ended) AS at FROM requests WHERE chat = ? AND purpose = 'chat'").get(chat)!.at as number | null
    const at = dueAt(l, {
      size: contextOf(db, chat, by(a, chat, ref), { answering: answering?.id, all: !answering, summary: base }).needs, fresh: sizeOf(all), toCover: sizeOf(cover), largest: all.reduce((n, e) => Math.max(n, e.size), 0),
      waiting: ready ? sizeOf(exchanges(db, chat, has?.upto ?? -1).filter((e) => e.upto <= ready.upto)) : null,
      quietSince: answering || ended === null || now() - ended > day ? null : ended, // perhaps nobody goes on with it
    })
    return at === null ? undefined : { ...job, at: Math.max(at, notBefore(db, chat)) }
  }
  /** After some that failed it waits, longer each time, but not when it was this server that stopped. One that may have reached the model isn't asked again before the chat has gone on, or a day later. */
  function notBefore(db: Db, chat: string): number {
    const last = db.prepare("SELECT state, counted, started, ended FROM requests WHERE chat = ? AND purpose = 'summary' ORDER BY started DESC, rowid DESC LIMIT 5").all(chat) as { state: string; counted: string; started: number; ended: number | null }[]
    const failed = last.findIndex((r) => r.state === "done"), n = failed < 0 ? last.length : failed, [r] = last
    if (!n) return 0
    const goneOn = db.prepare("SELECT 1 FROM messages WHERE chat = ? AND created > ? LIMIT 1").get(chat, r!.started)
    if (r!.state === "lost" && goneOn) return 0 // the server stopped, so nothing is wrong with asking
    return (r!.ended ?? r!.started) + (r!.counted === "none" || goneOn ? againAfter(n) : day)
  }

  /** What a bot's quiet chats have that wasn't read, for the model that can begin first. */
  function unreadIn(a: Access, bot: string): Unread | undefined {
    const db = chats.open(a)
    if (!notices(db, bot) && !followsUp(db, bot)) return undefined
    const by = new Map<string, Unread & { all: { chat: string; at: number }[] }>()
    for (const c of unreadChats(db, bot)) {
      const own = chats.modelOf(a, c.chat), ref = own && readerOr(a, own)
      if (!ref || (!notices(db, bot) && !mayUse(db, bot, ref.account))) continue // it is read only for what the bot does by itself
      const k = JSON.stringify([ref.account, ref.model]), group = by.get(k) ?? { db, ref, chats: [], at: 0, all: [] }
      group.all.push(c)
      by.set(k, group)
    }
    let first: Unread | undefined
    for (const { ref, all } of by.values()) {
      const at = Math.max(Math.min(...all.map((c) => c.at)), noticeAfter(db, bot, ref, all.map((c) => c.chat)))
      if (at < (first?.at ?? Infinity)) first = { db, ref, at, chats: all.filter((c) => c.at <= Math.max(at, now())).map((c) => c.chat) }
    }
    return first
  }
  /** As for a summary. But what may have reached the model twice without an answer waits until the person says something more. */
  function noticeAfter(db: Db, bot: string, ref: Choice, chats: string[]): number {
    const last = db.prepare("SELECT state, counted, started, ended FROM requests WHERE bot = ? AND account = ? AND model = ? AND purpose = 'notice' ORDER BY started DESC, rowid DESC LIMIT 5").all(bot, ref.account, ref.model) as { state: string; counted: string; started: number; ended: number | null }[]
    const failed = last.findIndex((r) => r.state === "done"), n = failed < 0 ? last.length : failed, [r] = last
    if (!n) return 0
    const goneOn = db.prepare("SELECT 1 FROM messages WHERE chat IN (SELECT value FROM json_each(?)) AND sender = 'person' AND created > ? LIMIT 1").get(JSON.stringify(chats), r!.started)
    if (r!.state === "lost" && goneOn) return 0
    if (r!.counted === "none" || goneOn) return (r!.ended ?? r!.started) + againAfter(n)
    if (r!.counted === "final") return (r!.ended ?? r!.started) + n * day // it answered, only not with all of it
    return n > 1 && last[1]!.counted !== "none" ? Infinity : (r!.ended ?? r!.started) + day
  }

  /** What there is to say of a bot's memories, with the model of the chat it was in last. Nobody has to have been quiet for that. What may have reached a model isn't asked again for a day. */
  function unscopedIn(a: Access, bot: string): Unscoped | undefined {
    if (!memory.unscoped(a, bot, 1).length) return undefined
    const db = chats.open(a), own = db.prepare("SELECT id FROM chats WHERE bot = ? AND kind <> 'task' ORDER BY active DESC").all(bot).map((c) => chats.modelOf(a, c.id as string)).find((m) => m), ref = own && readerOr(a, own)
    if (!ref) return undefined
    const last = db.prepare("SELECT state, counted, started, ended FROM requests WHERE bot = ? AND account = ? AND model = ? AND purpose = 'scope' ORDER BY started DESC, rowid DESC LIMIT 5").all(bot, ref.account, ref.model) as { state: string; counted: string; started: number; ended: number | null }[]
    const failed = last.findIndex((r) => r.state === "done"), n = failed < 0 ? last.length : failed, [r] = last
    return { db, ref, at: n ? (r!.ended ?? r!.started) + (r!.counted === "none" ? againAfter(n) : day) : 0 }
  }

  /** One request, from its row to its end. The text of the answer, "cut" if the model had no room for all of it, or undefined if there is none that can be used. `chat`: null if it is about several. `bot`: whose chats it reads only to notice something, or with `scope`, whose memories. */
  async function ask(a: Access, { chat, bot = null, scope = false }: { chat: string | null; bot?: string | null; scope?: boolean }, ref: Choice, request: Sent, signal: AbortSignal): Promise<Got | "cut" | undefined> {
    const db = chats.open(a), id = randomUUID(), { began = null, summary = null, parts, ...sent } = request, size = estimate(sent.system, JSON.stringify(sent.tools), ...sent.messages.map((m) => ("kept" in m ? m.kept : m.text)))
    const made: Parts = { ...parts, rules: parts.rules ?? Math.max(1, size - Object.values(parts).reduce((n, x) => n + x, 0)) }
    db.prepare("INSERT INTO requests (id, chat, message, account, model, purpose, estimate, started, summary, began, bot, parts) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(id, chat, ref.account, ref.model, bot === null ? "summary" : scope ? "scope" : "notice", size, now(), summary, began, bot, JSON.stringify(made))
    const settled = (text: string, how: How) => models.counted(id, settle(db, id, text, how))
    let text = ""
    try {
      const got: Answer | Wait = await models.ask(a, ref, {
        ...sent, id, about: bot === null ? chat! : `bot/${bot}`, signal, beside: true,
        write(piece) { text += piece },
        heard({ id: theirs, tokens: t }) {
          if (!signal.aborted) db.prepare("UPDATE requests SET provider_id = coalesce(?, provider_id), input = coalesce(?, input), output = coalesce(?, output), cached = coalesce(?, cached) WHERE id = ?").run(theirs ?? null, t?.input ?? null, t?.output ?? null, t?.cached ?? null, id)
        },
      })
      if (stop.signal.aborted) return undefined
      if ("wait" in got) { settled("", { state: "failed", ended: now(), refused: true }); return undefined }
      const end = (state: "done" | "failed") => settled(got.text, { state, ended: now(), tokens: got.tokens })
      if (signal.aborted || got.cut || got.calls.length) { end("failed"); return got.cut && !signal.aborted ? "cut" : undefined }
      return { id, text: got.text, end }
    } catch (e) {
      if (stop.signal.aborted) return undefined // the next start finds it as it was
      const known = e instanceof EngineError || e instanceof Refused
      if (!known && !signal.aborted) console.error(`${bot === null ? "A summary" : "Noticing"} failed: ${(e as Error).name}`)
      settled(text, { state: "failed", ended: now(), refused: e instanceof Refused || (e instanceof EngineError && e.reason !== "failed") })
      return undefined
    }
  }

  /** The chat's own next request with one thing more to do, while its provider still has the rest. Undefined if that wouldn't hold all, or cost more. */
  function afterLast(a: Access, chat: string, { db, ref, l, cover }: Job, beside: Beside | undefined): { request: Sent; from: Summary | undefined; tooMany: Draft["places"] } | undefined {
    const own = limitsOf(db, ref, models.known(a, ref)), last = db.prepare("SELECT account, model, began, ended FROM requests WHERE chat = ? AND purpose = 'chat' ORDER BY started DESC, rowid DESC LIMIT 1").get(chat)
    if (!last?.ended || last.account !== ref.account || last.model !== ref.model || own.cached >= 1 || now() - (last.ended as number) > own.cacheMs) return undefined
    const from = inUse(db, chat), fit = contextOf(db, chat, by(a, chat, ref), { all: true, summary: from })
    if (fit.since !== undefined || fit.began !== last.began) return undefined
    if (isMarked(db, chat, (from?.upto ?? -1) + 1, Number.MAX_SAFE_INTEGER)) return undefined // the reader never gets a page or a file
    const { id, text: stays, sender } = db.prepare("SELECT id, text, sender FROM messages WHERE chat = ? AND created > ? ORDER BY created LIMIT 1").get(chat, cover[0]!.upto) as { id: string; text: string; sender: string }
    if (sender === "fenir" || readable(db)(id, stays) !== stays) return undefined // the model doesn't know how that begins
    // It is told where to end by how that message begins. If an older one begins the same, it could end too soon.
    if (db.prepare("SELECT 1 FROM messages WHERE chat = ? AND sender = 'person' AND created BETWEEN ? AND ? AND substr(text, 1, 100) = substr(?, 1, 100) LIMIT 1").get(chat, from?.upto ?? -1, cover[0]!.upto, stays)) return undefined
    const { text, tooMany, parts } = askAfter(db, chat, from, stays, l.most, beside)
    if (fit.estimate + estimate(text) > own.room) return undefined
    return { from, tooMany, request: { system: fit.system, tools: fit.tools, messages: [...fit.messages, { from: "person", text, fenir: true }], began: fit.began, summary: from?.id ?? null, parts: added(added(fit.parts, parts), { rules: Math.max(0, estimate(text) - total(parts)) }) } }
  }

  /** How the bot talks, as much of it as a small model has room for. */
  const talks = (a: Access, bot: string, room: number) => {
    const all = talk.now(a, bot), some = bytesOf(all, Math.floor(room / 8) * 4)
    return some.length < all.length ? `${some}\n[This goes on. The rest isn't here, so suggest only what surely isn't said there already.]` : all
  }
  /** What a request about these messages asks: only what the bot does now. `ids`: the memories that the model gets. `forgot`: how often the bot had forgotten something by then. */
  type Asked = Asks & { ids: string[]; forgot: number }
  function asksFor(a: Access, db: Db, bot: string, about: { chats: string[]; texts: string[] }, room: number): Asked {
    const has = notices(db, bot) ? known(memory, a, bot, about.texts, room) : undefined
    return { ids: has?.ids ?? [], forgot: memory.forgot(a, bot), ...(has ? { remember: { lines: has.lines, talks: talks(a, bot, room) } } : {}), ...(followsUp(db, bot) ? { follows: followsFor(db, bot, about, room, now()) } : {}) }
  }
  /** Saves what was found, up to the `last` message of each chat, in the caller's transaction. False if the answer isn't what was asked for, or if it can't be used any more: then nothing is saved, and it is read again. What to remember never waits for an answer about the rest. */
  function found(a: Access, db: Db, bot: string, text: string, { ids, forgot, remember, follows }: Asked, last: Upto, made: string): boolean {
    const facts = remember && noticedIn(text), things = follows && followsIn(text)
    if ((remember && (!facts || !notices(db, bot))) || (!remember && (!things || !followsUp(db, bot))) || memory.forgot(a, bot) !== forgot) return false
    if (facts && !save({ memory, talk }, a, db, bot, { shown: ids, given: facts, last, forgot }, now())) return false
    if (things) saveFound(db, bot, { shown: follows.shown, found: things, last, made }, now())
    return true
  }

  /** What a summary's request also asks, if anything that it covers wasn't read for that yet: only what came after the messages that were. Not if some from before `from` weren't, since it doesn't see those. */
  function besideOf(a: Access, db: Db, chat: string, from: number, end: number, room: number): { beside: Beside; asks: Asked } | undefined {
    const { bot, kind } = chats.get(a, chat), clean = readable(db)
    if ((!notices(db, bot) && !followsUp(db, bot)) || kind === "task" || isMarked(db, chat, 0, end)) return undefined // then it is read on its own, with only what the person said
    const all = db.prepare("SELECT m.id, m.text, m.created FROM messages m JOIN chats c ON c.id = m.chat WHERE c.id = ? AND m.sender = 'person' AND m.created > c.noticed AND m.created <= ? ORDER BY m.created").all(chat, end) as { id: string; text: string; created: number }[]
    if (!all.length || all[0]!.created < from) return undefined
    const texts = all.map((r) => withoutSecrets(clean(r.id, r.text))), asks = asksFor(a, db, bot, { chats: [chat], texts }, room)
    const old = db.prepare("SELECT 1 FROM messages WHERE chat = ? AND sender = 'person' AND created >= ? AND created < ? LIMIT 1").get(chat, from, all[0]!.created)
    return { asks, beside: besideWith(asks, old && texts[0] ? texts[0].slice(0, 120) : undefined) }
  }

  /** Makes one summary, in as many requests as it takes. Whether it was made. */
  async function summarize(a: Access, chat: string, job: Job, signal: AbortSignal): Promise<boolean> {
    const { db, ref, l } = job, end = job.cover[0]!.upto, changes = changesIn(db, chat), { bot } = chats.get(a, chat)
    const picked = readerOr(a, ref), reads = limitsOf(db, picked, models.known(a, picked)).room < leastRoom ? ref : picked
    /** Whether all that was read so far was also read for what is worth remembering. After a gap the rest isn't, so that it is all read later. */
    let whole = true
    /** Saves what was noticed beside it, in messages up to `last`, of which those up to `upto` are whole. If the answer says nothing about that, those messages are read by themselves later. */
    const noticed = (got: Got, beside: ReturnType<typeof besideOf>, last: number, upto: number) => {
      if (!beside || !found(a, db, bot, got.text, beside.asks, new Map([[chat, last]]), got.id)) { if (beside) whole = false; return }
      read(db, new Map([[chat, upto]]))
    }
    /** Saves it, if all that it was made from is still there, and since then nothing was forgotten and no skill in it changed. */
    const keep = (got: Got, beside: ReturnType<typeof besideOf>, from: Summary | undefined, tooMany: Draft["places"], before: Draft | undefined, read: { from: number; to: number }, covers: number | undefined, upto: number) => {
      const kept = transaction(chats.open(a), () => {
        if (changesIn(db, chat) !== changes) { got.end("done"); return undefined }
        const given = parse(got.text), draft = given && draftOf(db, chat, before, given, tooMany, read, l.most)
        const good = draft && (covers === undefined || add(db, chat, { id: got.id, upto: covers, ...draft }, from, now()))
        if (good) noticed(got, beside, read.to, upto)
        got.end(good ? "done" : "failed")
        return good ? draft : undefined
      })
      chats.saved(a.space) // an answer can have a suggestion now
      return kept
    }
    const own = limitsOf(db, reads, models.known(a, reads)), begin = (inUse(db, chat)?.upto ?? -1) + 1, beside = reads === ref ? besideOf(a, db, chat, begin, end, own.room) : undefined
    // Without room for both, the summary goes alone, and what is worth remembering is read by itself later.
    for (const also of beside ? [beside, undefined] : [undefined]) {
      const first = reads === ref ? afterLast(a, chat, job, also?.beside) : undefined
      if (!first) break
      const got = await ask(a, { chat }, ref, first.request, signal)
      if (got === "cut" && also) { whole = false; continue }
      return !!got && got !== "cut" && !!keep(got, also, first.from, first.tooMany, first.from, { from: begin, to: end }, end, end)
    }
    let saved = job.base, draft: Draft | undefined = saved, mark: Mark | undefined = { created: (saved?.upto ?? -1) + 1, at: 0 }
    while (mark) {
      const beside = whole ? besideOf(a, db, chat, mark.created, end, own.room) : undefined, bare = askWith(db, chat, draft, "", l.most, beside?.beside), part = transcript(db, chat, mark, end, Math.max(100, Math.floor(0.6 * own.room) - estimate(bare.system, bare.text)))
      const { system, text, tooMany, parts } = askWith(db, chat, draft, part.text, l.most, beside?.beside)
      const got = await ask(a, { chat }, reads, { system, tools: [], messages: [{ from: "person", text, fenir: true }], parts: { ...parts, chat: estimate(part.text) - part.tools, results: part.tools } }, signal)
      if (got === "cut" && beside) { whole = false; continue }
      draft = got && got !== "cut" ? keep(got, beside, saved, tooMany, draft, { from: mark.created, to: part.last }, part.upto, part.next ? part.next.created - 1 : end) : undefined
      if (!draft) return false
      if (part.upto !== undefined) saved = waiting(db, chat)
      mark = part.next
    }
    return true
  }

  /**
   * Picks out what is worth remembering in some messages and hands it to the memory. `done` marks them as read, and is
   * only called together with what was saved. Whether it was, or "cut" if there was more than the model had room to write. Something else could do this in its place: which messages
   * are due and which were read isn't decided here.
   */
  async function remember(a: Access, bot: string, { db, ref }: Unread, { messages, last }: Part, signal: AbortSignal, done: () => void): Promise<boolean | "cut"> {
    const asks = asksFor(a, db, bot, { chats: [...last.keys()], texts: messages.map((m) => m.text) }, limitsOf(db, ref, models.known(a, ref)).room), parts: Parts = { chat: estimate(...messages.flatMap((m) => [m.answer, m.text, m.after ?? ""])), ...partsOf(asks) }
    const got = await ask(a, { chat: last.size === 1 ? [...last.keys()][0]! : null, bot }, ref, { system: noticeSystem, tools: [], messages: [{ from: "person", fenir: true, text: noticeText(messages, asks) }], parts }, signal)
    if (!got || got === "cut") return got ?? false
    const saved = transaction(chats.open(a), () => {
      got.end((asks.remember ? noticedIn(got.text) : followsIn(got.text)) ? "done" : "failed")
      // If something was forgotten meanwhile, what was read doesn't count, and is read again without that.
      if (!found(a, db, bot, got.text, asks, last, got.id)) return false
      done()
      return true
    })
    chats.saved(a.space) // an answer can have a suggestion now
    return saved
  }
  /** Reads what one request holds, or one message that is too long for that in pieces. Where the answer has no room for all that is worth remembering, it is read in smaller parts. The rest is looked at again right after. */
  async function notice(a: Access, bot: string, news: Unread, signal: AbortSignal): Promise<void> {
    const { db, ref } = news, { room } = limitsOf(db, ref, models.known(a, ref)), asks: Asks = { ...(notices(db, bot) ? { remember: { lines: "", talks: talks(a, bot, room) } } : {}), ...(followsUp(db, bot) ? { follows: followsFor(db, bot, { chats: news.chats, texts: [] }, room, now()) } : {}) }
    const rest = estimate(noticeSystem, noticeText([], asks)) + Math.min(1000, Math.floor(room / 16))
    // What comes in meanwhile waits until its chat is quiet. And if something is forgotten, where a piece ended isn't right any more.
    const until = lastIn(db, news.chats), forgot = memory.forgot(a, bot)
    let from: From | undefined, tokens = Math.max(100, Math.floor(room / 2) - rest), smaller = false
    do {
      const part = unread(db, news.chats, tokens, from, until, asks.follows !== undefined)
      if (!part.last.size || memory.forgot(a, bot) !== forgot) return
      if (!part.messages.length) read(db, part.upto) // there is nothing in them that may be sent
      else {
        const saved = await remember(a, bot, news, part, signal, () => read(db, part.upto)), { messages } = part
        if (saved === "cut" && (messages.length > 1 || estimate(messages[0]!.text) > leastRead)) { tokens = Math.ceil(Math.min(tokens, sizeIn(messages)) / 2); smaller = true; continue }
        if (saved !== true) return
      }
      from = part.more
    } while (from || smaller)
  }

  /** Has a model say when some memories matter. The rest is looked at again right after. */
  async function scope(a: Access, bot: string, { db, ref }: Unscoped, signal: AbortSignal): Promise<void> {
    const { room } = limitsOf(db, ref, models.known(a, ref)), forgot = memory.forgot(a, bot), all = memory.unscoped(a, bot, mostScoped)
    while (all.length > 1 && estimate(scopeText(all)) > room / 2) all.pop()
    if (!all.length) return
    const got = await ask(a, { chat: null, bot, scope: true }, ref, { system: scopeSystem, tools: [], messages: [{ from: "person", fenir: true, text: scopeText(all) }], parts: { memory: estimate(scopeText(all)) - estimate(scopeText([])) } }, signal)
    if (!got || got === "cut") return
    transaction(chats.open(a), () => {
      const said = scopesIn(got.text, all)
      got.end(said ? "done" : "failed")
      if (said && db.prepare("SELECT 1 FROM bots WHERE id = ?").get(bot)) memory.scoped(a, bot, said, forgot) // if something was forgotten meanwhile, it is asked anew
    })
  }

  /** Does what is due in a chat, or for a bot, unless something else of this person's is under way. That then looks again at what waits. */
  async function run(w: Work): Promise<void> {
    const { a, kind, id } = w, at = key(a, id, kind)
    due.delete(at)
    // A summary may be needed for the answer that is being written. Noticing never is, so it isn't even looked for.
    if (kind === "bot" && chats.open(a).prepare("SELECT 1 FROM messages WHERE state = 'writing'").get()) { due.set(at, { ...w, at: now() }); return }
    const job = kind === "chat" ? jobIn(a, id) : undefined, unread = kind === "bot" ? unreadIn(a, id) : undefined, bare = kind === "bot" ? unscopedIn(a, id) : undefined
    const news = unread && unread.at <= (bare?.at ?? Infinity) ? unread : undefined, when = job?.at ?? news?.at ?? bare?.at
    if (when === undefined || when === Infinity) return
    if (when > now() || running.has(a.space)) { due.set(at, { ...w, at: when }); return }
    const mine = { chats: news?.chats ?? [id], stop: new AbortController() }, signal = AbortSignal.any([mine.stop.signal, stop.signal])
    running.set(a.space, mine)
    try {
      if (news) await notice(a, id, news, signal)
      else if (bare) await scope(a, id, bare, signal)
      else await summed(a, id, job!, signal)
    } finally {
      running.delete(a.space)
      if (!stop.signal.aborted) { if (kind === "bot" || !mine.stop.signal.aborted) soon(w); more(a.space) }
    }
  }
  async function summed(a: Access, chat: string, job: Job, signal: AbortSignal): Promise<void> {
    const next = waitingFor(a, chat), before = triesOf(a, chat), forgot = forgotIn(job.db, chat), made = await summarize(a, chat, job, signal)
    if (signal.aborted || (!made && forgotIn(job.db, chat) !== forgot)) return // it begins anew, without what was forgotten
    if (!next || waitingFor(a, chat) !== next) return // another one that was chosen meanwhile gets a summary of its own
    tries.set(key(a, chat), { next, n: before + 1 })
    if (!made) giveNext(a, chat) // nobody waits for one that didn't come
  }
  const guarded = (w: Work) => void run(w).catch((e: Error) => { if (!stop.signal.aborted && !(e instanceof NotFound)) console.error(`A chat couldn't be read: ${e.name} ${(e as NodeJS.ErrnoException).code ?? ""}`) })
  function more(space?: string): void {
    for (const d of [...due.values()].sort((x, y) => x.at - y.at)) if (d.at <= now() && !running.has(d.a.space) && (space === undefined || d.a.space === space)) guarded(d)
  }

  const looking = new Set<string>()
  /** Another model reads this person's chats now, which has nothing to wait for, or there is something new to look at. */
  function again(a: Access): void { for (const { id } of chats.open(a).prepare("SELECT id FROM bots").all()) soon({ a, kind: "bot", id: id as string }) }
  function soon(w: Work): void {
    const at = key(w.a, w.id, w.kind)
    if (stop.signal.aborted || looking.has(at)) return
    looking.add(at)
    setImmediate(() => { looking.delete(at); if (!stop.signal.aborted) guarded(w) })
  }
  function look(a: Access, chat: string): void {
    soon({ a, kind: "chat", id: chat })
    const of = chats.open(a).prepare("SELECT bot FROM chats WHERE id = ?").get(chat) // none if it was deleted
    if (of) soon({ a, kind: "bot", id: of.bot as string })
  }
  const timer = setInterval(() => more(), readEveryMs)
  timer.unref()

  return {
    look,
    remembered: again,
    drop(a, chat) {
      due.delete(key(a, chat))
      tries.delete(key(a, chat))
      const r = running.get(a.space)
      if (r?.chats.every((c) => c === chat)) r.stop.abort() // what else it reads counts, and nothing is saved from this one
    },
    async start() {
      for (const p of server.db.prepare("SELECT id, space FROM people").all()) {
        try {
          const a = server.access(p.id as string, p.space as string)
          const db = chats.open(a), chat = db.prepare("SELECT 'chat' AS kind, id FROM chats WHERE active > ? OR next IS NOT NULL").all(now() - day)
          for (const { kind, id } of [...chat, ...db.prepare("SELECT 'bot' AS kind, id FROM bots").all()] as Pick<Work, "kind" | "id">[]) {
            soon({ a, kind, id })
            await new Promise((r) => setImmediate(r)) // so that a person who is already there goes first
            if (stop.signal.aborted) return
          }
        } catch (e) { if (!stop.signal.aborted) console.error(`Chats couldn't be looked through: ${(e as Error).name} ${(e as NodeJS.ErrnoException).code ?? ""}`) }
      }
    },
    model: chosen,
    choose(a, model) {
      const db = chats.open(a)
      transaction(db, () => {
        db.prepare("DELETE FROM reader").run()
        if (model) db.prepare("INSERT INTO reader (account, model) VALUES (?, ?)").run(model.account, model.model)
      })
      again(a)
    },
    forget(a, account) { if (chats.open(a).prepare("DELETE FROM reader WHERE account = ?").run(account).changes) again(a) },
    close() { clearInterval(timer); stop.abort() },
  }
}
