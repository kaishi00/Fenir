// A person's bots, their chats and the messages in them, as every app sees them.
// All of it belongs to one account, and is in that person's own space. Each
// change takes the next number there, `n`, in the same transaction. Nothing else
// says what an app has missed, so nothing may change any of it without that.
import { randomUUID } from "node:crypto"
import type { AnswerStep, Bot, Card, Chat, Choice, Did, Exception, Message, ModelRef, Task, Update, Version } from "@fenir/protocol"
import { allBots, alterBot, botOf, cells, choiceOf, chosen, deleteBot, dropPicture, mayDelete, orderBots, findBot, first, insertBot, pictureOf, putPicture, versionsOf, type About, type Chosen, type Was } from "./bots.ts"
import { Refused } from "./commands.ts"
import { zoneNow } from "./days.ts"
import { worksFor } from "./handing.ts"
import { nameTo } from "./long/store.ts"
import { readable } from "./memory/readable.ts"
import { filesWith } from "./kept/rows.ts"
import { inUse } from "./reader/summaries.ts"
import { requestsOf, usedByTask } from "./tokens.ts"
import { begun, blockedBy, settle, topicOf } from "./together.ts"
import { waitingIn } from "./waiting.ts"
import { emptyLog, NotFound, transaction, type Access, type Db, type Server } from "./storage.ts"
import { stepsOf, works } from "./steps.ts"
import { lastWords } from "./turns.ts"

/** Takes a transaction back whose answer is all that was wanted. */
const undone = new Error("undone")

/** What an answer says that was cut off by a stop of the server. */
export const cutOff = "Fenir stopped while this was being written."
/** The same, if that happened again and again, so that it may be this answer that does it. */
export const brokeOften = "Fenir stopped unexpectedly more than once while this was being written."
const page = 50, sessionsPage = 100, longestTitle = 200

type ChatRow = Chosen & { id: string; bot: string; kind: Chat["kind"]; n: number; title: string; created: number; active: number; read: number; next: string | null; parent: string | null }
type MessageRow = {
  id: string; chat: string; n: number; created: number; text: string; sender: Message["from"]
  account: string | null; model: string | null; state: string | null; problem: string | null; until: number | null; since: string | null; count: string | null; kept: string | null; did: string | null; card: string | null; said: string | null; written: number | null
}
/** Something that a tool did, as it is saved: without its text, so that nothing forgotten stays here. */
export type DidId = { kind: Did["kind"]; id?: string; /** A file that a page gave, and not one that the bot wrote. */ page?: true; /** One from the folder of its commands. */ folder?: true }

export const nextN = (db: Db): number => db.prepare("UPDATE counter SET n = n + 1 RETURNING n").get()!.n as number
/** What a chat does changed, so apps get it again. */
export const touch = (db: Db, chat: string): void => { db.prepare("UPDATE chats SET n = ? WHERE id = ?").run(nextN(db), chat) }
/** Puts what a tool did to its answer. All that one did on the web is one thing, and all in the browser. */
export function addDid(db: Db, message: string, did: DidId): void {
  db.prepare("UPDATE messages SET did = CASE WHEN ?1 IN ('web', 'browsed') AND did LIKE '%\"' || ?1 || '\"%' THEN did ELSE json_insert(coalesce(did, '[]'), '$[#]', json(?2)) END, n = ?3 WHERE id = ?4").run({ 1: did.kind, 2: JSON.stringify(did), 3: nextN(db), 4: message })
}
/** What a tool did is shown in another way now, by the IDs. Each message counts by itself, since apps go on after the last count they had, and its chat too, for an app that has the messages from before. */
export function showAgain(db: Db, ...dids: string[]): void {
  for (const m of db.prepare("SELECT id, chat FROM messages WHERE did IS NOT NULL AND EXISTS (SELECT 1 FROM json_each(did) WHERE value ->> 'id' IN (SELECT value FROM json_each(?)))").all(JSON.stringify(dids))) again(db, m.id as string, m.chat as string)
}
/** A message is shown in another way now. */
export function again(db: Db, message: string, chat: string): void {
  db.prepare("UPDATE messages SET n = ? WHERE id = ?").run(nextN(db), message)
  touch(db, chat)
}
/** The same for a task that has another name now, or is gone: what its bot did, what it asked about it, and what came of it. */
function showTask(db: Db, task: string): void {
  showAgain(db, task, ...db.prepare("SELECT id FROM approvals WHERE of = 'resume' AND value = ?").all(task).map((r) => r.id as string))
  for (const m of db.prepare("SELECT id, chat FROM messages WHERE sender = 'fenir' AND card ->> 'task' = ?").all(task)) {
    db.prepare("UPDATE messages SET n = ? WHERE id = ?").run(nextN(db), m.id!)
    touch(db, m.chat as string)
  }
}
/** A task's title for a model. What the person had their bot forget can be in it too, and then all of what it was to do is hidden, see forget.ts. */
export function titleFor(db: Db, task: string | null, title: string): string {
  const goal = db.prepare("SELECT id FROM messages WHERE chat = ? AND sender = 'fenir' ORDER BY created LIMIT 1").get(task)
  return goal ? (db.prepare("SELECT 1 FROM hidden WHERE message = ?").get(goal.id!) ? "[removed by the person]" : title) : "[deleted]"
}
/**
 * The person has read what was answered up to a message, or all of it. Whether that is news. Only answers that ended
 * count: nobody has read the end of one that is still being written, also when they wrote something after it. What came
 * after that one began waits for its end too, or the answer would count as read with it.
 */
/** What Fenir says to the person counts too, such as that a task needs them. What it says to a bot doesn't, and neither does what the bot will tell them itself. */
const isNews = "((sender = 'model' AND state <> 'writing') OR (sender = 'fenir' AND wakes = 0 AND card ->> 'then' IS NULL))"
/** In SQL, for the chat whose ID is `chat`: 1 if it has news that the person hasn't read. */
export const isUnread = (chat: string) => `EXISTS (SELECT 1 FROM messages JOIN chats ch ON ch.id = messages.chat WHERE messages.chat = ${chat} AND ${isNews} AND messages.created > ch.read)`
export const readTo = (db: Db, chat: string, created: number = Number.MAX_SAFE_INTEGER): boolean =>
  db.prepare(`UPDATE chats SET read = r.upto FROM (SELECT max(created) AS upto FROM messages WHERE chat = ?1 AND ${isNews} AND created <= ?2 AND created < coalesce((SELECT min(created) FROM messages WHERE chat = ?1 AND sender = 'model' AND state = 'writing'), created + 1)) r WHERE id = ?1 AND r.upto > read`).run({ 1: chat, 2: created }).changes > 0
/** Later than every other message of its chat, also when the clock was set back. */
export const nextTime = (db: Db, chat: string, now: number): number => Math.max(now, Number(db.prepare("SELECT max(created) AS last FROM messages WHERE chat = ?").get(chat)!.last ?? 0) + 1)
/** Whether the last thing in the chat is something that the bot has to answer: what the person said, or what Fenir tells the bot. What Fenir tells the person isn't. `firm`: only what it would be woken for. */
export const owed = (db: Db, chat: string, firm = false): boolean => {
  const last = db.prepare("SELECT sender FROM messages WHERE chat = ? AND (sender <> 'fenir' OR wakes = 1 OR wakes = ?) ORDER BY created DESC LIMIT 1").get(chat, firm ? 1 : 2)
  return last !== undefined && last.sender !== "model"
}
/** Something that Fenir itself says in a chat. In the caller's transaction. `wakes`: it is there for the bot to answer. 2: it counts only while a task goes on, and wakes nothing. 3: it is about finished work, and the bot that began that hears of it. `outside`: it can hold what strangers wrote. With the card is saved which answer was still written then. */
export function fenirSays(db: Db, chat: string, card: object, o: { now: number; text?: string; wakes?: boolean | 2 | 3; outside?: boolean | 2 }): { id: string; created: number } {
  const id = randomUUID(), created = nextTime(db, chat, o.now), during = db.prepare("SELECT id FROM messages WHERE chat = ? AND sender = 'model' AND state = 'writing' ORDER BY created DESC LIMIT 1").get(chat)?.id
  touch(db, chat)
  db.prepare("INSERT INTO messages (id, chat, n, created, text, sender, card, wakes, outside, zone) VALUES (?, ?, ?, ?, ?, 'fenir', ?, ?, ?, ?)").run(id, chat, nextN(db), created, o.text ?? "", JSON.stringify({ ...card, during }), Number(o.wakes ?? false), Number(o.outside ?? false), zoneNow(db))
  const { task, from } = card as { task?: string | null; from?: string }
  if (o.text && (task ?? from)) nameTo(db, (task ?? from)!, chat, o.text)
  return { id, created }
}
/** On one line, for lists. */
export const titleOf = (text: string): string => {
  const line = text.trim().split(/[\r\n]/, 1)[0]!.replace(/\p{Cc}/gu, " ").trim(), letters = [...line]
  return letters.length > 60 ? `${letters.slice(0, 59).join("")}…` : line
}

/** What a task is to do, as models may read it. */
export function goalOf(db: Db, chat: string): string {
  const m = db.prepare("SELECT id, text FROM messages WHERE chat = ? AND sender = 'fenir' ORDER BY created LIMIT 1").get(chat)
  return m ? readable(db)(m.id as string, m.text as string) : ""
}

export function openChats(server: Server, now: () => number = Date.now) {
  /** Answers being written now, whole. `thinking`: since when their model shows that it thinks. They are saved only every second, so this is ahead of the database. */
  const live = new Map<string, { space: string; chat: string; text: string; thinking?: number; /** It saw a file that is deleted now, so what it thinks isn't saved. */ private?: true; /** How many were deleted. */ gone?: number }>()
  const opened = new Map<string, Db>()
  const shown = new Map<Did["kind"], (a: Access, id: string, did: DidId) => Did | undefined>([["searched", () => ({ kind: "searched" })], ["browsed", () => ({ kind: "browsed" })]])
  /** A card can change after it was sent, as when what it is about gets another name. */
  const cards = new Map<string, (a: Access, card: never, text: string) => { card: Card; text?: string }>()
  const openers: ((db: Db, space: string, broke: boolean) => void)[] = [], listeners: ((space: string) => void)[] = []
  /** What goes with a chat or a bot, before its messages do. In the same transaction. Each gives what to do once that is saved. */
  type Goes = (db: Db, a: Access, what: { chat?: string; bot?: string }, keep: boolean) => () => void
  const goers: Goes[] = []

  function open(a: Access): Db {
    if (a.space !== server.personalSpace(a.person)) throw new NotFound() // nobody shares a bot or a chat
    const db = server.space(a)
    if (!opened.has(a.space)) {
      const broke = db.prepare("SELECT ended FROM starts ORDER BY nr DESC LIMIT 1").get()?.ended === null
      db.prepare("INSERT INTO starts (id, n) SELECT ?, n FROM counter").run(randomUUID())
      transaction(db, () => { if (!db.prepare("SELECT 1 FROM bots").get()) addWithChat(db, randomUUID(), first) })
      for (const f of openers) f(db, a.space, broke)
      opened.set(a.space, db) // if any of it failed, the next one tries again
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
    for (const [id, l] of live) if (l.space === a.space && l.chat === chat) return open(a).prepare("SELECT 1 FROM approvals WHERE message = ? AND answer IS NULL AND of <> 'resume'").get(id) || (shown.get("browsed")?.(a, id, { kind: "browsed", id }) as { yours?: true } | undefined)?.yours ? "asks" : l.text ? "writing" : "thinking"
    return "nothing"
  }
  /** The last answer in a chat that isn't being written any more, and the last thing that the person can read. Prepared once for all chats of a list. */
  const answers = (db: Db) => {
    const last = db.prepare("SELECT state FROM messages WHERE chat = ? AND sender = 'model' AND state <> 'writing' ORDER BY created DESC LIMIT 1")
    const news = db.prepare(`SELECT max(created) AS created FROM messages WHERE chat = ? AND ${isNews}`)
    return (chat: string) => ({ state: last.get(chat)?.state as Chat["ended"] ?? null, created: news.get(chat)!.created as number | null })
  }
  /** Up to where the summary goes that the model gets now. */
  const summaries = (db: Db) => {
    const last = db.prepare("SELECT upto FROM summaries WHERE chat = ? AND used IS NOT NULL ORDER BY upto DESC LIMIT 1")
    return (chat: string) => { const r = last.get(chat); return r ? { summary: { upto: r.upto as number } } : {} }
  }
  /** Only for one that another bot handed over. */
  function handedBy(db: Db, chat: string): Pick<Task, "giver" | "allowed"> {
    const giver = worksFor(db, chat)?.giver
    return giver ? { giver, allowed: db.prepare("SELECT DISTINCT h.of FROM exceptions_used u JOIN exceptions h ON h.id = u.exception WHERE u.chat = ? ORDER BY h.of").all(chat).map((r) => r.of as Exception["of"]) } : {}
  }
  /** Of one that is blocked. */
  function needsOf(db: Db, chat: string): Pick<Task, "needs" | "can"> {
    const open = blockedBy(db, chat).filter((b) => b.state !== "done")
    return { needs: open.flatMap((b) => b.task ?? []), ...(open.length ? {} : { can: true }) }
  }
  /** Its goal is what models may read of it. */
  function taskOf(db: Db, chat: string, from: string): Task {
    const t = db.prepare("SELECT state, why, until, most, ended, together AS \"group\" FROM tasks WHERE chat = ?").get(chat) as unknown as Omit<Task, "from" | "goal" | "used" | "last" | "waits" | "code">
    const run = db.prepare("SELECT schedule FROM comings WHERE task = ?").get(chat) as { schedule: string } | undefined
    const m = db.prepare("SELECT id, text FROM messages WHERE chat = ? AND sender = 'model' AND text <> '' ORDER BY created DESC LIMIT 1").get(chat)
    const last = m ? lastWords(db, m.id as string, m.text as string).trim() : "", expects = db.prepare("SELECT what FROM event_waits WHERE chat = ? AND over IS NULL ORDER BY nr").all(chat).map((w) => w.what as string)
    const code = db.prepare("SELECT c.repository, coalesce(r.name, c.name) AS name, c.branch FROM copies c LEFT JOIN repositories r ON r.id = c.repository WHERE c.chat = ?").get(chat) as unknown as Task["code"]
    const topic = t.group === null ? undefined : topicOf(db, t.group)
    return { from, goal: goalOf(db, chat), ...t, ...(topic === undefined ? {} : { topic }), most: t.most || null, used: usedByTask(db, chat), last: [...last.slice(0, 400)].slice(0, 200).join(""), waits: db.prepare("SELECT of FROM waits WHERE chat = ? AND over IS NULL ORDER BY nr").all(chat).map((w) => w.of as string), ...(t.why === "others" && begun(db, chat) ? { begun: true } : {}), ...(t.why === "before" ? needsOf(db, chat) : {}), ...run, ...handedBy(db, chat), ...(code ? { code } : {}), ...(expects.length ? { expects } : {}) }
  }
  const clock = now // `now` in there is what it does now
  const chatOf = (a: Access, r: ChatRow, answered = answers(open(a)), summary = summaries(open(a))): Chat => { const now = doing(a, r.id), last = answered(r.id), waiting = waitingIn(open(a), r.id, clock); return {
    id: r.id, bot: r.bot, kind: r.kind, n: r.n, title: r.title, model: choiceOf(r), created: r.created, active: r.active, doing: now, ended: now === "nothing" ? last.state : null, read: r.read, answered: last.created,
    ...summary(r.id), ...(r.next === null ? {} : { next: JSON.parse(r.next) }), ...(waiting.length ? { waiting } : {}), ...(r.kind === "task" ? { task: taskOf(open(a), r.id, r.parent!) } : {}),
  } }
  const messageOf = (a: Access, r: MessageRow): Message => {
    const did = r.did === null ? {} : { did: (JSON.parse(r.did) as DidId[]).flatMap((d) => shown.get(d.kind)?.(a, d.id ?? "", d) ?? []) }
    const found = live.get(r.id), writing = found?.space === a.space ? found : undefined // apps make IDs too, so another person can have the same one
    const all = { id: r.id, chat: r.chat, n: r.n, created: r.created, text: writing ? writing.text : r.text }
    if (r.sender === "person") {
      const picked = open(a).prepare("SELECT s.skill AS id, k.name FROM skill_picks s LEFT JOIN skills k ON k.id = s.skill WHERE s.message = ? ORDER BY s.nr").all(r.id) as { id: string | null; name: string | null }[]
      const files = filesWith(open(a), now)(r.id)
      return { ...all, from: "person", ...(files.length ? { files } : {}), ...(picked.length ? { skills: picked.map((p) => ({ ...p })) } : {}) }
    }
    if (r.sender === "fenir") {
      const { during, ...card } = JSON.parse(r.card!) as Card & { during?: string }
      return { ...all, from: "fenir", card, ...did, ...cards.get(card.kind)?.(a, card as never, all.text), ...(during === undefined ? {} : { during }) }
    }
    const work = works(open(a))(r, writing?.thinking)
    return {
      ...all, from: "model", model: { account: r.account!, model: r.model! }, state: r.state as never,
      ...(r.problem === null ? {} : { problem: r.problem }), ...(r.until === null ? {} : { until: r.until }), ...(r.since === null ? {} : { since: r.since }), ...(r.count === null ? {} : { count: JSON.parse(r.count) }),
      ...did,
      ...(work ? { work } : {}), ...(r.said === null ? {} : { said: JSON.parse(r.said) }),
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
    /** `broke`: the server wasn't stopped on purpose the last time. */
    onOpen: (f: (db: Db, space: string, broke: boolean) => void) => { openers.push(f) },
    /** The server stops on purpose. Last, so that what goes wrong in there counts as well. */
    close(): void { for (const db of opened.values()) if (db.isOpen) db.prepare("UPDATE starts SET ended = ? WHERE nr = (SELECT max(nr) FROM starts)").run(now()) },
    /** How something of this kind that a tool did is shown now, by its ID. */
    showsDid: (kind: Did["kind"], f: (a: Access, id: string, did: DidId) => Did | undefined): void => { shown.set(kind, f) },
    showsCard<K extends Card["kind"]>(kind: K, f: (a: Access, card: Extract<Card, { kind: K }>, text: string) => { card: Card; text?: string }): void { cards.set(kind, f) },
    onRemove: (f: Goes) => { goers.push(f) },
    /** Called after each saved change. */
    onChange: (f: (space: string) => void) => { listeners.push(f) },

    /** The oldest first. */
    bots: (a: Access): Bot[] => allBots(open(a)).map(botOf),
    hasBot: (a: Access, bot: string): boolean => open(a).prepare("SELECT 1 FROM bots WHERE id = ?").get(bot) !== undefined,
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
    /** What `f` says of the chat of a bot that was just made and that nobody set anything for. Nothing of it stays. */
    asNew<T>(a: Access, { account, model }: ModelRef, f: (chat: string) => T): T {
      const db = open(a), id = randomUUID()
      let said: { it: T } | undefined
      try {
        transaction(db, () => { addWithChat(db, id, { name: "New", model: { account, model } }); said = { it: f(botOf(findBot(db, id)).chat) }; throw undone })
      } catch (e) { if (e !== undone) throw e }
      return said!.it
    },
    /** For each of its conversations, from the next message on. A model only for those without one of their own. */
    changeBot(a: Access, bot: string, o: About, was?: Was): Bot {
      const db = open(a)
      transaction(db, () => alterBot(db, bot, o, now(), was))
      saved(a.space)
      return this.bot(a, bot)
    },
    /** The ones named first, in this order. */
    orderBots(a: Access, order: string[]): Bot[] {
      const db = open(a)
      if (transaction(db, () => orderBots(db, order))) saved(a.space)
      return this.bots(a)
    },
    /** Whether there is a message with this ID. */
    has: (a: Access, message: string): boolean => open(a).prepare("SELECT 1 FROM messages WHERE id = ?").get(message) !== undefined,
    /** Whether it used a browser once, or another one may have for what it handed over. */
    browsed: (a: Access, bot: string): boolean => findBot(open(a), bot).browsed === 1 || open(a).prepare("SELECT 1 FROM tasks t JOIN chats c ON c.id = t.chat JOIN bots b ON b.id = c.bot WHERE t.giver = ?1 AND b.browsed = 1 UNION ALL SELECT 1 FROM works_for w LEFT JOIN messages m ON m.id = w.message JOIN chats c ON c.id = coalesce(w.chat, m.chat) JOIN bots b ON b.id = c.bot WHERE w.giver = ?1 AND b.browsed = 1 LIMIT 1").get({ 1: bot }) !== undefined,
    /** Without `picture`, it has its face again. Its bytes come in one piece, since both are small. */
    pictureBot(a: Access, bot: string, id: string, picture?: { still: Buffer; moving: Buffer | null; color: string | null }): Bot {
      const db = open(a)
      if (transaction(db, () => (picture ? putPicture(db, bot, { id, ...picture }) : dropPicture(db, bot, id)))) { emptyLog(db); saved(a.space) }
      return this.bot(a, bot)
    },
    picture: (a: Access, bot: string, id: string, moving: boolean) => pictureOf(open(a), bot, id, moving),
    /** With all that is its own. Gives the chats there were, whose answers have to be ended. */
    mayRemoveBot(a: Access, bot: string, name: string): void { mayDelete(open(a), bot, name) },
    removeBot(a: Access, bot: string, name: string): string[] {
      const db = open(a)
      let after: (() => void)[] = []
      const chats = transaction(db, () => { mayDelete(db, bot, name); after = goers.map((f) => f(db, a, { bot }, false)); 
        const tasks = db.prepare("SELECT id FROM chats WHERE bot = ?1 AND kind = 'task' UNION SELECT chat FROM tasks WHERE giver = ?1").all({ 1: bot }).map((t) => t.id as string)
        for (const t of tasks) for (const w of settle(db, t, "deleted", now())) touch(db, w.chat) // another bot's can wait for one of them
        for (const t of tasks) showTask(db, t)
        const others = db.prepare("SELECT t.chat FROM tasks t JOIN chats c ON c.id = t.chat WHERE t.giver = ?1 AND c.bot <> ?1").all({ 1: bot }).map((t) => t.chat as string)
        for (const t of others) { after.push(...goers.map((f) => f(db, a, { chat: t }, false))); db.prepare("INSERT INTO gone (chat, n) VALUES (?, ?)").run(t, nextN(db)) }
        return [...others, ...deleteBot(db, bot, name)]
      })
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
      const first = before === undefined ? db.prepare("SELECT * FROM chats WHERE kind = 'bot-chat' ORDER BY active DESC, rowid DESC").all() as ChatRow[] : []
      if (before === undefined) first.push(...db.prepare("SELECT c.* FROM chats c JOIN tasks t ON t.chat = c.id WHERE t.state IN ('queued', 'running', 'waiting') AND c.id NOT IN (SELECT chat FROM wakes) ORDER BY t.nr").all() as ChatRow[])
      const answered = answers(db), summary = summaries(db)
      return { chats: [...first, ...some].map((r) => chatOf(a, r, answered, summary)), next: rows.length > sessionsPage ? `${last!.active}_${last!.row}` : null }
    },
    there: (a: Access, chat: string): boolean => open(a).prepare("SELECT 1 FROM chats WHERE id = ?").get(chat) !== undefined,
    get: (a: Access, chat: string): Chat => chatOf(a, find(open(a), chat)),
    /** The first of its bot's last words, for the person's own lists and never for a model. */
    saidIn: (a: Access, chat: string): string => (open(a).prepare("SELECT substr(text, 1, 300) AS said FROM messages WHERE chat = ? AND (sender = 'model' OR card ->> 'kind' = 'found') AND text <> '' ORDER BY created DESC LIMIT 1").get(chat)?.said ?? "") as string,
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
        if (o.title !== undefined && row.kind === "task") showTask(db, chat)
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
    /** The tasks that belong to a chat, which go with it. */
    tasksOf: (a: Access, chat: string): string[] => open(a).prepare("WITH RECURSIVE all_of (id) AS (SELECT id FROM chats WHERE parent = ? UNION SELECT c.id FROM chats c JOIN all_of p ON c.parent = p.id) SELECT id FROM all_of").all(chat).map((r) => r.id as string),
    /** Only its ID stays, for apps that were away. What its requests cost stays too. */
    /** `first`: what happens with it, before the chat is gone. `keep`: its files stay. */
    remove(a: Access, chat: string, { first, keep = false }: { first?: () => void; keep?: boolean } = {}): void {
      const db = open(a)
      let after: (() => void)[] = []
      transaction(db, () => {
        if (find(db, chat).kind === "bot-chat") throw new Refused("A Bot Chat stays as long as its bot.")
        first?.()
        const tasks = this.tasksOf(a, chat)
        for (const x of [chat, ...tasks]) for (const w of settle(db, x, "deleted", now())) touch(db, w.chat) // while it is still known who waits for it
        for (const task of tasks) db.prepare("INSERT INTO gone (chat, n) VALUES (?, ?)").run(task, nextN(db))
        after = goers.map((f) => f(db, a, { chat }, keep))
        db.prepare("DELETE FROM chats WHERE id = ?").run(chat) // its messages go with it
        showTask(db, chat)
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

    /** How an answer came about. */
    steps(a: Access, chat: string, message: string): AnswerStep[] {
      const { id } = this.message(a, chat, message)
      return stepsOf(open(a), id)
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
        SELECT (SELECT count(*) FROM bots WHERE n > ?1) + (SELECT count(*) FROM chats WHERE n > ?1 AND id NOT IN (SELECT chat FROM wakes)) + (SELECT count(*) FROM gone WHERE n > ?1) + (SELECT count(*) FROM gone_bots WHERE n > ?1) + count(*) AS changes, total(octet_length(text)) AS text
        FROM messages WHERE n > ?1 AND chat NOT IN (SELECT chat FROM wakes)`).get({ 1: n })!
      return { changes: Number(r.changes), text: Number(r.text) }
    },
    /** The chats and the bots that were deleted after `n`. A bot's chats aren't named. */
    goneSince(a: Access, n: number): { gone: string[]; bots: string[] } {
      const db = open(a)
      return { gone: db.prepare("SELECT chat FROM gone WHERE n > ? ORDER BY n").all(n).map((r) => r.chat as string), bots: db.prepare("SELECT bot FROM gone_bots WHERE n > ? ORDER BY n").all(n).map((r) => r.bot as string) }
    },
    /** The first few things that changed after `n`, without a bot's own looks at what is due, each as it is now. */
    since(a: Access, n: number): { n: number; update: Update }[] {
      const db = open(a)
      const rows = db.prepare(`
        SELECT n, id, 'bot' AS kind FROM bots WHERE n > ?1 UNION ALL SELECT n, id, 'chat' FROM chats WHERE n > ?1 AND id NOT IN (SELECT chat FROM wakes) UNION ALL SELECT n, id, 'message' FROM messages WHERE n > ?1 AND chat NOT IN (SELECT chat FROM wakes)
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
