// What a bot may only do with the person's yes, while it waits for that inside
// the tool that asked. No model is asked again for it. What the person sees is
// saved as it is, with an ID, and an answer counts for that ID alone. Words in
// the chat are never a yes: whatever the person writes meanwhile takes the
// question back. Whoever carries it out checks for itself what was allowed.
import { randomUUID } from "node:crypto"
import type { Did } from "@fenir/protocol"
import { addDid, nextN, showAgain, touch, type Chats } from "./chats.ts"
import { unread } from "./notices/store.ts"
import { NotFound, transaction, type Access, type Db } from "./storage.ts"

type Shown = Extract<Did, { kind: "approval" }>
/** `value`: exactly what it is for, never a pattern. `title`: what the person reads. `may`: which kinds of yes there are, besides no. */
export type Question = { of: Shown["of"]; value: string; title: string; may: Shown["may"] }
export type Said = "once" | "chat" | "always" | "declined" | "withdrawn"
type Row = { id: string; message: string; chat: string; bot: string; of: Shown["of"]; value: string; title: string; may: string; answer: Said | null }

const rows = "SELECT x.*, m.chat, c.bot FROM approvals x JOIN messages m ON m.id = x.message JOIN chats c ON c.id = m.chat"

export function openApprovals(chats: Chats, now: () => number = Date.now) {
  /** By space and ID. One that is open and isn't here waited when the server stopped. */
  const waiting = new Map<string, { chat: string; end: (said: Said) => void }>()
  const key = (a: Access, id: string) => `${a.space}/${id}`
  const find = (db: Db, id: string) => db.prepare(`${rows} WHERE x.id = ?`).get(id) as Row | undefined
  const shown = (a: Access, r: Row): Shown => ({ kind: "approval", id: r.id, of: r.of, value: r.value, title: r.title, may: JSON.parse(r.may) as Shown["may"], answer: r.answer ?? (waiting.has(key(a, r.id)) ? "open" : "withdrawn") })
  chats.showsDid("approval", (a, id) => { const r = find(chats.open(a), id); return r && shown(a, r) })

  /** Looked up each time, so that taking it back counts at once. */
  function allowed(a: Access, chat: string, of: Shown["of"], value: string): "chat" | "always" | undefined {
    const row = chats.open(a).prepare(`SELECT g.chat FROM allowed g JOIN chats c ON c.bot = g.bot WHERE c.id = ?1 AND g.of = ?2 AND g.value = ?3 AND (g.chat = ?1 OR g.chat IS NULL) ORDER BY g.chat IS NULL DESC LIMIT 1`).get(chat, of, value)
    return row && (row.chat === null ? "always" : "chat")
  }

  /** What it may do is part of what the apps show of a bot. */
  const news = (db: Db, bot: string) => { db.prepare("UPDATE bots SET n = ? WHERE id = ?").run(nextN(db), bot) }
  /** The first answer counts, whoever gives it. */
  function settle(a: Access, id: string, said: Said): void {
    const db = chats.open(a), w = waiting.get(key(a, id))
    if (!w) return
    transaction(db, () => {
      const r = find(db, id)
      if (r?.answer !== null) return
      db.prepare("UPDATE approvals SET answer = ?, at = ? WHERE id = ?").run(said, now(), id)
      if (said === "chat" || said === "always") {
        db.prepare("INSERT OR IGNORE INTO allowed (bot, chat, of, value, title, at) VALUES (?, ?, ?, ?, ?, ?)").run(r.bot, said === "chat" ? r.chat : null, r.of, r.value, r.title, now())
        news(db, r.bot)
      }
      unread(db, r.message, false, now())
      showAgain(db, id)
    })
    waiting.delete(key(a, id))
    chats.saved(a.space)
    w.end(said)
    // Nobody has to say the same again in the bot's other chats.
    if (said !== "always") return
    const it = find(db, id)!
    for (const at of [...waiting.keys()]) if (at.startsWith(`${a.space}/`)) {
      const other = find(db, at.slice(a.space.length + 1))
      if (other && other.bot === it.bot && other.of === it.of && other.value === it.value) settle(a, other.id, "always")
    }
  }

  return {
    allowed,
    /** Waits for the person, without an end unless `mostMs` says so. `waits` hears when that begins, and when it is over. */
    async ask(a: Access, chat: string, message: string, q: Question, signal: AbortSignal, o: { mostMs?: number; waits?: (on: boolean) => void } = {}): Promise<Said> {
      const before = allowed(a, chat, q.of, q.value)
      if (before) return before
      signal.throwIfAborted()
      const db = chats.open(a), id = randomUUID(), said = Promise.withResolvers<Said>(), back = () => settle(a, id, "withdrawn")
      waiting.set(key(a, id), { chat, end: said.resolve })
      try {
        transaction(db, () => {
          db.prepare("INSERT INTO approvals (id, message, of, value, title, may) VALUES (?, ?, ?, ?, ?, ?)").run(id, message, q.of, q.value, q.title, JSON.stringify(q.may))
          addDid(db, message, { kind: "approval", id })
          touch(db, chat)
          unread(db, message, true, now())
        })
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
    /** The person's answer. A second one, or one that comes too late, changes nothing and gets what counts. */
    answer(a: Access, id: string, said: Exclude<Said, "withdrawn">): Shown {
      const db = chats.open(a), r = find(db, id)
      if (!r) throw new NotFound()
      if (said === "declined" || (JSON.parse(r.may) as Said[]).includes(said)) settle(a, id, said)
      return shown(a, find(db, id)!)
    },
    /** The person wrote something in this chat, or it is gone. */
    withdraw(a: Access, chat: string): void {
      for (const [at, w] of [...waiting]) if (w.chat === chat && at.startsWith(`${a.space}/`)) settle(a, at.slice(a.space.length + 1), "withdrawn")
    },
    /** What a bot may do without asking. `chat`: only in some of its chats. */
    always: (a: Access, bot: string): { of: Shown["of"]; value: string; title: string; chat: boolean }[] => {
      chats.bot(a, bot)
      return chats.open(a).prepare("SELECT of, value, title, min(chat IS NOT NULL) AS chat FROM allowed WHERE bot = ? GROUP BY of, value ORDER BY of, value").all(bot).map((r) => ({ ...r, chat: r.chat === 1 })) as never
    },
    /** Also where it was said for one chat only. */
    takeBack(a: Access, bot: string, of: string, value: string): void {
      chats.bot(a, bot)
      const db = chats.open(a)
      transaction(db, () => { if (db.prepare("DELETE FROM allowed WHERE bot = ? AND of = ? AND value = ?").run(bot, of, value).changes) news(db, bot) })
      chats.saved(a.space)
    },
  }
}
export type Approvals = ReturnType<typeof openApprovals>
