// Takes a person's message and gets it answered. What will be sent is saved
// before it is sent, and no request is ever sent again by itself.
import { randomUUID } from "node:crypto"
import { EngineError, runTurn, type Answer, type Turn, type Wait } from "@fenir/engine"
import type { Count, Message, State } from "@fenir/protocol"
import { nextN, titleOf, touch, type Chats } from "./chats.ts"
import { Refused } from "./commands.ts"
import { contextOf } from "./context.ts"
import type { Models } from "./models.ts"
import { NotFound, transaction, type Access, type Db } from "./storage.ts"
import { settle, type How } from "./tokens.ts"
import type { Updates } from "./updates.ts"

const saveEveryMs = 1000
const waits: Record<Wait["wait"], string> = {
  "plan-limit": "Your ChatGPT plan has reached its limit. Try again later, or choose another model.",
  "plan-unavailable": "Your ChatGPT plan can't be used right now. Try again later, or choose another model.",
}

function close(db: Db, message: string, o: { text: string; state: State; problem?: string | undefined; count?: Count | undefined; kept?: string | undefined }): boolean {
  return db.prepare("UPDATE messages SET n = ?, text = ?, state = ?, problem = ?, count = ?, kept = ? WHERE id = ?")
    .run(nextN(db), o.text, o.state, o.problem ?? null, o.count ? JSON.stringify(o.count) : null, o.kept ?? null, message).changes > 0
}
const noTools = async () => { throw new Error("A chat has no tools") }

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
    const ref = chats.modelOf(a, chat)!, { estimate, ...said } = contextOf(db, chat, chats.bot(a, chats.get(a, chat).bot).name)
    const id = randomUUID(), message = randomUUID(), created = nextTime(db, chat)
    touch(db, chat)
    db.prepare("INSERT INTO messages (id, chat, n, created, text, sender, account, model, state) VALUES (?, ?, ?, ?, '', 'model', ?, ?, 'writing')").run(message, chat, nextN(db), created, ref.account, ref.model)
    db.prepare("INSERT INTO requests (id, chat, message, account, model, purpose, estimate, started) VALUES (?, ?, ?, ?, ?, 'chat', ?, ?)").run(id, chat, message, ref.account, ref.model, estimate, now())
    return { id, message, ref, request: { ...said, model: ref.model }, text: "" }
  }
  type Begun = ReturnType<typeof begin>

  /** Whether the last thing in the chat is something the person said. */
  const waiting = (db: Db, chat: string) => db.prepare("SELECT sender FROM messages WHERE chat = ? ORDER BY created DESC LIMIT 1").get(chat)?.sender === "person"

  /** Sends one request, and keeps what comes back as it comes. */
  async function ask(db: Db, a: Access, chat: string, b: Begun, signal: AbortSignal): Promise<Answer | Wait> {
    let saving: NodeJS.Timeout | undefined
    const save = () => { saving = undefined; db.prepare("UPDATE messages SET text = ? WHERE id = ?").run(b.text, b.message) }
    const { model: _, ...request } = b.request
    try {
      return await models.ask(a, b.ref, {
        ...request, id: b.id, signal,
        write(text) {
          if (closed || signal.aborted || !text) return
          const at = b.text.length, live = chats.live.get(b.message)
          b.text += text
          if (live) live.text = b.text
          if (!at) { touch(db, chat); chats.saved(a.space) }
          updates.text(a.space, { kind: "text", chat, message: b.message, at, text })
          saving ??= setTimeout(save, saveEveryMs)
        },
        heard({ id: theirs, tokens: t }) {
          if (closed) return
          db.prepare("UPDATE requests SET provider_id = coalesce(?, provider_id), input = coalesce(?, input), output = coalesce(?, output), cached = coalesce(?, cached) WHERE id = ?")
            .run(theirs ?? null, t?.input ?? null, t?.output ?? null, t?.cached ?? null, b.id)
        },
      })
    } finally { clearTimeout(saving) }
  }

  /** Saves how an answer ended. */
  function finish(db: Db, a: Access, chat: string, b: Begun, how: How, end: Omit<Parameters<typeof close>[2], "count">): void {
    transaction(db, () => { touch(db, chat); close(db, b.message, { ...end, count: settle(db, b.id, end.text, how) }) }) // the finished answer is the last an app hears
    chats.live.delete(b.message)
    chats.saved(a.space)
  }

  function failed(db: Db, a: Access, chat: string, b: Begun, e: unknown, stopped: boolean): void {
    const known = e instanceof EngineError || e instanceof Refused
    if (!known && !stopped) console.error(`An answer failed: ${(e as Error).name}`)
    const problem = known ? e.message : stopped ? "This was stopped." : "Something went wrong on the server."
    const state = b.text || stopped ? "interrupted" : "failed"
    // Only "failed" comes after something was sent.
    finish(db, a, chat, b, { state, ended: now(), refused: e instanceof Refused || (e instanceof EngineError && e.reason !== "failed") }, { text: b.text, state, problem })
  }

  /** Answers until nothing in the chat waits for one. `first` is saved already. */
  async function answerAll(db: Db, a: Access, chat: string, first: Begun): Promise<void> {
    const { signal } = running.get(key(a.space, chat))!
    let next: Begun | undefined = first, writing: Begun | undefined
    const turn: Turn = {
      async build() {
        writing = next ?? transaction(db, () => begin(db, a, chat))
        next = undefined
        chats.live.set(writing.message, { space: a.space, chat, text: "" })
        chats.saved(a.space)
        return writing.request
      },
      ask: () => ask(db, a, chat, writing!, signal),
      async save(said) {
        if (closed) return "done" // the next start finds it as it was saved
        finish(db, a, chat, writing!, { state: "done", ended: now(), tokens: said.tokens }, { text: said.text, state: said.cut ? "too-long" : "done", kept: said.kept })
        writing = undefined
        return waiting(db, chat) ? "more" : "done"
      },
      runTool: noTools, saveResult: noTools,
    }
    try {
      do {
        try {
          const end = await runTurn(turn, signal)
          if (end !== "done" && !closed) finish(db, a, chat, writing!, { state: "failed", ended: now(), refused: true }, { text: writing!.text, state: "failed", problem: waits[end.wait] })
        } catch (e) {
          if (closed) return
          if (!writing) throw e
          failed(db, a, chat, writing, e, signal.aborted)
        }
        writing = undefined
      } while (!closed && !signal.aborted && waiting(db, chat))
    } catch (e) {
      if (!closed && !(e instanceof NotFound)) console.error(`An answer couldn't be saved: ${(e as Error).name} ${(e as NodeJS.ErrnoException).code ?? ""}`)
    } finally {
      running.delete(key(a.space, chat)) // right after the last look, so that no message comes between
    }
  }

  return {
    /** Saves a person's message, and answers it. The same ID again gives back what was saved and does nothing more. */
    send(a: Access, chat: string, id: string, text: string): Message {
      if (!text.trim()) throw new Refused("There is no text in this message.")
      const db = chats.open(a), { kind } = chats.get(a, chat), at = key(a.space, chat)
      let first: Begun | undefined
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
