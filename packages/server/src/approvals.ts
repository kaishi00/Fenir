// What a bot may only do with the person's yes, while it waits for that inside
// the tool that asked. No model is asked again for it. What the person sees is
// saved as it is, with an ID, and an answer counts for that ID alone. Words in
// the chat are never a yes: whatever the person writes meanwhile takes the
// question back. Whoever carries it out checks for itself what was allowed. One that says
// what is done after a yes stays open when the server stops, and can be answered later.
import { randomUUID } from "node:crypto"
import { hasPublicName } from "@fenir/home"
import type { Bot, Did } from "@fenir/protocol"
import { addDid, nextN, showAgain, titleFor, touch, type Chats } from "./chats.ts"
import { giversOf, whoseRights, worksFor } from "./handing.ts"
import { unread } from "./notices/store.ts"
import { NotFound, transaction, type Access, type Db } from "./storage.ts"
import type { Tasks } from "./tasks.ts"

type Shown = Extract<Did, { kind: "approval" }>
/** `value`: exactly what it is for, never a pattern. Several sites have a space between them, and each is allowed by itself. `title`: what the person reads. `may`: which kinds of yes there are, besides no. */
/** `target`: what a yes is for beside `value`, see `targetOf` in command-tool.ts. */
export type Question = { of: Shown["of"]; value: string; target?: string | undefined; title: string; may: Shown["may"]; later?: Later }
/** `part`: the call in the answer that asked. `what`: all that is needed to do it without that answer. `command`: what the person is shown of it, and `boxed`: whether it can change nothing but its own folder. */
export type Later = { part: number; what: object; command: string; boxed?: true }
export type Said = Shown["may"][number] | "declined" | "withdrawn"
/** Why everything ends when the server does. What waits for the person then isn't taken back. */
export const closing = new Error("The server stops")
export type Row = { id: string; message: string; chat: string; bot: string; of: Shown["of"]; value: string; target: string | null; title: string; may: string; answer: Said | null; part: number | null; later: string | null; goes: number }

const rows = "SELECT x.*, m.chat, c.bot FROM approvals x JOIN messages m ON m.id = x.message JOIN chats c ON c.id = m.chat"

/** Asks the person, and gives a task's place to another meanwhile. `then` is done with their answer at once, before the task has its place again. */
export type AskPerson = (a: Access, chat: string, message: string, q: Question, signal: AbortSignal, then?: (said: Said) => void) => Promise<Said>
export const askPerson = (approvals: Approvals, tasks: Pick<Tasks, "holds" | "placeFor">): AskPerson => async (a, chat, message, q, signal, then) => {
  const said = await approvals.ask(a, chat, message, q, signal, { waits: (on) => { if (on) tasks.holds(a, chat, "approval", message) } })
  signal.throwIfAborted()
  try { then?.(said) } finally { await tasks.placeFor(a, chat, signal) }
  return said
}

/** Once a question is answered, what was forgotten goes from it, also from what it says: a site, or a file's name. */
export const emptyAnswered = (db: Db, id: string): void => {
  db.prepare(`UPDATE approvals SET value = '', later = NULL, title = CASE WHEN of IN ('command', 'site', 'file') AND instr(title, ' wants to ') THEN substr(title, 1, instr(title, ' wants to ') - 1) || iif(of = 'file', ' wants to give a site a file.', ' wants to run a command.') ELSE title END
    WHERE id = ? AND goes = 1 AND answer IS NOT NULL`).run(id)
}

/** `level`: how far commands really go here, of what is saved for a bot. */
export function openApprovals(chats: Chats, now: () => number = Date.now, level: (a: Access, saved: Bot["commands"]) => Bot["commands"] = (_, saved) => saved) {
  /** By space and ID. One that is open and isn't here waited when the server stopped. */
  const waiting = new Map<string, { end: (said: Said) => void }>()
  const key = (a: Access, id: string) => `${a.space}/${id}`
  const find = (db: Db, id: string) => db.prepare(`${rows} WHERE x.id = ?`).get(id) as Row | undefined
  /** By kind: does what was asked, once the answer that asked is gone. In the transaction that saves what the person said. What it gives is done after that. Nothing: it can't be done any more, and the question is taken back. */
  const late = new Map<Shown["of"], (a: Access, db: Db, r: Row, said: Said) => (() => void) | undefined>()
  const isOpen = (a: Access, r: Row) => r.answer === null && (r.later !== null || waiting.has(key(a, r.id)))
  /** A task's name is looked up, since it can change or be forgotten. */
  const titled = (db: Db, r: Row) => { const t = r.of === "resume" && db.prepare("SELECT title FROM chats WHERE id = ?").get(r.value); return t ? `“${titleFor(db, r.value, t.title as string)}” was stopped. Let it go on?` : r.title }
  const whatOf = (r: Row, { command, boxed, what }: Later): { command?: string; boxed?: true; web?: true } => ({ ...(r.of !== "command" ? { command } : boxed ? { command, boxed } : {}), ...((r.of === "site" || r.of === "command") && (what as { web?: true }).web ? { web: true } : {}) })
  const shown = (a: Access, r: Row): Shown => ({
    kind: "approval", id: r.id, of: r.of, value: r.value, title: titled(chats.open(a), r), may: JSON.parse(r.may) as Shown["may"],
    ...giverOf(chats.open(a), r),
    ...(r.later === null ? {} : whatOf(r, JSON.parse(r.later) as Later)), answer: r.answer ?? (isOpen(a, r) ? "open" : "withdrawn"),
  })
  /** The bot that the work is for, if that is another one: a yes for good is then for these two alone. */
  const giverOf = (db: Db, r: Row): { giver?: string; givers?: string[] } => { const all = r.of === "resume" || r.of === "doubt" || r.of === "at-browser" || r.of === "access" ? [] : r.of === "browser" ? [r.value] : giversOf(db, r.message); return all.length ? { giver: all[0]!, ...(all.length > 1 ? { givers: all } : {}) } : {} }
  /** Whether its chat still works for those that it did when this was asked, whose rights count for what is done now. */
  const forAs = (db: Db, r: Row): boolean => { const then = giversOf(db, r.message), now = worksFor(db, r.chat)?.givers ?? []; return then.length === now.length && then.every((g) => now.includes(g)) }
  const each = (of: Shown["of"], value: string) => (of === "site" ? value.split(" ") : [value])
  /** A site is the same from everywhere. What a name in a home means depends on the computer that asks for it. */
  const targetIn = (of: Shown["of"], value: string, target: string | null) => (of === "site" && hasPublicName(value) ? null : target)
  chats.showsDid("approval", (a, id) => { const r = find(chats.open(a), id); return r && shown(a, r) })

  /** Looked up each time, so that taking it back counts at once. */
  function allowed(a: Access, chat: string, of: Shown["of"], value: string, target?: string | null, /** See `worksFor`. */ message?: string | null): "chat" | "always" | undefined {
    const [first, ...rest] = each(of, value).map((v) => one(a, chat, of, v, targetIn(of, v, target ?? null), message))
    return rest.reduce((all, x) => (all && x ? (x === "chat" ? x : all) : undefined), first)
  }
  function one(a: Access, chat: string, of: Shown["of"], value: string, target: string | null, message?: string | null): "chat" | "always" | undefined {
    const db = chats.open(a), has = db.prepare("SELECT 1 FROM allowed WHERE bot = ? AND of = ? AND value = ? AND target IS ? AND chat IS ? AND giver IS ?"), { bot: own, givers = [], once = false } = worksFor(db, chat, message) ?? {}
    if (of === "browser") return own && (whoseRights(db, chat, of, undefined, message).length === 1 || has.get(own, of, value, target, null, value)) ? "always" : undefined // `value` is the bot that it is for
    if (own && givers.length && givers.every((giver) => has.get(own, of, value, target, null, giver))) return "always"
    // For work that another bot handed over, each of the two that would have to ask needs its own, unless the person said it for both.
    const needs = whoseRights(db, chat, "commands", undefined, message).filter((bot) => { if (!chats.hasBot(a, bot)) return false; const now = level(a, chats.bot(a, bot).commands); return of === "command" ? now === "ask" : of === "site" ? now === "contained" : bot === own })
    if (own && (needs.length ? needs : [own]).every((bot) => has.get(bot, of, value, target, null, null))) return "always"
    return own && !once && has.get(own, of, value, target, chat, null) ? "chat" : undefined // what was said for its own work there isn't for another bot's
  }

  /** What it may do is part of what the apps show of a bot. */
  const news = (db: Db, bot: string) => { db.prepare("UPDATE bots SET n = ? WHERE id = ?").run(nextN(db), bot) }
  /** The first answer counts, whoever gives it. In the caller's transaction. Gives what to do once that is saved, or nothing if it was answered already. */
  function settling(a: Access, db: Db, id: string, answered: Said): (() => void) | undefined {
    const w = waiting.get(key(a, id)), r = find(db, id)
    if (r?.answer !== null || !isOpen(a, r)) return undefined
    // Something in it was forgotten meanwhile, so the yes counts this once and nothing is kept.
    const said: Said = r.goes && (answered === "chat" || answered === "always") ? "once" : answered
    db.prepare("UPDATE approvals SET answer = ?, at = ? WHERE id = ?").run(said, now(), id)
    if (said === "chat" || said === "always") {
      const givers = said !== "always" || !giverOf(db, r).giver ? [null] : r.of === "browser" ? [r.value] : giversOf(db, r.message)
      for (const giver of givers) for (const v of each(r.of, r.value)) db.prepare("INSERT OR IGNORE INTO allowed (bot, chat, of, value, target, title, at, giver) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(r.bot, said === "chat" ? r.chat : null, r.of, v, targetIn(r.of, v, r.target), r.title, now(), giver)
      news(db, r.bot)
    }
    unread(db, r.message, false, now())
    showAgain(db, id)
    const does = w ? undefined : late.get(r.of), after = forAs(db, r) ? does?.(a, db, r, said) : undefined
    if (does && !after) db.prepare("UPDATE approvals SET answer = 'withdrawn' WHERE id = ?").run(id)
    emptyAnswered(db, id)
    return () => {
      waiting.delete(key(a, id))
      chats.saved(a.space)
      w?.end(said)
      after?.()
    }
  }
  function settle(a: Access, id: string, said: Said): void {
    const db = chats.open(a), it = find(db, id), done = transaction(db, () => settling(a, db, id, said))
    if (!done || !it) return
    done()
    // Nobody has to say the same again in the bot's other chats.
    if (said !== "always") return
    for (const other of open(db)) if (other.bot === it.bot && other.of === it.of && allowed(a, other.chat, other.of, other.value, other.target) === "always") settle(a, other.id, "always")
  }

  const open = (db: Db) => db.prepare(`${rows} WHERE x.answer IS NULL`).all() as Row[]
  /** In a transaction. It is saved which call asked, which is the one that runs: what is said of another one never goes by this question. */
  function put(db: Db, chat: string, message: string, id: string, q: Question): void {
    const part = q.later?.part ?? db.prepare("SELECT min(nr) AS nr FROM parts WHERE message = ? AND call IS NOT NULL AND result IS NULL").get(message)!.nr as number | null
    db.prepare("INSERT INTO approvals (id, message, of, value, target, title, may, part, later) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(id, message, q.of, q.value, q.target ?? null, q.title, JSON.stringify(q.may), part, q.later ? JSON.stringify(q.later) : null)
    addDid(db, message, { kind: "approval", id })
    touch(db, chat)
    unread(db, message, true, now())
  }

  return {
    allowed,
    /** What does it when the answer that asked is gone. */
    late: (of: Shown["of"], f: (a: Access, db: Db, r: Row, said: Said) => (() => void) | undefined): void => { late.set(of, f) },
    /** Waits for the person, without an end unless `mostMs` says so. `waits` hears when that begins, and when it is over. */
    async ask(a: Access, chat: string, message: string, asked: Question, signal: AbortSignal, o: { mostMs?: number; waits?: (on: boolean) => void } = {}): Promise<Said> {
      const q = worksFor(chats.open(a), chat)?.once ? { ...asked, may: asked.may.filter((m) => m !== "chat") } : asked // the next answer there is its own bot's again
      const before = allowed(a, chat, q.of, q.value, q.target)
      if (before) return before
      signal.throwIfAborted()
      const db = chats.open(a), id = randomUUID(), said = Promise.withResolvers<Said>()
      const back = () => { if (signal.reason === closing && q.later) { waiting.delete(key(a, id)); said.reject(closing) } else settle(a, id, "withdrawn") }
      waiting.set(key(a, id), { end: said.resolve })
      try {
        transaction(db, () => put(db, chat, message, id, q))
      } catch (e) { waiting.delete(key(a, id)); throw e }
      chats.saved(a.space)
      const late = o.mostMs === undefined ? undefined : setTimeout(back, o.mostMs).unref()
      signal.addEventListener("abort", back, { once: true })
      o.waits?.(true)
      try { return await said.promise } finally {
        clearTimeout(late)
        signal.removeEventListener("abort", back)
        o.waits?.(false)
      }
    },
    /** The same, but nobody waits: the answer goes on without it, and `late` does it if the person says yes. It takes the place of one that asked the same. */
    offer(a: Access, chat: string, message: string, q: Question & { later: Later }): void {
      const db = chats.open(a)
      for (const r of open(db)) if (r.chat === chat && r.of === q.of && r.value === q.value) settle(a, r.id, "withdrawn")
      transaction(db, () => put(db, chat, message, randomUUID(), q))
      chats.saved(a.space)
    },
    /** The person's answer. A second one, or one that comes too late, changes nothing and gets what counts. */
    answer(a: Access, id: string, said: Exclude<Said, "withdrawn">): Shown {
      const db = chats.open(a), r = find(db, id)
      if (!r) throw new NotFound()
      // A no to older code means waiting for the newest. Fenir goes on trying, and the person can still say yes, or stop it.
      if (said === "declined" ? r.of !== "older" : (JSON.parse(r.may) as Said[]).includes(said)) settle(a, id, said)
      return shown(a, find(db, id)!)
    },
    /** The person wrote something in this chat, or it is gone. With `of`: nobody has to answer that any more. */
    withdraw(a: Access, chat: string, of?: Shown["of"]): void {
      for (const r of open(chats.open(a))) if (r.chat === chat && (of === undefined || r.of === of)) settle(a, r.id, "withdrawn")
    },
    /** The same, only for what an answer had asked that is gone. In the caller's transaction, so that whoever reads the message knows. */
    withdrawLate(a: Access, chat: string): () => void {
      const db = chats.open(a), done = open(db).filter((r) => r.chat === chat && !waiting.has(key(a, r.id))).map((r) => settling(a, db, r.id, "withdrawn"))
      return () => { for (const f of done) f?.() }
    },
    /** What a bot asked about something that the person just decided anew, and what another one asked for its work. */
    withdrawOf(a: Access, bot: string, kinds: Shown["of"][]): void {
      const db = chats.open(a)
      for (const r of open(db)) if (kinds.includes(r.of) && (r.bot === bot || giversOf(db, r.message).includes(bot))) settle(a, r.id, "withdrawn")
    },
    /** An exception was made between two bots, so nobody waits for a yes to the same. */
    allowedNow(a: Access): void {
      for (const r of open(chats.open(a))) if (r.of === "browser" && allowed(a, r.chat, r.of, r.value)) settle(a, r.id, "once")
    },
    /** Whether they allowed exactly this command, and not only all of its kind. */
    saidYesTo: (a: Access, command: string): boolean => chats.open(a).prepare("SELECT 1 FROM commands c JOIN approvals x ON x.message = c.message AND x.part = c.part WHERE c.id = ? AND x.answer IN ('once', 'again')").get(command) !== undefined,
    /** Whether a question of this kind is open in a chat. */
    waits: (a: Access, chat: string, kind: Shown["of"]): boolean => open(chats.open(a)).some((r) => r.chat === chat && r.of === kind && isOpen(a, r)),
    /** They did what a bot asked for in its browser. False if it asked for nothing. */
    did(a: Access, chat: string): boolean {
      const all = open(chats.open(a)).filter((r) => r.chat === chat && r.of === "at-browser" && isOpen(a, r)) // one from before the server stopped waits for nothing
      for (const r of all) settle(a, r.id, "once")
      return all.length > 0
    },
    /** What they said last of something, if they did. */
    said: (a: Access, of: Shown["of"], value: string): Said | undefined => chats.open(a).prepare("SELECT answer FROM approvals WHERE of = ? AND value = ? AND answer IS NOT NULL AND answer <> 'withdrawn' ORDER BY at DESC, rowid DESC LIMIT 1").get(of, value)?.answer as Said | undefined,
    /** What a bot may do without asking. `chat`: only in some of its chats. `giver`: only in what that bot hands over. */
    always: (a: Access, bot: string): { of: Shown["of"]; value: string; title: string; chat: boolean; giver?: string }[] => {
      chats.bot(a, bot)
      return chats.open(a).prepare("SELECT of, value, title, min(chat IS NOT NULL) AS chat, giver FROM allowed WHERE bot = ? GROUP BY of, value, giver ORDER BY of, value, giver").all(bot).map(({ giver, ...r }) => ({ ...r, chat: r.chat === 1, ...(giver === null ? {} : { giver }) })) as never
    },
    /** What bots may do without asking in work that another one hands them, whichever bot that is. */
    forOthers: (a: Access): { of: Shown["of"]; value: string; title: string; doer: string; giver: string }[] =>
      chats.open(a).prepare("SELECT of, value, title, bot AS doer, giver FROM allowed WHERE giver IS NOT NULL GROUP BY of, value, bot, giver ORDER BY min(at), min(rowid)").all().map((r) => ({ ...r })) as never,
    /** What it was for is gone, so nobody's yes to it counts any more. In the transaction of whoever removes it. */
    forget(db: Db, of: Shown["of"], value: string): void {
      db.prepare("UPDATE approvals SET goes = 1 WHERE of = ? AND value = ? AND answer IS NULL").run(of, value) // a yes to what is asked just now is for this once
      const bots = db.prepare("DELETE FROM allowed WHERE of = ? AND value = ? RETURNING bot").all(of, value)
      for (const bot of new Set(bots.map((r) => r.bot as string))) news(db, bot)
    },
    /** The same for every command on this computer of the person's. */
    forgetAt(db: Db, runner: string): void {
      db.prepare("UPDATE approvals SET goes = 1 WHERE of IN ('command', 'site') AND target ->> 'runner' = ? AND answer IS NULL").run(runner)
      const bots = db.prepare("DELETE FROM allowed WHERE of IN ('command', 'site') AND target ->> 'runner' = ? RETURNING bot").all(runner)
      for (const bot of new Set(bots.map((r) => r.bot as string))) news(db, bot)
    },
    /** Also where it was said for one chat only. */
    takeBack(a: Access, bot: string, of: string, value: string, giver: string | null = null): void {
      chats.bot(a, bot)
      const db = chats.open(a)
      transaction(db, () => {
        const gone = db.prepare("DELETE FROM allowed WHERE bot = ? AND of = ? AND value = ? AND giver IS ?").run(bot, of, value, giver)
        if (gone.changes) news(db, bot)
      })
      chats.saved(a.space)
    },
  }
}
export type Approvals = ReturnType<typeof openApprovals>
