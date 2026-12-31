// A person's bots, their chats and the messages in them, as every app sees them.
// All of it belongs to one account, and is in that person's own space. Each
// change takes the next number there, `n`, in the same transaction. Nothing else
// says what an app has missed, so nothing may change any of it without that.
import { randomUUID } from "node:crypto"
import type { Bot, Chat, Choice, Did, Message, Update, Version } from "@fenir/protocol"
import { allBots, alterBot, botOf, cells, choiceOf, chosen, deleteBot, mayDelete, findBot, first, insertBot, versionsOf, type About, type Chosen, type Was } from "./bots.ts"
import { Refused } from "./commands.ts"
import { filesWith } from "./kept/rows.ts"
import { inUse } from "./reader/summaries.ts"
import { requestsOf } from "./tokens.ts"
import { emptyLog, NotFound, transaction, type Access, type Db, type Server } from "./storage.ts"

const page = 50, sessionsPage = 100, longestTitle = 200

type ChatRow = Chosen & { id: string; bot: string; kind: Chat["kind"]; n: number; title: string; created: number; active: number; read: number; next: string | null }
type MessageRow = {
  id: string; chat: string; n: number; created: number; text: string; sender: Message["from"]
  account: string | null; model: string | null; state: string | null; problem: string | null; until: number | null; since: string | null; count: string | null; kept: string | null; did: string | null
}
/** Something that a tool did, as it is saved: without its text, so that nothing forgotten stays here. */
export type DidId = { kind: Did["kind"]; id?: string }

export const nextN = (db: Db): number => db.prepare("UPDATE counter SET n = n + 1 RETURNING n").get()!.n as number
/** What a chat does changed, so apps get it again. */
export const touch = (db: Db, chat: string): void => { db.prepare("UPDATE chats SET n = ? WHERE id = ?").run(nextN(db), chat) }
/** Puts what a tool did to its answer. All that one did on the web is one thing, and all in the browser. */
export function addDid(db: Db, message: string, did: DidId): void {
  db.prepare("UPDATE messages SET did = CASE WHEN ?1 IN ('web', 'browsed') AND did LIKE '%\"' || ?1 || '\"%' THEN did ELSE json_insert(coalesce(did, '[]'), '$[#]', json(?2)) END, n = ?3 WHERE id = ?4").run({ 1: did.kind, 2: JSON.stringify(did), 3: nextN(db), 4: message })
}
/** What a tool did is shown in another way now, by the IDs. Each message counts by itself, since apps go on after the last count they had, and its chat too, for an app that has the messages from before. */
export function showAgain(db: Db, ...dids: string[]): void {
  for (const m of db.prepare("SELECT id, chat FROM messages WHERE did IS NOT NULL AND EXISTS (SELECT 1 FROM json_each(did) WHERE value ->> 'id' IN (SELECT value FROM json_each(?)))").all(JSON.stringify(dids))) {
    db.prepare("UPDATE messages SET n = ? WHERE id = ?").run(nextN(db), m.id!)
    touch(db, m.chat as string)
  }
}
/**
 * The person has read what was answered up to a message, or all of it. Whether that is news. Only answers that ended
 * count: nobody has read the end of one that is still being written, also when they wrote something after it.
 */
export const readTo = (db: Db, chat: string, created: number = Number.MAX_SAFE_INTEGER): boolean =>
  db.prepare("UPDATE chats SET read = r.upto FROM (SELECT max(created) AS upto FROM messages WHERE chat = ?1 AND sender = 'model' AND state <> 'writing' AND created <= ?2) r WHERE id = ?1 AND r.upto > read").run({ 1: chat, 2: created }).changes > 0
/** On one line, for lists. */
export const titleOf = (text: string): string => {
  const line = text.trim().split(/[\r\n]/, 1)[0]!.replace(/\p{Cc}/gu, " ").trim(), letters = [...line]
  return letters.length > 60 ? `${letters.slice(0, 59).join("")}…` : line
}

export function openChats(server: Server, now: () => number = Date.now) {
  /** Answers being written now, whole. They are saved only every second, so this is ahead of the database. */
  const live = new Map<string, { space: string; chat: string; text: string }>()
  const opened = new Set<string>()
  const shown = new Map<Did["kind"], (a: Access, id: string) => Did | undefined>([["searched", () => ({ kind: "searched" })], ["browsed", () => ({ kind: "browsed" })]])
  const openers: ((db: Db, space: string) => void)[] = [], listeners: ((space: string) => void)[] = []
  /** What goes with a chat or a bot, before its messages do. In the same transaction. Each gives what to do once that is saved. */
  type Goes = (db: Db, a: Access, what: { chat?: string; bot?: string }, keep: boolean) => () => void
  const goers: Goes[] = []

  function open(a: Access): Db {
    if (a.space !== server.personalSpace(a.person)) throw new NotFound() // nobody shares a bot or a chat
    const db = server.space(a)
    if (!opened.has(a.space)) {
      db.prepare("INSERT INTO starts (id, n) SELECT ?, n FROM counter").run(randomUUID())
      transaction(db, () => { if (!db.prepare("SELECT 1 FROM bots").get()) addWithChat(db, randomUUID(), first) })
      for (const f of openers) f(db, a.space)
      opened.add(a.space) // if any of it failed, the next one tries again
    }
    return db
  }
  /** Tells the apps. Only after the change is saved. */
  const saved = (space: string) => { for (const f of listeners) f(space) }

  /** A bot and its Bot Chat, which only ever come together. */
  function addWithChat(db: Db, id: string, o: About & { name: string }): void {
    insertBot(db, id, o, now())
    db.prepare("INSERT INTO chats (id, bot, kind, n, title, created, active) VALUES (?, ?, 'bot-chat', ?, '', ?, ?)").run(randomUUID(), id, nextN(db), now(), now())
  }
  function doing(a: Access, chat: string): Chat["doing"] {
    for (const [id, l] of live) if (l.space === a.space && l.chat === chat) return open(a).prepare("SELECT 1 FROM approvals WHERE message = ? AND answer IS NULL").get(id) ? "asks" : l.text ? "writing" : "thinking"
    return "nothing"
  }
  /** The last answer in a chat that isn't being written any more. Prepared once for all chats of a list. */
  const answers = (db: Db) => {
    const last = db.prepare("SELECT state, created FROM messages WHERE chat = ? AND sender = 'model' AND state <> 'writing' ORDER BY created DESC LIMIT 1")
    return (chat: string) => last.get(chat) as { state: NonNullable<Chat["ended"]>; created: number } | undefined
  }
  /** Up to where the summary goes that the model gets now. */
  const summaries = (db: Db) => {
    const last = db.prepare("SELECT upto FROM summaries WHERE chat = ? AND used IS NOT NULL ORDER BY upto DESC LIMIT 1")
    return (chat: string) => { const r = last.get(chat); return r ? { summary: { upto: r.upto as number } } : {} }
  }
  const chatOf = (a: Access, r: ChatRow, answered = answers(open(a)), summary = summaries(open(a))): Chat => { const now = doing(a, r.id), last = answered(r.id); return {
    id: r.id, bot: r.bot, kind: r.kind, n: r.n, title: r.title, model: choiceOf(r), created: r.created, active: r.active, doing: now, ended: now === "nothing" ? last?.state ?? null : null, read: r.read, answered: last?.created ?? null,
    ...summary(r.id), ...(r.next === null ? {} : { next: JSON.parse(r.next) }),
  } }
  const messageOf = (a: Access, r: MessageRow): Message => {
    const writing = live.get(r.id) // apps make IDs too, so another person can have the same one
    const all = { id: r.id, chat: r.chat, n: r.n, created: r.created, text: writing?.space === a.space ? writing.text : r.text }
    if (r.sender === "person") { const files = filesWith(open(a), now)(r.id); return { ...all, from: "person", ...(files.length ? { files } : {}) } }
    return {
      ...all, from: "model", model: { account: r.account!, model: r.model! }, state: r.state as never,
      ...(r.problem === null ? {} : { problem: r.problem }), ...(r.until === null ? {} : { until: r.until }), ...(r.since === null ? {} : { since: r.since }), ...(r.count === null ? {} : { count: JSON.parse(r.count) }),
      ...(r.did === null ? {} : { did: (JSON.parse(r.did) as DidId[]).flatMap((d) => shown.get(d.kind)?.(a, d.id ?? "") ?? []) }),
    }
  }
  function find(db: Db, chat: string): ChatRow {
    const row = db.prepare("SELECT * FROM chats WHERE id = ?").get(chat) as ChatRow | undefined
    if (!row) throw new NotFound()
    return row
  }
  function title(x: string): string {
    if (x.length > longestTitle || /\p{Cc}/u.test(x)) throw new Refused(`A title is one line of at most ${longestTitle} characters.`)
    return x.trim()
  }

  return {
    open, live, saved,
    /** Called with each space the first time this server opens it, before anyone reads it. */
    onOpen: (f: (db: Db, space: string) => void) => { openers.push(f) },
    /** How something of this kind that a tool did is shown now, by its ID. */
    showsDid: (kind: Did["kind"], f: (a: Access, id: string) => Did | undefined): void => { shown.set(kind, f) },
    onRemove: (f: Goes) => { goers.push(f) },
    /** Called after each saved change. */
    onChange: (f: (space: string) => void) => { listeners.push(f) },

    /** The oldest first. */
    bots: (a: Access): Bot[] => allBots(open(a)).map(botOf),
    bot: (a: Access, bot: string): Bot => botOf(findBot(open(a), bot)),
    /** Without a model it gets the one that their first bot has. If there is one with this ID already, it stays as it is. */
    makeBot(a: Access, id: string, o: About & { name: string }): Bot {
      const db = open(a)
      const made = transaction(db, () => {
        if (db.prepare("SELECT 1 FROM bots WHERE id = ?").get(id)) return false
        const model = o.model ?? choiceOf(allBots(db)[0]!)
        addWithChat(db, id, { ...o, ...(model ? { model } : {}) })
        return true
      })
      if (made) saved(a.space)
      return this.bot(a, id)
    },
    /** For each of its conversations, from the next message on. A model only for those without one of their own. */
    changeBot(a: Access, bot: string, o: About, was?: Was): Bot {
      const db = open(a)
      transaction(db, () => alterBot(db, bot, o, now(), was))
      saved(a.space)
      return this.bot(a, bot)
    },
    /** Whether it used a browser once. */
    /** Whether there is a message with this ID. */
    has: (a: Access, message: string): boolean => open(a).prepare("SELECT 1 FROM messages WHERE id = ?").get(message) !== undefined,
    browsed: (a: Access, bot: string): boolean => findBot(open(a), bot).browsed === 1,
    /** With all that is its own. Gives the chats there were, whose answers have to be ended. */
    mayRemoveBot(a: Access, bot: string, name: string): void { mayDelete(open(a), bot, name) },
    removeBot(a: Access, bot: string, name: string): string[] {
      const db = open(a)
      let after: (() => void)[] = []
      const chats = transaction(db, () => { mayDelete(db, bot, name); after = goers.map((f) => f(db, a, { bot }, false)); return deleteBot(db, bot, name) })
      for (const f of after) f()
      emptyLog(db)
      saved(a.space)
      return chats
    },
    /** What was in its texts before, the last one first. */
    versions(a: Access, bot: string): { personality: Version[]; instructions: Version[] } {
      const db = open(a), { id } = findBot(db, bot)
      return { personality: versionsOf(db, "personality", id), instructions: versionsOf(db, "instructions", id) }
    },

    /** A page of them, the one that was used last first. The Bot Chats all come with the first page. */
    list(a: Access, before?: string): { chats: Chat[]; next: string | null } {
      const db = open(a), [, active, row] = /^(\d{1,15})_(\d{1,15})$/.exec(before ?? "") ?? []
      if (before !== undefined && !row) throw new NotFound()
      const rows = db.prepare("SELECT rowid AS row, * FROM chats WHERE kind = 'session' AND (active, rowid) < (?1, ?2) ORDER BY active DESC, rowid DESC LIMIT ?3")
        .all({ 1: row ? Number(active) : Number.MAX_SAFE_INTEGER, 2: Number(row ?? 0), 3: sessionsPage + 1 }) as (ChatRow & { row: number })[]
      const some = rows.slice(0, sessionsPage), last = some.at(-1)
      const first = before === undefined ? db.prepare("SELECT * FROM chats WHERE kind = 'bot-chat' ORDER BY active DESC, rowid DESC").all() as ChatRow[] : [], answered = answers(db), summary = summaries(db)
      return { chats: [...first, ...some].map((r) => chatOf(a, r, answered, summary)), next: rows.length > sessionsPage ? `${last!.active}_${last!.row}` : null }
    },
    get: (a: Access, chat: string): Chat => chatOf(a, find(open(a), chat)),
    /** What answers in this chat now. */
    modelOf(a: Access, chat: string): Choice | null {
      const db = open(a), c = find(db, chat)
      return choiceOf(c) ?? choiceOf(findBot(db, c.bot))
    },
    /** The model it has or would have with this one of its own, null for its bot's. */
    wouldUse(a: Access, chat: string, model: Choice | null): Choice | null {
      const db = open(a)
      return model ?? choiceOf(findBot(db, find(db, chat).bot))
    },
    /** A new session. The app makes the ID. If it asks again because it got no answer, there is still one. `check` refuses a new one. */
    make(a: Access, id: string, bot: string, o: { title?: string; model?: Choice | null; check?(): void } = {}): Chat {
      const db = open(a), name = title(o.title ?? "")
      const made = transaction(db, () => {
        findBot(db, bot)
        if (db.prepare("SELECT 1 FROM gone WHERE chat = ?").get(id)) throw new Refused("This chat was deleted.")
        if (!db.prepare("SELECT 1 FROM chats WHERE id = ?").get(id)) o.check?.()
        return db.prepare("INSERT INTO chats (id, bot, kind, n, title, account, model, effort, fast, created, active) VALUES (?, ?, 'session', ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING")
          .run(id, bot, nextN(db), name, ...cells(o.model), now(), now()).changes
      })
      if (made) saved(a.space)
      const chat = this.get(a, id)
      if (chat.bot !== bot || chat.kind !== "session") throw new Refused("Another chat already has this ID.")
      return chat
    },
    /** `later`: the model only comes once a summary makes the chat fit, and the one it has stays until then. Any other choice ends that. */
    change(a: Access, chat: string, o: { title?: string; model?: Choice | null; later?: boolean }): Chat {
      const db = open(a)
      transaction(db, () => {
        const row = find(db, chat), model = o.model === undefined ? choiceOf(row) : o.model
        if (o.title !== undefined && row.kind === "bot-chat") throw new Refused("A Bot Chat goes by its bot's name.")
        if (!model && !choiceOf(findBot(db, row.bot)) && choiceOf(row)) throw new Refused("Its bot has no model yet. Choose one for the bot first.")
        const next = o.model === undefined ? row.next : o.later ? JSON.stringify({ model }) : null
        db.prepare(`UPDATE chats SET n = ?, title = ?, next = ?, ${chosen} WHERE id = ?`).run(nextN(db), o.title === undefined ? row.title : title(o.title), next, ...cells(o.later ? choiceOf(row) : model), chat)
      })
      saved(a.space)
      return this.get(a, chat)
    },
    /** On one device, so on all. A read that comes late, or twice, changes nothing. */
    read(a: Access, chat: string, message: string): Chat {
      const db = open(a), { created } = this.message(a, chat, message)
      if (transaction(db, () => { const news = readTo(db, chat, created); if (news) touch(db, chat); return news })) saved(a.space)
      return this.get(a, chat)
    },
    /** Only its ID stays, for apps that were away. What its requests cost stays too. */
    /** `first`: what happens with it, before the chat is gone. `keep`: its files stay. */
    remove(a: Access, chat: string, { first, keep = false }: { first?: () => void; keep?: boolean } = {}): void {
      const db = open(a)
      let after: (() => void)[] = []
      transaction(db, () => {
        if (find(db, chat).kind === "bot-chat") throw new Refused("A Bot Chat stays as long as its bot.")
        first?.()
        after = goers.map((f) => f(db, a, { chat }, keep))
        db.prepare("DELETE FROM chats WHERE id = ?").run(chat) // its messages go with it
        db.prepare("INSERT INTO gone (chat, n) VALUES (?, ?)").run(chat, nextN(db))
      })
      for (const f of after) f()
      emptyLog(db)
      saved(a.space)
    },
    /** The last 50, or the 50 before a message, oldest first. */
    messages(a: Access, chat: string, before?: string): { messages: Message[]; next: string | null } {
      const db = open(a)
      find(db, chat)
      const end = before === undefined ? Number.MAX_SAFE_INTEGER : db.prepare("SELECT created FROM messages WHERE id = ? AND chat = ?").get(before, chat)?.created as number | undefined
      if (end === undefined) throw new NotFound()
      const rows = db.prepare("SELECT * FROM messages WHERE chat = ? AND created < ? ORDER BY created DESC LIMIT ?").all(chat, end, page + 1) as MessageRow[], some = rows.slice(0, page)
      return { messages: some.reverse().map((r) => messageOf(a, r)), next: rows.length > page ? some[0]!.id : null }
    },

    summary(a: Access, chat: string): { upto: number; text: string } | null {
      const db = open(a)
      find(db, chat)
      const s = inUse(db, chat)
      return s ? { upto: s.upto, text: s.text } : null
    },
    /** What was asked in a chat, by the answers in it. */
    requests(a: Access, chat: string, before?: string): ReturnType<typeof requestsOf> {
      const db = open(a)
      find(db, chat)
      return requestsOf(db, chat, before)
    },
    /** Which chat a message is in. */
    chatOf(a: Access, message: string): string {
      const row = open(a).prepare("SELECT chat FROM messages WHERE id = ?").get(message)
      if (!row) throw new NotFound()
      return row.chat as string
    },
    message(a: Access, chat: string, message: string): Message {
      const db = open(a)
      find(db, chat)
      const row = db.prepare("SELECT * FROM messages WHERE id = ? AND chat = ?").get(message, chat) as MessageRow | undefined
      if (!row) throw new NotFound()
      return messageOf(a, row)
    },

    /** The number of the account's latest change. */
    at: (a: Access): number => open(a).prepare("SELECT n FROM counter").get()!.n as number,
    /** An app's place at the change `n`. A restart leaves it as good as it was. */
    placeAt: (a: Access, n: number): string => Buffer.from(JSON.stringify([open(a).prepare("SELECT id FROM starts ORDER BY nr DESC LIMIT 1").get()!.id, n])).toString("base64url"),
    /**
     * The change that a place is at. Undefined when these changes don't lead on from it: it is from
     * another server, or from after a backup that was put back. Then its start isn't known, or
     * ended with fewer changes. The numbers alone wouldn't show that once there are as many again.
     */
    placeOf(a: Access, place: string): number | undefined {
      let parts: unknown
      try { parts = JSON.parse(Buffer.from(place, "base64url").toString("utf8")) } catch { return undefined }
      if (!Array.isArray(parts) || parts.length !== 2 || typeof parts[0] !== "string" || !Number.isSafeInteger(parts[1]) || parts[1] < 0) return undefined
      const last = open(a).prepare("SELECT coalesce((SELECT n FROM starts WHERE nr > s.nr ORDER BY nr LIMIT 1), (SELECT n FROM counter)) AS n FROM starts s WHERE id = ?").get(parts[0])
      return last && parts[1] <= (last.n as number) ? parts[1] : undefined
    },
    /** How many things changed after `n`, and how much text is in them. */
    missed(a: Access, n: number): { changes: number; text: number } {
      const r = open(a).prepare(`
        SELECT (SELECT count(*) FROM bots WHERE n > ?1) + (SELECT count(*) FROM chats WHERE n > ?1) + (SELECT count(*) FROM gone WHERE n > ?1) + (SELECT count(*) FROM gone_bots WHERE n > ?1) + count(*) AS changes, total(octet_length(text)) AS text
        FROM messages WHERE n > ?1`).get({ 1: n })!
      return { changes: Number(r.changes), text: Number(r.text) }
    },
    /** The chats and the bots that were deleted after `n`. A bot's chats aren't named. */
    goneSince(a: Access, n: number): { gone: string[]; bots: string[] } {
      const db = open(a)
      return { gone: db.prepare("SELECT chat FROM gone WHERE n > ? ORDER BY n").all(n).map((r) => r.chat as string), bots: db.prepare("SELECT bot FROM gone_bots WHERE n > ? ORDER BY n").all(n).map((r) => r.bot as string) }
    },
    /** The first few things that changed after `n`, each as it is now. */
    since(a: Access, n: number): { n: number; update: Update }[] {
      const db = open(a)
      const rows = db.prepare(`
        SELECT n, id, 'bot' AS kind FROM bots WHERE n > ?1 UNION ALL SELECT n, id, 'chat' FROM chats WHERE n > ?1 UNION ALL SELECT n, id, 'message' FROM messages WHERE n > ?1
        UNION ALL SELECT n, chat, 'gone' FROM gone WHERE n > ?1 UNION ALL SELECT n, bot, 'bot-gone' FROM gone_bots WHERE n > ?1 ORDER BY n LIMIT 20`).all({ 1: n }) as { n: number; id: string; kind: "bot" | "chat" | "message" | "gone" | "bot-gone" }[]
      return rows.map(({ n, id, kind }) => ({
        n, update: kind === "gone" ? { kind, chat: id }
          : kind === "bot-gone" ? { kind, bot: id }
          : kind === "bot" ? { kind, bot: botOf(findBot(db, id)) }
          : kind === "chat" ? { kind, chat: chatOf(a, find(db, id)) }
          : { kind, message: messageOf(a, db.prepare("SELECT * FROM messages WHERE id = ?").get(id) as MessageRow) },
      }))
    },
  }
}
export type Chats = ReturnType<typeof openChats>
