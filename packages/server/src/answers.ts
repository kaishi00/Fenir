// Takes a person's message and gets it answered. What will be sent is saved
// before it is sent, and no request is ever sent again by itself.
import { randomUUID } from "node:crypto"
import { EngineError, runTurn, type Answer, type Turn, type Wait } from "@fenir/engine"
import type { Choice, Count, Message, ModelRef, State } from "@fenir/protocol"
import { nextN, readTo, titleOf, touch, type Chats } from "./chats.ts"
import { Refused } from "./commands.ts"
import { contextOf, fits, type Fit } from "./context.ts"
import type { Models } from "./models.ts"
import { note } from "./notices/store.ts"
import { NotFound, transaction, type Access, type Db } from "./storage.ts"
import { settle, type How } from "./tokens.ts"
import type { Updates } from "./updates.ts"

const saveEveryMs = 1000
const waits: Record<Wait["wait"], string> = {
  "plan-limit": "Your ChatGPT plan has reached its limit. Try again later, or choose another model.",
  "plan-unavailable": "Your ChatGPT plan can't be used right now. Try again later, or choose another model.",
}

/** Without a count no model read anything, so there is nothing to say about where it began. */
function close(db: Db, message: string, o: { text: string; state: State; problem?: string | undefined; until?: number | undefined; count?: Count | undefined; kept?: string | undefined }, now: number): void {
  const { changes } = db.prepare("UPDATE messages SET n = ?, text = ?, state = ?, problem = ?, until = ?, count = ?, kept = ?, since = CASE WHEN ? THEN since END WHERE id = ?")
    .run(nextN(db), o.text, o.state, o.problem ?? null, o.until ?? null, o.count ? JSON.stringify(o.count) : null, o.kept ?? null, o.count ? 1 : 0, message)
  if (changes) note(db, message, o.state, now)
}
const noTools = async () => { throw new Error("A chat has no tools") }

export function openAnswers(chats: Chats, models: Models, updates: Updates, now: () => number = Date.now) {
  /** Apps make the IDs of chats, so two spaces can have the same one. */
  const key = (space: string, chat: string) => `${space}/${chat}`
  /** By `key`: the chats that are being answered. `writing`: the answer that is on its way, and what gives up on it. */
  const running = new Map<string, { writing: Begun | undefined; stop: AbortController }>()
  let closed = false
  const counted = (id: string, count: Count | undefined) => { models.counted(id, count); return count }

  // Whatever was being written when the server stopped is as far as it got.
  chats.onOpen((db) => transaction(db, () => {
    for (const { id, chat, message, text } of db.prepare("SELECT r.id, r.chat, r.message, coalesce(m.text, '') AS text FROM requests r LEFT JOIN messages m ON m.id = r.message WHERE r.state = 'sent'").all() as { id: string; chat: string; message: string; text: string }[]) {
      close(db, message, { text, state: "interrupted", problem: "Fenir stopped while this was being written.", count: counted(id, settle(db, id, text, { state: "lost", ended: now() })) }, now())
      touch(db, chat)
    }
  }))

  /** Later than every other message of its chat, also when the clock was set back. */
  const nextTime = (db: Db, chat: string) => Math.max(now(), Number(db.prepare("SELECT max(created) AS last FROM messages WHERE chat = ?").get(chat)!.last ?? 0) + 1)

  const botOf = (a: Access, chat: string) => { const { bot, kind } = chats.get(a, chat); return { name: chats.bot(a, bot).name, kind } }
  /** What the model gets, or a refusal that says why it can't. */
  function fitting(db: Db, a: Access, chat: string, ref: ModelRef): Omit<Fit, "full"> {
    const model = models.find(a, ref), { full, ...fit } = contextOf(db, chat, botOf(a, chat), ref, model?.context)
    if (full === "message") throw new Refused(`This message is too long for ${model!.name}. Make it shorter, or choose a model with more room.`)
    if (full === "chat") throw new Refused(`This session is too long for ${model!.name}. Start a new session, or choose a model with more room.`)
    return fit
  }

  /** Saves an answer that is still empty and the request for it. */
  function begin(db: Db, a: Access, chat: string) {
    const ref = chats.modelOf(a, chat)!, { estimate, since, ...said } = fitting(db, a, chat, ref)
    const id = randomUUID(), message = randomUUID(), created = nextTime(db, chat)
    touch(db, chat)
    db.prepare("INSERT INTO messages (id, chat, n, created, text, sender, account, model, state, since) VALUES (?, ?, ?, ?, '', 'model', ?, ?, 'writing', ?)").run(message, chat, nextN(db), created, ref.account, ref.model, since ?? null)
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
    const stopped = Promise.withResolvers<never>()
    const stop = () => stopped.reject(signal.reason)
    signal.addEventListener("abort", stop, { once: true })
    try {
      // Whoever stops it can go on at once, however long the provider takes to let go.
      return await Promise.race([stopped.promise, models.ask(a, b.ref, {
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
          if (closed || signal.aborted) return
          db.prepare("UPDATE requests SET provider_id = coalesce(?, provider_id), input = coalesce(?, input), output = coalesce(?, output), cached = coalesce(?, cached) WHERE id = ?")
            .run(theirs ?? null, t?.input ?? null, t?.output ?? null, t?.cached ?? null, b.id)
        },
      })])
    } finally { clearTimeout(saving); signal.removeEventListener("abort", stop) }
  }

  /** Saves how an answer ended. */
  function finish(db: Db, a: Access, chat: string, b: Begun, how: How, end: Omit<Parameters<typeof close>[2], "count">): void {
    transaction(db, () => { touch(db, chat); close(db, b.message, { ...end, count: counted(b.id, settle(db, b.id, end.text, how)) }, now()); if (how.state === "stopped") readTo(db, chat) }) // the finished answer is the last an app hears
    chats.live.delete(b.message)
    chats.saved(a.space)
  }

  function failed(db: Db, a: Access, chat: string, b: Begun, e: unknown): void {
    const known = e instanceof EngineError || e instanceof Refused
    if (!known) console.error(`An answer failed: ${(e as Error).name}`)
    const problem = known ? e.message : "Something went wrong on the server."
    const state = b.text ? "interrupted" : "failed"
    // Only "failed" comes after something was sent.
    finish(db, a, chat, b, { state, ended: now(), refused: e instanceof Refused || (e instanceof EngineError && e.reason !== "failed") }, { text: b.text, state, problem })
  }

  /** Answers with why nothing was asked. */
  function refuse(db: Db, a: Access, chat: string, problem: string): void {
    const ref = chats.modelOf(a, chat)!
    transaction(db, () => {
      const message = randomUUID()
      touch(db, chat)
      db.prepare("INSERT INTO messages (id, chat, n, created, text, sender, account, model, state, problem) VALUES (?, ?, ?, ?, '', 'model', ?, ?, 'failed', ?)").run(message, chat, nextN(db), nextTime(db, chat), ref.account, ref.model, problem)
      note(db, message, "failed", now())
    })
    chats.saved(a.space)
  }

  /** Ends the answer that is on its way as stopped, whatever the provider still sends. */
  function halt(db: Db, a: Access, chat: string): void {
    const r = running.get(key(a.space, chat)), b = r?.writing
    if (!r || !b) return
    finish(db, a, chat, b, { state: "stopped", ended: now() }, { text: b.text, state: "stopped" })
    r.writing = undefined
    r.stop.abort()
  }

  /** Answers until nothing in the chat waits for one. `first` is saved already. */
  async function answerAll(db: Db, a: Access, chat: string, first: Begun): Promise<void> {
    const r = { writing: undefined as Begun | undefined, stop: new AbortController() }
    let next: Begun | undefined = first
    running.set(key(a.space, chat), r)
    const turn = ({ signal }: AbortController): Turn => ({
      async build() {
        const b = next ?? transaction(db, () => begin(db, a, chat))
        next = undefined
        r.writing = b
        chats.live.set(b.message, { space: a.space, chat, text: "" })
        chats.saved(a.space)
        return b.request
      },
      ask: () => ask(db, a, chat, r.writing!, signal),
      async save(said) {
        if (closed || signal.aborted) return "done" // it is saved already, or the next start finds it as it was
        const b = r.writing!
        // Chats have no tools, and a provider refuses a chat with a call that nobody answered. So a call isn't kept, only what was said beside it.
        const called = said.calls.length > 0, how: How = { state: "done", ended: now(), tokens: said.tokens }
        if (called && !said.text) finish(db, a, chat, b, { ...how, state: "failed" }, { text: "", state: "failed", problem: "The model tried to use a tool instead of answering, and there are none here." })
        else finish(db, a, chat, b, how, { text: said.text, state: said.cut ? "too-long" : "done", ...(called ? {} : { kept: said.kept }) })
        r.writing = undefined
        return waiting(db, chat) ? "more" : "done"
      },
      runTool: noTools, saveResult: noTools,
    })
    try {
      do {
        const stop = r.stop = new AbortController()
        try {
          const end = await runTurn(turn(stop), stop.signal), b = r.writing
          if (end !== "done" && b && !closed) finish(db, a, chat, b, { state: "failed", ended: now(), refused: true }, { text: b.text, state: "failed", problem: waits[end.wait], until: end.until })
        } catch (e) {
          if (closed) return
          if (r.writing) failed(db, a, chat, r.writing, e)
          else if (e instanceof Refused) refuse(db, a, chat, e.message)
          else if (!stop.signal.aborted) throw e
        }
        r.writing = undefined
      } while (!closed && waiting(db, chat))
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
        readTo(db, chat) // whoever goes on has read what was there
        if (!running.has(at)) first = begin(db, a, chat)
        else fitting(db, a, chat, chats.modelOf(a, chat)!) // what is still being written isn't in it yet
        return { n, created }
      })
      if (first) void answerAll(db, a, chat, first)
      else chats.saved(a.space)
      return { id, chat, ...sent, text, from: "person" }
    },
    /** Throws if the chat is too long to go on with this model, or the model can't answer that way. Null: its bot's. */
    checkModel(a: Access, chat: string, model: Choice | null): void {
      if (model) models.check(a, model)
      const ref = chats.wouldUse(a, chat, model), now = chats.modelOf(a, chat), found = ref && models.find(a, ref)
      // The same model in another way takes no more room, and sending says it if there is none.
      if (found && !(now?.account === ref!.account && now.model === ref!.model) && !fits(chats.open(a), chat, botOf(a, chat), ref!, found.context)) throw new Refused(`This session is too long for ${found.name}. Choose a model with more room, or start a new session with it.`)
    },
    /** Ends an answer where it is. One that has ended stays as it is, so that a stop that came late does no harm to the next. */
    stop(a: Access, chat: string, message: string): Message {
      const db = chats.open(a), m = chats.message(a, chat, message)
      if (m.from !== "model") throw new Refused("Only an answer can be stopped.")
      if (running.get(key(a.space, chat))?.writing?.message === message) halt(db, a, chat)
      return chats.message(a, chat, message)
    },
    /**
     * Asks again after `message`, the last in its chat: an answer that didn't get to its end, or
     * something the person said that was never answered. Gives the new answer. If there is one
     * already, because the same was asked twice, it gives that and does nothing more.
     */
    again(a: Access, chat: string, message: string): Message {
      const db = chats.open(a), m = chats.message(a, chat, message)
      const after = db.prepare("SELECT id, sender FROM messages WHERE chat = ? AND created > ? ORDER BY created LIMIT 1").get(chat, m.created) as { id: string; sender: Message["from"] } | undefined
      if (after?.sender === "model") return chats.message(a, chat, after.id)
      if (after) throw new Refused("The chat has gone on since.")
      if (m.from === "model" && !["stopped", "interrupted", "failed"].includes(m.state)) throw new Refused(m.state === "writing" ? "This answer is still being written." : "This answer is finished.")
      if (running.has(key(a.space, chat))) throw new Refused("Fenir is answering this now.")
      if (!chats.modelOf(a, chat)) throw new Refused("Choose a model first.")
      const first = transaction(db, () => {
        db.prepare("UPDATE chats SET active = ? WHERE id = ?").run(now(), chat) // it moves up in the list, as when they write
        readTo(db, chat)
        return begin(db, a, chat)
      })
      void answerAll(db, a, chat, first)
      return chats.message(a, chat, first.message)
    },
    /** Stops what is being written in a chat that was just deleted. */
    drop: (a: Access, chat: string): void => halt(chats.open(a), a, chat),
    close(): void {
      closed = true
      for (const r of running.values()) r.stop.abort()
    },
  }
}
export type Answers = ReturnType<typeof openAnswers>
