// Where one memory can take the place of another. A memory keeps facts, and
// nothing else: which bot is asked, what was said in chats, what is hidden in
// them, how much goes into a request and what may be remembered at all stays
// here, whichever memory is used. Fenir's own is the only one that there is.
// Everything outside this folder goes through here.
import { randomUUID } from "node:crypto"
import { isId, most, type Memory as Remembered } from "@fenir/protocol"
import type { Chats } from "../chats.ts"
import { Refused } from "../commands.ts"
import { NotFound, type Access } from "../storage.ts"
import type { Limits } from "./given.ts"
import type { Here } from "./search.ts"
import type { Added, Found, Looked, Memory, NewMemory, Replaced } from "./store.ts"
import type { MemoryRow } from "./rank.ts"
import { isSource } from "./source.ts"
import { looksSecret } from "./secrets.ts"

/** How long an answer waits for what is remembered about it. Then it begins without that. */
export const patienceMs = 300
/** How long a bot or a person waits who asked the memory for something. */
const answersMs = 5000

const longestQuote = 2000

/** `of`: whose it is, as it was given when it was saved. */
export type Theirs = MemoryRow & { of: string }
/**
 * Another memory than Fenir's own. `of` stands for one bot of one person. What it gives is text from outside, so it is
 * checked, and what isn't of the one that was asked for is dropped. The start of an ID, 8 characters, tells it from others.
 */
export type OtherMemory = {
  /** What it has about a text, the best first. */
  find(of: string, text: string, signal: AbortSignal): Promise<Theirs[]>
  /** The same ID twice saves it once. */
  save(of: string, m: MemoryRow, signal: AbortSignal): Promise<void>
  /** One, by its ID or the first 8 characters of that. */
  get(of: string, id: string, signal: AbortSignal): Promise<Theirs | undefined>
  /** A page of them, the newest first. */
  list(of: string, before: string | undefined, signal: AbortSignal): Promise<{ memories: Theirs[]; next: string | null }>
  /** Resolves once they are gone, with their earlier versions. One that is gone already is no mistake. */
  delete(of: string, ids: string[], signal: AbortSignal): Promise<void>
  /** Deletes all that it has of this one. */
  empty(of: string, signal: AbortSignal): Promise<void>
}

type Of = { a: Access; bot: string }
const text = (x: unknown, longest: number): x is string => typeof x === "string" && x.length > 0 && x.length <= longest
const named = (x: unknown) => (typeof x === "string" && isId(x) ? x : null)
/** Over several lines, a secret can look like none until they are one. */
const secret = (x: string) => looksSecret(x) || looksSecret(x.replace(/\s+/g, " "))
const time = (x: unknown): x is number => Number.isSafeInteger(x) && Math.abs(x as number) <= 8.64e15

/** As it may go to a model or an app, or undefined if it may not. */
function checked(of: string, m: Theirs | undefined): MemoryRow | undefined {
  if (!m || m.of !== of || !text(m.text, most.memory) || named(m.id) === null || secret(m.text)) return undefined
  const applies = m.applies ?? null
  if (applies !== null && (!text(applies, most.memory) || secret(applies))) return undefined // without it, it would hold always
  return {
    id: m.id, text: m.text, basis: m.basis === "said" ? "said" : "noticed", chat: named(m.chat), message: named(m.message), quote: text(m.quote, longestQuote) ? m.quote : null,
    created: time(m.created) ? m.created : 0, about: time(m.about) ? m.about : null, applies, ...(isSource(m.source) ? { source: m.source } : {}),
  }
}

/** `other`: what a person uses in place of Fenir's own memory. */
export function openBoundary(own: Memory, chats: Chats, changed: (person: string) => void, now: () => number = Date.now, other: (a: Access) => OtherMemory | undefined = () => undefined) {
  const closing = new AbortController()
  const nameOf = ({ a, bot }: Of) => JSON.stringify([a.space, bot])
  /** What may be used of what it gave. What was forgotten isn't, also if it still has that. */
  const some = (of: Of, all: Theirs[]): MemoryRow[] => {
    const name = nameOf(of), found = all.flatMap((m) => checked(name, m) ?? []), gone = own.goneOf(of.a, found.map((m) => m.id))
    return found.filter((m) => !gone.has(m.id))
  }
  /** By whose it is: the last thing that writes or deletes. They go one after another, so that what was asked for later also happens later. */
  const last = new Map<string, Promise<unknown>>()
  function inTurn<T>(name: string, run: () => Promise<T>): Promise<T> {
    const turn = (last.get(name) ?? Promise.resolve()).then(run, run), end = turn.catch(() => {}).finally(() => { if (last.get(name) === end) last.delete(name) })
    last.set(name, end)
    return turn
  }
  const unreached = "The memory can't be reached now. Try again later."
  /** Asks it for something, and gives up on it. Whatever goes wrong in it says nothing to people, and never what it was about. */
  async function ask<T>(waitMs: number, run: (signal: AbortSignal) => Promise<T>, problem = unreached): Promise<T> {
    const signal = AbortSignal.any([closing.signal, AbortSignal.timeout(waitMs)]), late = Promise.withResolvers<never>(), stop = () => late.reject(signal.reason)
    signal.addEventListener("abort", stop, { once: true })
    try { signal.throwIfAborted(); return await Promise.race([late.promise, run(signal)]) } catch (e) {
      console.error(`Another memory failed: ${(e as Error)?.name}`)
      throw new Refused(problem)
    } finally { signal.removeEventListener("abort", stop) }
  }
  const shown = (m: MemoryRow): Remembered => { const { quote: _, ...rest } = m; return { ...rest, history: [] } }
  /** Those that it has, by their IDs or codes. What wasn't asked for isn't touched. */
  async function those(o: OtherMemory, of: Of, ids: string[]): Promise<MemoryRow[]> {
    chats.bot(of.a, of.bot)
    return some(of, await ask(answersMs, async (signal) => (await Promise.all([...new Set(ids)].map(async (id) => { const m = await o.get(nameOf(of), id, signal); return m && (m.id === id || m.id.slice(0, 8) === id) ? m : undefined }))).filter((m) => m !== undefined)))
  }
  /** What was just hidden here. If the other memory can't delete it now, it still isn't used again. */
  async function deleted(o: OtherMemory, of: Of, gone: string[]): Promise<void> {
    changed(of.a.person)
    if (gone.length) await remove(o, of, gone, "It is forgotten here and no bot gets it again, but the memory couldn't be reached and may still have it.")
  }
  const remove = (o: OtherMemory, of: Of, ids: string[], problem?: string) => ask(answersMs, (signal) => o.delete(nameOf(of), ids, signal), problem)
  /** `forgot`: what that was when this was asked for. In its turn. */
  async function save(o: OtherMemory, of: Of, m: NewMemory, forgot: number, change?: string): Promise<{ memory: MemoryRow; known: boolean }> {
    const clean = own.check(of.a, of.bot, m, change), there = m.id === undefined ? undefined : (await those(o, of, [m.id]))[0]
    if (there) {
      if (there.text !== clean) throw new Refused("Another memory already has this ID.")
      return { memory: there, known: true }
    }
    if (own.forgot(of.a, of.bot) !== forgot) throw new Refused("Not saved: something was forgotten in the meantime.") // it may be about that
    const memory: MemoryRow = { id: m.id ?? randomUUID(), text: clean, basis: m.basis, chat: m.chat ?? null, message: m.message ?? null, quote: m.quote ?? null, created: now(), about: m.about ?? null, applies: m.applies ?? null, ...(m.source === undefined ? {} : { source: m.source }) }
    await ask(answersMs, (signal) => o.save(nameOf(of), memory, signal), "The memory didn't answer. It isn't known whether this was saved.")
    changed(of.a.person)
    return { memory, known: false }
  }

  return {
    /**
     * Looks for what is remembered about a text, for `give`, once this is called. It never takes longer than an answer may wait, and never fails.
     * Undefined if there is nothing to wait for, since `give` finds it by itself.
     */
    before(a: Access, chat: string, text: string, before?: string): (() => Promise<Looked>) | undefined {
      const o = other(a), of = { a, bot: chats.get(a, chat).bot }
      return o ? () => ask(patienceMs, (signal) => o.find(nameOf(of), text, signal)).then((all) => ({ memories: some(of, all) })).catch(() => ({ memories: [] })) : own.before(a, chat, text, before)
    },
    /** Saves with a message what is remembered about it. `looked`: from `before`. In the caller's transaction. */
    give: (a: Access, chat: string, message: string, text: string, start: number, looked?: Looked): Limits => own.give(a, chat, message, text, start, { looked, elsewhere: other(a) !== undefined }),
    /** Those of Fenir's own of which nobody has said yet when they matter. Another memory finds by its own rules what matters. */
    unscoped: (a: Access, bot: string, most: number): MemoryRow[] => (other(a) ? [] : own.unscoped(a, bot, most)),
    scoped: own.scoped,

    async list(a: Access, bot: string, how: { words?: string | undefined; before?: string | undefined } = {}): Promise<{ memories: Remembered[]; next: string | null }> {
      const o = other(a), of = { a, bot }
      if (!o) return own.list(a, bot, how)
      chats.bot(a, bot)
      if (how.words !== undefined) return { memories: some(of, await ask(answersMs, (signal) => o.find(nameOf(of), how.words!, signal))).map(shown), next: null }
      const { memories, next } = await ask(answersMs, (signal) => o.list(nameOf(of), how.before, signal))
      return { memories: some(of, memories).map(shown), next: next === how.before ? null : next } // or whoever asks for all of them would never end
    },
    async one(a: Access, bot: string, id: string): Promise<Remembered> {
      const o = other(a)
      if (!o) return own.one(a, bot, id)
      const [m] = await those(o, { a, bot }, [id])
      if (!m) throw new NotFound()
      return shown(m)
    },
    /** What a correction made that is asked for again, after another memory deleted what it replaced. */
    async corrected(a: Access, bot: string, m: NewMemory): Promise<Remembered | undefined> {
      const o = other(a), [there] = o && m.id !== undefined ? await those(o, { a, bot }, [m.id]) : []
      return there && there.text === own.check(a, bot, m) ? shown(there) : undefined
    },
    async add(a: Access, bot: string, m: NewMemory): Promise<Added> {
      const o = other(a)
      if (!o) return own.add(a, bot, m)
      const of = { a, bot }, forgot = own.forgot(a, bot)
      return { ...await inTurn(nameOf(of), () => save(o, of, m, forgot)), similar: [] }
    },
    /** Another memory saves the new one first, so that a failure in between loses nothing. A correction hides nothing in the chats. */
    async replace(a: Access, bot: string, ids: string[], m: NewMemory, change: string): Promise<MemoryRow> {
      const o = other(a), of = { a, bot }
      if (!o) return own.replace(a, bot, ids, m, change)
      const forgot = own.forgot(a, bot)
      return inTurn(nameOf(of), async () => {
        if (m.id !== undefined && ids.includes(m.id)) throw new Refused("Another memory already has this ID.")
        const old = await those(o, of, ids), again = m.id !== undefined && (await those(o, of, [m.id])).length > 0
        if (!again && old.length < new Set(ids).size) throw new NotFound()
        const { memory } = await save(o, of, m, forgot, change)
        if (!old.length) return memory
        own.notGiven(a, old.map((x) => x.id)) // nothing says later that it isn't true any more
        await remove(o, of, old.map((x) => x.id), "The new one is saved, but the memory may still have the old one too. Forget that later.")
        return memory
      })
    },
    async history(a: Access, bot: string, id: string): Promise<Replaced[]> { return other(a) ? [] : own.history(a, bot, id) },
    /** Another memory doesn't know what one replaced, so it can't take that back. */
    async undo(a: Access, bot: string, id: string): Promise<void> {
      if (other(a)) throw new Refused("This memory can't take that back. Correct it or forget it instead.")
      own.undo(a, bot, id)
    },
    /** What it says is hidden here before the other memory deletes it, so that this holds even if that fails. */
    async forget(a: Access, bot: string, ids: string[], how: Parameters<Memory["forget"]>[3] = {}): Promise<ReturnType<Memory["forget"]>> {
      const o = other(a), of = { a, bot }
      if (!o) return own.forget(a, bot, ids, how)
      return inTurn(nameOf(of), async () => {
        const asked = await those(o, of, ids), texts = [...asked.map((m) => m.text), ...(how.text === undefined ? [] : [how.text])], has = new Set(asked.map((m) => m.id))
        // And whatever else says the same there.
        const looked = await ask(answersMs, (signal) => Promise.all(texts.map((t) => o.find(nameOf(of), t, signal)))).catch(() => undefined), near = some(of, looked?.flat() ?? [])
        const gone = [...asked, ...own.sayingSame(a, texts, [...new Map(near.filter((m) => !has.has(m.id)).map((m) => [m.id, m])).values()])], done = own.forget(a, bot, ids.filter((id) => !has.has(id)), { ...how, elsewhere: gone })
        await deleted(o, of, [...new Set([...gone.map((m) => m.id), ...own.goneOf(a, ids)])]) // asked again, also what it couldn't delete before
        if (!looked) throw new Refused("It is forgotten, but the memory couldn't be searched for others that say the same. Look for them on its page later.")
        return done
      })
    },
    async places(a: Access, bot: string, id: string): Promise<ReturnType<Memory["places"]>> {
      const o = other(a)
      if (!o) return own.places(a, bot, id)
      const there = await those(o, { a, bot }, [id])
      if (!there.length) throw new NotFound()
      return own.places(a, bot, id, there)
    },
    async undoForget(a: Access, bot: string, id: string): Promise<void> {
      const o = other(a), name = nameOf({ a, bot })
      if (!o) return own.undoForget(a, bot, id)
      await inTurn(name, async () => {
        // First there, so that it can be asked again if that fails. Until it is taken back here, nothing uses it.
        for (const m of own.wouldBeBack(a, bot, id)) await ask(answersMs, (signal) => o.save(name, m, signal), "The memory didn't answer. It isn't known whether it has this again, so it stays forgotten. Try again later.")
        own.undoForget(a, bot, id)
      })
    },
    async search(a: Access, bot: string, text: string, here?: Here): Promise<Found> {
      const o = other(a), name = nameOf({ a, bot })
      if (!o) return own.search(a, bot, text, here)
      const { passages } = await own.search(a, bot, text, here), forgot = own.forgot(a, bot), memories = some({ a, bot }, await ask(answersMs, (signal) => o.find(name, text, signal)))
      return own.forgot(a, bot) === forgot ? { memories: memories.slice(0, 10), passages: passages.map(({ now: _, ...p }) => p) } : { memories: [], passages: [] }
    },
    /** Memories that a model was shown in the messages of a chat that are sent from `start` on, by their codes. */
    async shown(a: Access, chat: string, start: number): Promise<Map<string, string>> {
      const o = other(a), { bot } = chats.get(a, chat)
      if (!o) return own.shown(a, chat, start)
      const { ids, codes } = own.sent(a, chat, start)
      for (const m of await those(o, { a, bot }, [...codes].filter((c) => !ids.has(c)))) ids.set(m.id.slice(0, 8), m.id)
      return ids
    },

    /** Deletes a chat with what is remembered from it. `gone`: called once the chat is, before anything else is waited for. Once the chat is gone it never fails: it gives what to tell the person if another memory may still have something. */
    async removeWith(a: Access, chat: string, gone: () => void, keep = false): Promise<string | undefined> {
      const o = other(a), of = { a, bot: chats.get(a, chat).bot }
      if (!o) { own.removeWith(a, chat, [], keep); gone(); return undefined }
      return inTurn(nameOf(of), async () => {
        const from: MemoryRow[] = []
        for (let before: string | undefined; ;) {
          const { memories, next } = await ask(answersMs, (signal) => o.list(nameOf(of), before, signal))
          from.push(...some(of, memories).filter((m) => m.chat === chat))
          if (next === null || next === before) break
          before = next
        }
        own.removeWith(a, chat, from, keep)
        gone()
        try { await deleted(o, of, from.map((m) => m.id)) } catch (e) { return (e as Error).message }
        return undefined
      })
    },
    /** Before a bot is deleted. If the other memory can't delete what it has, the bot stays, so that this can be tried again. */
    async empty(a: Access, bot: string): Promise<void> {
      const o = other(a), of = { a, bot }
      if (o) await inTurn(nameOf(of), () => ask(answersMs, (signal) => o.empty(nameOf(of), signal), "The bot is still here, because the memory couldn't be reached to delete what it remembers. Try again later."))
    },

    // What Fenir does itself, or can only ask its own memory while a chat is shown or a reader saves.
    ended: own.ended, check: own.check, forgot: own.forgot, sameThing: own.sameThing, lookForgot: own.lookForgot, look: own.look, from: own.from, notice: own.notice, find: own.find,
    async close(): Promise<void> { closing.abort(); await own.close() },
  }
}
export type Boundary = ReturnType<typeof openBoundary>
export type { Looked, Noticed } from "./store.ts"
