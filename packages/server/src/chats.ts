// A person's bots, their chats and the messages in them, as every app sees them.
// All of it belongs to one account, and is in that person's own space. Each
// change takes the next number there, `n`, in the same transaction. Nothing else
// says what an app has missed, so nothing may change any of it without that.
import { randomUUID } from "node:crypto"
import type { Bot, Chat, Message, ModelRef, Update } from "@fenir/protocol"
import { Refused } from "./commands.ts"
import { NotFound, transaction, type Access, type Db, type Server } from "./storage.ts"

const page = 50, longestTitle = 200

type BotRow = { id: string; n: number; name: string; account: string | null; model: string | null; chat: string }
type ChatRow = { id: string; bot: string; kind: Chat["kind"]; n: number; title: string; account: string | null; model: string | null; created: number; active: number }
type MessageRow = {
  id: string; chat: string; n: number; created: number; text: string; sender: Message["from"]
  account: string | null; model: string | null; state: string | null; problem: string | null; count: string | null; kept: string | null
}

export const nextN = (db: Db): number => db.prepare("UPDATE counter SET n = n + 1 RETURNING n").get()!.n as number
/** On one line, for lists. */
export const titleOf = (text: string): string => {
  const line = text.trim().split("\n", 1)[0]!.trim(), letters = [...line]
  return letters.length > 60 ? `${letters.slice(0, 59).join("")}…` : line
}

export function openChats(server: Server, now: () => number = Date.now) {
  /** Answers being written now, whole. They are saved only every second, so this is ahead of the database. */
  const live = new Map<string, { space: string; chat: string; text: string }>()
  const opened = new Set<string>()
  const openers: ((db: Db, space: string) => void)[] = [], listeners: ((space: string) => void)[] = []

  function open(a: Access): Db {
    if (a.space !== server.personalSpace(a.person)) throw new NotFound() // nobody shares a bot or a chat
    const db = server.space(a)
    if (!opened.has(a.space)) {
      transaction(db, () => { if (!db.prepare("SELECT 1 FROM bots").get()) insertBot(db, "Fenir") })
      for (const f of openers) f(db, a.space)
      opened.add(a.space) // if any of it failed, the next one tries again
    }
    return db
  }
  /** Tells the apps. Only after the change is saved. */
  const saved = (space: string) => { for (const f of listeners) f(space) }

  const refOf = (r: { account: string | null; model: string | null }): ModelRef | null => r.account === null ? null : { account: r.account, model: r.model! }
  const botRows = "SELECT b.id, b.n, b.name, b.account, b.model, c.id AS chat FROM bots b JOIN chats c ON c.bot = b.id AND c.kind = 'bot-chat'"
  const botOf = (r: BotRow): Bot => ({ id: r.id, n: r.n, name: r.name, model: refOf(r), chat: r.chat })
  function findBot(db: Db, bot: string): BotRow {
    const row = db.prepare(`${botRows} WHERE b.id = ?`).get(bot) as BotRow | undefined
    if (!row) throw new NotFound()
    return row
  }
  /** A bot and its Bot Chat, which only ever come together. */
  function insertBot(db: Db, name: string): string {
    const id = randomUUID()
    db.prepare("INSERT INTO bots (id, n, name, created) VALUES (?, ?, ?, ?)").run(id, nextN(db), name, now())
    db.prepare("INSERT INTO chats (id, bot, kind, n, title, created, active) VALUES (?, ?, 'bot-chat', ?, '', ?, ?)").run(randomUUID(), id, nextN(db), now(), now())
    return id
  }
  const chatOf = (r: ChatRow): Chat => ({
    id: r.id, bot: r.bot, kind: r.kind, n: r.n, title: r.title, model: refOf(r), created: r.created, active: r.active,
  })
  const messageOf = (a: Access, r: MessageRow): Message => {
    const writing = live.get(r.id) // apps make IDs too, so another person can have the same one
    const all = { id: r.id, chat: r.chat, n: r.n, created: r.created, text: writing?.space === a.space ? writing.text : r.text }
    if (r.sender === "person") return { ...all, from: "person" }
    return {
      ...all, from: "model", model: { account: r.account!, model: r.model! }, state: r.state as never,
      ...(r.problem === null ? {} : { problem: r.problem }), ...(r.count === null ? {} : { count: JSON.parse(r.count) }),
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
    /** Called after each saved change. */
    onChange: (f: (space: string) => void) => { listeners.push(f) },

    /** The oldest first. */
    bots: (a: Access): Bot[] => (open(a).prepare(`${botRows} ORDER BY b.created, b.rowid`).all() as BotRow[]).map(botOf),
    bot: (a: Access, bot: string): Bot => botOf(findBot(open(a), bot)),
    addBot(a: Access, name: string): Bot {
      const db = open(a), id = transaction(db, () => insertBot(db, name))
      saved(a.space)
      return this.bot(a, id)
    },
    /** For each of its conversations without a model of its own, from the next message on. */
    changeBot(a: Access, bot: string, o: { model: ModelRef }): Bot {
      const db = open(a)
      transaction(db, () => {
        findBot(db, bot)
        db.prepare("UPDATE bots SET n = ?, account = ?, model = ? WHERE id = ?").run(nextN(db), o.model.account, o.model.model, bot)
      })
      saved(a.space)
      return this.bot(a, bot)
    },

    /** The one that was used last comes first. */
    list: (a: Access): Chat[] => (open(a).prepare("SELECT * FROM chats ORDER BY active DESC, n DESC").all() as ChatRow[]).map(chatOf),
    get: (a: Access, chat: string): Chat => chatOf(find(open(a), chat)),
    /** What answers in this chat now. */
    modelOf(a: Access, chat: string): ModelRef | null {
      const db = open(a), c = find(db, chat)
      return refOf(c) ?? refOf(findBot(db, c.bot))
    },
    /** A new session. The app makes the ID. If it asks again because it got no answer, there is still one. */
    make(a: Access, id: string, bot: string, o: { title?: string; model?: ModelRef | null } = {}): Chat {
      const db = open(a), name = title(o.title ?? "")
      const made = transaction(db, () => {
        findBot(db, bot)
        if (db.prepare("SELECT 1 FROM gone WHERE chat = ?").get(id)) throw new Refused("This chat was deleted.")
        return db.prepare("INSERT INTO chats (id, bot, kind, n, title, account, model, created, active) VALUES (?, ?, 'session', ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING")
          .run(id, bot, nextN(db), name, o.model?.account ?? null, o.model?.model ?? null, now(), now()).changes
      })
      if (made) saved(a.space)
      const chat = this.get(a, id)
      if (chat.bot !== bot || chat.kind !== "session") throw new Refused("Another chat already has this ID.")
      return chat
    },
    change(a: Access, chat: string, o: { title?: string; model?: ModelRef | null }): Chat {
      const db = open(a)
      transaction(db, () => {
        const row = find(db, chat), model = o.model === undefined ? refOf(row) : o.model
        if (o.title !== undefined && row.kind === "bot-chat") throw new Refused("A Bot Chat goes by its bot's name.")
        if (!model && !refOf(findBot(db, row.bot)) && refOf(row)) throw new Refused("Its bot has no model yet. Choose one for the bot first.")
        db.prepare("UPDATE chats SET n = ?, title = ?, account = ?, model = ? WHERE id = ?")
          .run(nextN(db), o.title === undefined ? row.title : title(o.title), model?.account ?? null, model?.model ?? null, chat)
      })
      saved(a.space)
      return this.get(a, chat)
    },
    /** Only its ID stays, for apps that were away. What its requests cost stays too. */
    remove(a: Access, chat: string): void {
      const db = open(a)
      transaction(db, () => {
        if (find(db, chat).kind === "bot-chat") throw new Refused("A Bot Chat stays as long as its bot.")
        db.prepare("DELETE FROM chats WHERE id = ?").run(chat) // its messages go with it
        db.prepare("INSERT INTO gone (chat, n) VALUES (?, ?)").run(chat, nextN(db))
      })
      db.exec("PRAGMA wal_checkpoint(TRUNCATE)") // its text is in the log too
      saved(a.space)
    },
    /** The last 50, or the 50 before a message, oldest first. */
    messages(a: Access, chat: string, before?: string): Message[] {
      const db = open(a)
      find(db, chat)
      const end = before === undefined ? Number.MAX_SAFE_INTEGER : db.prepare("SELECT created FROM messages WHERE id = ? AND chat = ?").get(before, chat)?.created as number | undefined
      if (end === undefined) throw new NotFound()
      return (db.prepare("SELECT * FROM messages WHERE chat = ? AND created < ? ORDER BY created DESC LIMIT ?").all(chat, end, page) as MessageRow[]).reverse().map((r) => messageOf(a, r))
    },

    /** The number of the account's latest change. */
    at: (a: Access): number => open(a).prepare("SELECT n FROM counter").get()!.n as number,
    /** The first few things that changed after `n`, each as it is now. */
    since(a: Access, n: number): { n: number; update: Update }[] {
      const db = open(a)
      const rows = db.prepare(`
        SELECT n, id, 'bot' AS kind FROM bots WHERE n > ?1 UNION ALL SELECT n, id, 'chat' FROM chats WHERE n > ?1 UNION ALL SELECT n, id, 'message' FROM messages WHERE n > ?1
        UNION ALL SELECT n, chat, 'gone' FROM gone WHERE n > ?1 ORDER BY n LIMIT 20`).all({ 1: n }) as { n: number; id: string; kind: "bot" | "chat" | "message" | "gone" }[]
      return rows.map(({ n, id, kind }) => ({
        n, update: kind === "gone" ? { kind, chat: id }
          : kind === "bot" ? { kind, bot: botOf(findBot(db, id)) }
          : kind === "chat" ? { kind, chat: chatOf(find(db, id)) }
          : { kind, message: messageOf(a, db.prepare("SELECT * FROM messages WHERE id = ?").get(id) as MessageRow) },
      }))
    },
  }
}
export type Chats = ReturnType<typeof openChats>
