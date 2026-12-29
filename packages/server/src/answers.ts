// Takes a person's message and gets it answered. What will be sent is saved
// before it is sent, and no request is ever sent again by itself.
import { randomUUID } from "node:crypto"
import { EngineError, type Message as Said, type Wait } from "@fenir/engine"
import type { Count, Message, State, Tokens } from "@fenir/protocol"
import { nextN, titleOf, touch, type Chats } from "./chats.ts"
import { Refused } from "./commands.ts"
import type { Models } from "./models.ts"
import { NotFound, transaction, type Access, type Db } from "./storage.ts"
import type { Updates } from "./updates.ts"

const systemFor = (bot: string) => `You are ${bot}, a personal assistant. Answer in the language you are asked in.`
const saveEveryMs = 1000
const waits: Record<Wait["wait"], string> = {
  "plan-limit": "Your ChatGPT plan has reached its limit. Try again later, or choose another model.",
  "plan-unavailable": "Your ChatGPT plan can't be used right now. Try again later, or choose another model.",
}

/** Ours: one token for 4 bytes. */
const estimate = (...texts: string[]) => Math.ceil(texts.reduce((n, t) => n + Buffer.byteLength(t), 0) / 4)

type Request = { estimate: number; input: number | null; output: number | null; cached: number | null; provider_id: string | null }
type How = { state: "done" | "failed" | "interrupted" | "lost"; ended: number; tokens?: Tokens | null; refused?: boolean }

/** Closes a request's row, and says what its answer shows as its count. */
function settle(db: Db, id: string, text: string, { state, ended, tokens, refused }: How): Count | undefined {
  const r = db.prepare("SELECT estimate, input, output, cached, provider_id FROM requests WHERE id = ?").get(id) as Request
  const arrived = text !== "" || r.provider_id !== null || r.input !== null || r.output !== null || state === "done"
  const count: Count | undefined = tokens ? { kind: "final", tokens }
    : refused ? undefined
    // At least one, because a count that never came isn't zero.
    : arrived ? { kind: "estimated", tokens: { input: r.input ?? Math.max(1, r.estimate), output: Math.max(r.output ?? 1, estimate(text)), cached: r.cached } }
    : { kind: "unknown", input: r.estimate }
  const said = count && count.kind !== "unknown" ? count.tokens : r
  db.prepare("UPDATE requests SET state = ?, counted = ?, input = ?, output = ?, cached = ?, ended = ? WHERE id = ?")
    .run(state, count?.kind ?? "none", said.input, said.output, said.cached, ended, id)
  return count
}
function close(db: Db, message: string, o: { text: string; state: State; problem?: string | undefined; count?: Count | undefined; kept?: string | undefined }): boolean {
  return db.prepare("UPDATE messages SET n = ?, text = ?, state = ?, problem = ?, count = ?, kept = ? WHERE id = ?")
    .run(nextN(db), o.text, o.state, o.problem ?? null, o.count ? JSON.stringify(o.count) : null, o.kept ?? null, message).changes > 0
}

export function openAnswers(chats: Chats, models: Models, updates: Updates, now: () => number = Date.now) {
  /** Apps make the IDs of chats, so two spaces can have the same one. */
  const key = (space: string, chat: string) => `${space}/${chat}`
  /** By `key`: what stops the chat's answer. */
  const running = new Map<string, AbortController>()
  let closed = false

  // Whatever was being written when the server stopped is as far as it got.
  chats.onOpen((db) => transaction(db, () => {
    for (const { id, chat, message, text } of db.prepare("SELECT r.id, r.chat, r.message, coalesce(m.text, '') AS text FROM requests r LEFT JOIN messages m ON m.id = r.message WHERE r.state = 'sent'").all() as { id: string; chat: string; message: string; text: string }[]) {
      close(db, message, { text, state: "interrupted", problem: "Fenir stopped while this was being written.", count: settle(db, id, text, { state: "lost", ended: now() }) })
      touch(db, chat)
    }
  }))

  /** Later than every other message of its chat, also when the clock was set back. */
  const nextTime = (db: Db, chat: string) => Math.max(now(), Number(db.prepare("SELECT max(created) AS last FROM messages WHERE chat = ?").get(chat)!.last ?? 0) + 1)

  /** Saves an answer that is still empty and the request for it. */
  function begin(db: Db, a: Access, chat: string) {
    const ref = chats.modelOf(a, chat)!, system = systemFor(chats.bot(a, chats.get(a, chat).bot).name)
    const before = db.prepare("SELECT text, sender, kept FROM messages WHERE chat = ? ORDER BY created").all(chat) as { text: string; sender: Message["from"]; kept: string | null }[]
    const messages = before.flatMap((m): Said[] => (m.sender === "person" ? [{ from: "person", text: m.text }] : m.kept !== null ? [{ from: "model", kept: m.kept }] : []))
    const id = randomUUID(), message = randomUUID(), created = nextTime(db, chat)
    touch(db, chat)
    db.prepare("INSERT INTO messages (id, chat, n, created, text, sender, account, model, state) VALUES (?, ?, ?, ?, '', 'model', ?, ?, 'writing')").run(message, chat, nextN(db), created, ref.account, ref.model)
    db.prepare("INSERT INTO requests (id, chat, message, account, model, purpose, estimate, started) VALUES (?, ?, ?, ?, ?, 'chat', ?, ?)")
      .run(id, chat, message, ref.account, ref.model, estimate(system, ...before.filter((m) => m.sender === "person" || m.kept !== null).map((m) => m.text)), now())
    return { id, message, ref, system, messages }
  }

  async function answer(db: Db, a: Access, chat: string, { id, message, ref, system, messages }: ReturnType<typeof begin>): Promise<void> {
    const stop = running.get(key(a.space, chat))!, live = { space: a.space, chat, text: "" }
    let saving: NodeJS.Timeout | undefined
    chats.live.set(message, live)
    chats.saved(a.space)
    const save = () => { saving = undefined; db.prepare("UPDATE messages SET text = ? WHERE id = ?").run(live.text, message) }
    let how: How, end: Parameters<typeof close>[2]
    try {
      const said = await models.ask(a, ref, {
        id, system, messages, tools: [], signal: stop.signal,
        write(text) {
          if (closed || stop.signal.aborted || !text) return
          const at = live.text.length
          live.text += text
          if (!at) { touch(db, chat); chats.saved(a.space) }
          updates.text(a.space, { kind: "text", chat, message, at, text })
          saving ??= setTimeout(save, saveEveryMs)
        },
        heard({ id: theirs, tokens: t }) {
          if (closed) return
          db.prepare("UPDATE requests SET provider_id = coalesce(?, provider_id), input = coalesce(?, input), output = coalesce(?, output), cached = coalesce(?, cached) WHERE id = ?")
            .run(theirs ?? null, t?.input ?? null, t?.output ?? null, t?.cached ?? null, id)
        },
      })
      if ("wait" in said) {
        how = { state: "failed", ended: now(), refused: true }
        end = { text: live.text, state: "failed", problem: waits[said.wait] }
      } else {
        how = { state: "done", ended: now(), tokens: said.tokens }
        end = { text: said.text, state: said.cut ? "too-long" : "done", kept: said.kept }
      }
    } catch (e) {
      if (!(e instanceof EngineError || e instanceof Refused || stop.signal.aborted)) console.error(`An answer failed: ${(e as Error).name}`)
      const problem = e instanceof EngineError || e instanceof Refused ? e.message : stop.signal.aborted ? "This was stopped." : "Something went wrong on the server."
      const state = live.text || stop.signal.aborted ? "interrupted" : "failed"
      // Only "failed" comes after something was sent.
      how = { state, ended: now(), refused: e instanceof Refused || (e instanceof EngineError && e.reason !== "failed") }
      end = { text: live.text, state, problem }
    } finally { clearTimeout(saving) }
    if (closed) return // the next start finds it as it was saved
    transaction(db, () => { touch(db, chat); close(db, message, { ...end, count: settle(db, id, end.text, how) }) }) // the finished answer is the last an app hears
    chats.live.delete(message)
    chats.saved(a.space)
  }

  /** Answers until nothing in the chat waits for one. */
  async function answerAll(db: Db, a: Access, chat: string, first: ReturnType<typeof begin>): Promise<void> {
    const at = key(a.space, chat)
    try {
      await answer(db, a, chat, first)
      for (;;) {
        const last = db.prepare("SELECT sender FROM messages WHERE chat = ? ORDER BY created DESC LIMIT 1").get(chat) as { sender: Message["from"] } | undefined
        if (closed || last?.sender !== "person") return
        await answer(db, a, chat, transaction(db, () => begin(db, a, chat)))
      }
    } catch (e) {
      if (!closed && !(e instanceof NotFound)) console.error(`An answer couldn't be saved: ${(e as Error).name} ${(e as NodeJS.ErrnoException).code ?? ""}`)
    } finally {
      running.delete(at)
    }
  }

  return {
    /** Saves a person's message, and answers it. The same ID again gives back what was saved and does nothing more. */
    send(a: Access, chat: string, id: string, text: string): Message {
      if (!text.trim()) throw new Refused("There is no text in this message.")
      const db = chats.open(a), { kind } = chats.get(a, chat), at = key(a.space, chat)
      let first: ReturnType<typeof begin> | undefined
      const sent = transaction(db, () => {
        const known = db.prepare("SELECT chat, text, sender, n, created FROM messages WHERE id = ?").get(id) as { chat: string; text: string; sender: Message["from"]; n: number; created: number } | undefined
        if (known) {
          if (known.chat !== chat || known.text !== text || known.sender !== "person") throw new Refused("Another message already has this ID.")
          return { n: known.n, created: known.created }
        }
        if (!chats.modelOf(a, chat)) throw new Refused("Choose a model first.")
        const n = nextN(db), created = nextTime(db, chat)
        db.prepare("INSERT INTO messages (id, chat, n, created, text, sender) VALUES (?, ?, ?, ?, ?, 'person')").run(id, chat, n, created, text)
        db.prepare("UPDATE chats SET n = ?, active = ?, title = CASE title WHEN '' THEN ? ELSE title END WHERE id = ?").run(nextN(db), now(), kind === "session" ? titleOf(text) : "", chat)
        if (!running.has(at)) first = begin(db, a, chat)
        return { n, created }
      })
      if (first) {
        running.set(at, new AbortController())
        void answerAll(db, a, chat, first)
      } else chats.saved(a.space)
      return { id, chat, ...sent, text, from: "person" }
    },
    /** Stops what is being written in a chat that is about to be deleted. */
    drop(a: Access, chat: string): void {
      running.get(key(a.space, chat))?.abort()
      for (const [message, l] of chats.live) if (l.space === a.space && l.chat === chat) chats.live.delete(message)
    },
    close(): void {
      closed = true
      for (const stop of running.values()) stop.abort()
    },
  }
}
export type Answers = ReturnType<typeof openAnswers>
