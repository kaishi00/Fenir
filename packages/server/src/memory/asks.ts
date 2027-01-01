// What a bot wants to save or forget and may not by itself, since it read
// something that a stranger wrote, see outside.ts, and the person asked for
// something like it without saying what. They see a card, and
// their tap stands in place of their own words. No answer is being written by
// then, so nothing of this goes through the bot's tools.
import { randomUUID } from "node:crypto"
import type { Did, Source } from "@fenir/protocol"
import { showAgain, type Chats, type DidId } from "../chats.ts"
import { Refused } from "../commands.ts"
import { NotFound, transaction, type Access, type Db } from "../storage.ts"
import type { Boundary } from "./boundary.ts"
import { readable } from "./readable.ts"
import { withoutSecrets } from "./secrets.ts"

type Asks = Extract<Did, { kind: "asks" }>
/** What would be done. `memories` are replaced or forgotten, and `messages` are old ones that are forgotten too. `elsewhere`: what those say that another memory than Fenir's own has. */
export type Wanted = { what: Asks["what"]; text?: string; applies?: string; memories?: string[]; messages?: string[]; elsewhere?: string[]; source?: Source }
type Row = { id: string; message: string; input: string; forgot: number; answer: "done" | "declined" | null; bot: string; chat: string }

const rows = "SELECT x.*, m.chat, c.bot FROM asks x JOIN messages m ON m.id = x.message JOIN chats c ON c.id = m.chat"
/** All of a bot's, with what each is about. */
export const asksOf = (db: Db, bot: string): (Wanted & { id: string })[] => db.prepare(`${rows} WHERE c.bot = ?`).all(bot).map((r) => ({ ...JSON.parse(r.input as string) as Wanted, id: r.id as string }))
/** Once it is done, a forget says nothing any more of what that was. */
export const forgotten = (db: Db, id: string, at: number): void => { db.prepare("UPDATE asks SET answer = 'done', at = ?, input = ? WHERE id = ? AND answer IS NULL").run(at, JSON.stringify({ what: "forget" } satisfies Wanted), id) }

const since = "Something was forgotten since the bot asked this, so it can't be done any more. If you still want it, tell the bot again."
/** How much of an old message a card shows. */
const longest = 300

export function openAsks(memory: Boundary, chats: Chats, now: () => number = Date.now) {
  const find = (db: Db, id: string) => db.prepare(`${rows} WHERE x.id = ?`).get(id) as Row | undefined
  function shown(a: Access, r: Row): Asks {
    const db = chats.open(a), w = JSON.parse(r.input) as Wanted, read = readable(db), text = db.prepare("SELECT text FROM messages WHERE id = ?")
    const messages = (w.messages ?? []).flatMap((id) => { const m = text.get(id), t = m && withoutSecrets(read(id, m.text as string)); return t ? [t.length > longest ? `${t.slice(0, longest)}…` : t] : [] })
    return {
      kind: "asks", id: r.id, what: w.what, text: w.text === undefined ? null : `${w.text}${w.applies === undefined ? "" : `. Only for: ${w.applies}`}`,
      replaces: [...(w.memories ?? []).flatMap((id) => memory.look(a, id).text ?? []), ...(w.elsewhere ?? []), ...messages], answer: r.answer ?? "open",
    }
  }
  chats.showsDid("asks", (a, id) => { const r = find(chats.open(a), id); return r && shown(a, r) })

  /** Does it, and says so. Asked again after a crash in between, it finds what it saved by its ID. */
  async function agreed(a: Access, db: Db, { id, bot, chat, message, forgot, input }: Row): Promise<void> {
    if (memory.forgot(a, bot) !== forgot) throw new Refused(since)
    const w = JSON.parse(input) as Wanted, { memories = [], messages, text } = w
    const there = (one: string) => memory.one(a, bot, one).then(() => true, (e: unknown) => { if (e instanceof NotFound) return false; throw e })
    const saved = await there(id), still = saved && w.what === "correct" && (await Promise.all(memories.map(there))).some((x) => x) // another memory saves first, and may have failed to delete the old ones
    if (!saved || still) {
      if (!saved && !(await Promise.all(memories.map(there))).every((x) => x)) throw new Refused("What this is about isn't remembered any more.")
      if (memory.forgot(a, bot) !== forgot || !find(db, id)) throw new Refused(since) // while this looked
      const m = { id, text: text ?? "", basis: "said" as const, chat, message, ...(w.source === undefined ? {} : { source: w.source }), ...(w.applies === undefined ? {} : { applies: w.applies }) }
      if (w.what === "forget") await memory.forget(a, bot, memories, { text, messages, ask: id })
      else if (w.what === "correct") await memory.replace(a, bot, memories, m, m.text)
      else await memory.add(a, bot, m)
    }
    if (w.what === "forget") forgotten(db, id, now())
    else db.prepare("UPDATE asks SET answer = 'done', at = ? WHERE id = ? AND answer IS NULL").run(now(), id)
  }

  const answering = new Map<string, Promise<void>>()
  return {
    /** Saves what a bot wants, for the person to answer. Whoever calls this shows it in that answer. */
    async ask(a: Access, message: string, w: Wanted, signal: AbortSignal): Promise<DidId> {
      const db = chats.open(a), { bot } = db.prepare("SELECT c.bot FROM messages m JOIN chats c ON c.id = m.chat WHERE m.id = ?").get(message) as { bot: string }, forgot = memory.forgot(a, bot)
      const elsewhere = await Promise.all((w.memories ?? []).filter((id) => memory.look(a, id).text == null).map(async (id) => (await memory.one(a, bot, id)).text))
      signal.throwIfAborted()
      if (memory.forgot(a, bot) !== forgot) throw new Refused("Not saved: something was forgotten in the meantime.")
      const id = randomUUID(), input = JSON.stringify({ ...w, ...(elsewhere.length ? { elsewhere } : {}) } satisfies Wanted)
      // One that no message shows was saved just before the server stopped, and nobody could answer it.
      if (db.prepare(`${rows} WHERE c.bot = ? AND x.input = ? AND x.forgot = ? AND x.answer IS NULL AND EXISTS (SELECT 1 FROM json_each(m.did) WHERE value ->> 'id' = x.id)`).get(bot, input, forgot)) throw new Refused("The person has a card for this already and hasn't answered it yet.")
      db.prepare("INSERT INTO asks (id, message, input, forgot) VALUES (?, ?, ?, ?)").run(id, message, input, forgot)
      return { kind: "asks", id }
    },
    /** The person's answer, which counts once: a second one gets the first. */
    async answer(a: Access, id: string, answer: "done" | "declined"): Promise<Asks> {
      const db = chats.open(a), at = `${a.space}/${id}`, r = find(db, id)
      if (!r) throw new NotFound()
      await answering.get(at)?.catch(() => {})
      if (find(db, id)?.answer === null) {
        const run = (async () => {
          try {
            if (answer === "done") await agreed(a, db, r)
            else db.prepare("UPDATE asks SET answer = 'declined', at = ? WHERE id = ? AND answer IS NULL").run(now(), id)
          } finally { // also if only a part of it worked
            if (db.isOpen) { transaction(db, () => showAgain(db, id)); chats.saved(a.space) }
          }
        })()
        answering.set(at, run)
        try { await run } finally { answering.delete(at) }
      }
      const done = find(db, id)
      if (!done) throw new NotFound() // its chat was deleted meanwhile
      return shown(a, done)
    },
  }
}
export type AsksOpen = ReturnType<typeof openAsks>
