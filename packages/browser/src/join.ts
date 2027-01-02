// The other end of main.ts: a person's browsers in another process, used as if
// they were here.
import type { Readable, Writable } from "node:stream"
import { NoBrowser, type Place } from "./place.ts"
import type { Act, Done, Given, Input, Kept, Picture, Size, Waits } from "./browsers.ts"
import type { Parcel } from "./state.ts"
import { readLines, type FromBrowsers, type ToBrowsers } from "./lines.ts"

/** Without its number, which `ask` gives it. */
type Ask = ToBrowsers extends infer T ? T extends { n: number } ? Omit<T, "n"> : never : never
type Call = { answer: PromiseWithResolvers<unknown>; waits?: ((on: Waits | null) => void) | undefined; send: ((p: Picture) => Promise<void> | void) | undefined; take?: ((piece: Buffer) => Promise<void>) | undefined }

const lost = "The browser's process ended."

/** `to` and `from` are that process's input and output. `check` and `turn` are Place's, and are answered here, outside of the person's limits. */
export function joinBrowsers(to: Writable, from: Readable, check: () => Promise<string | undefined>, turn: NonNullable<Place["turn"]> = async () => {}) {
  const calls = new Map<number, Call>(), turns = new Map<number, AbortController>(), over = Promise.withResolvers<void>()
  let n = 0, ended = false
  const say = (m: ToBrowsers) => { if (!ended) to.write(`${JSON.stringify(m)}\n`) }
  function end(): void {
    if (ended) return
    ended = true
    for (const c of calls.values()) c.answer.reject(new Error(lost)) // it was on its way, so nobody knows how far it came
    calls.clear()
    for (const t of turns.values()) t.abort()
    turns.clear()
    to.destroy()
    over.resolve()
  }
  to.on("error", end)
  to.on("close", end)
  readLines<FromBrowsers>(from, (m) => {
    if ("check" in m) return void check().catch(() => "It isn't known whether people are kept apart here.").then((why) => say({ n: m.n, do: "checked", why }))
    if ("turn" in m) {
      const over = new AbortController()
      turns.set(m.n, over)
      return void turn(() => { if (!over.signal.aborted) say({ n: m.n, do: "queued" }) }, over.signal).then(() => { if (!over.signal.aborted) say({ n: m.n, do: "go" }) }, () => {})
    }
    if ("over" in m) { turns.get(m.n)?.abort(); turns.delete(m.n); return }
    const c = calls.get(m.n)
    if (!c) return
    if ("waits" in m) return c.waits?.(m.waits)
    if ("picture" in m) {
      const { jpeg, ...rest } = m.picture
      // One that can't be passed on ends the watching.
      return void (async () => c.send?.({ ...rest, ...(jpeg ? { jpeg: Buffer.from(jpeg, "base64") } : {}) }))().then(() => say({ n: m.n, do: "seen" }), () => say({ n: m.n, do: "stop" }))
    }
    if ("piece" in m) return void (async () => c.take?.(Buffer.from(m.piece, "base64")))().then(() => say({ n: m.n, do: "seen" }), () => say({ n: m.n, do: "stop" }))
    calls.delete(m.n)
    if ("none" in m) c.answer.reject(new NoBrowser(m.none))
    else if ("failed" in m) c.answer.reject(new Error("The browser couldn't do this."))
    else c.answer.resolve(m.result)
  }, end)

  async function ask<T>(m: Ask, signal?: AbortSignal, send?: Call["send"], take?: Call["take"], waits?: Call["waits"]): Promise<T> {
    if (ended) throw new NoBrowser(lost)
    const mine = ++n, answer = Promise.withResolvers<unknown>(), stop = () => say({ n: mine, do: "stop" })
    calls.set(mine, { answer, send, take, waits })
    say({ n: mine, ...m } as ToBrowsers)
    if (signal?.aborted) stop()
    signal?.addEventListener("abort", stop, { once: true })
    try { return await answer.promise as T } finally { signal?.removeEventListener("abort", stop) }
  }

  return {
    async act(bot: string, chat: string, act: Act, signal?: AbortSignal, waits?: (on: Waits | null) => void): Promise<Done> {
      if (signal?.aborted) return { done: "no", why: "This was stopped." }
      if (ended) throw new NoBrowser(lost)
      try { return await ask<Done>({ do: "act", bot, chat, act }, signal, undefined, undefined, waits) } catch (e) {
        // It was on its way when the process ended, so nobody saw whether it was done.
        if (ended && act.do !== "read" && act.do !== "find" && act.do !== "look") return { done: "unknown", why: "The browser ended during this, and it isn't known whether it took effect. Look at the page before you go on, and don't just repeat it." }
        throw ended && !(e instanceof NoBrowser) ? new NoBrowser(lost) : e
      }
    },
    takeOver: (bot: string, chat: string) => ask<null>({ do: "takeOver", bot, chat }).then(() => {}),
    handBack: (bot: string, chat: string, { from }: { from?: string | undefined } = {}) => ask<null>({ do: "handBack", bot, chat, from }).then(() => {}),
    input: (bot: string, chat: string, input: Input) => ask<boolean>({ do: "input", bot, chat, input }),
    size: (bot: string, chat: string, size: Size) => ask<null>({ do: "size", bot, chat, size }).then(() => {}),
    /** Until `signal` says it's over. Rejected if there is nothing to watch, or not anymore. */
    watch: (bot: string, chat: string, send: NonNullable<Call["send"]>, signal: AbortSignal) => ask<null>({ do: "watch", bot, chat }, signal, send).then(() => {}),
    /** Keeps it from being stopped until `signal`, for a while at most. */
    hold: (bot: string, chat: string, signal: AbortSignal) => ask<null>({ do: "hold", bot, chat }, signal).then(() => {}),
    /** One that the page offered, piece by piece. It is gone from there afterwards. Gives what the bot must not read in it. */
    take: (bot: string, chat: string, id: string, piece: (p: Buffer) => Promise<void>, signal?: AbortSignal) => ask<string[]>({ do: "take", bot, chat, id }, signal, undefined, piece),
    /** Brings a file for the bot to give to a page, in order. */
    give: (bot: string, chat: string, file: Given, from: number, data: Buffer) => ask<null>({ do: "give", bot, chat, file, from, data: data.toString("base64") }).then(() => {}),
    turn: (bot: string, chat: string) => ask<"bot" | "person">({ do: "turn", bot, chat }),
    kept: () => ask<Kept[]>({ do: "kept" }),
    /** Why no browser can run there, if none can. */
    cannot: () => ask<string | null>({ do: "cannot" }).then((why) => why ?? undefined),
    running: () => ask<string[]>({ do: "running" }),
    spare: (ms: number) => ask<boolean>({ do: "spare", ms }),
    dropChat: (bot: string, chat: string) => ask<null>({ do: "dropChat", bot, chat }).then(() => {}),
    rest: (bot: string) => ask<null>({ do: "rest", bot }).then(() => {}),
    epoch: (bot: string) => ask<number>({ do: "epoch", bot }),
    /** As `take`, with all that the browser holds. It ends there. */
    async leave(bot: string): Promise<Parcel> {
      const all: Buffer[] = [], secrets = await ask<string[]>({ do: "leave", bot }, undefined, undefined, async (p) => { all.push(p) })
      return { data: Buffer.concat(all), secrets }
    },
    bring: (bot: string, epoch: number, { data, ...p }: { size: number; from: number; data: Buffer; secrets: string[]; gone?: string | undefined }) => ask<null>({ do: "bring", bot, epoch, ...p, data: data.toString("base64") }).then(() => {}),
    dropBot: (bot: string) => ask<null>({ do: "dropBot", bot }).then(() => {}),
    /** The process stops its browsers and ends by itself. */
    close(): void { if (!ended) to.end() },
    /** Resolved when the process is gone. All that comes after is refused, and a new one has to be started. */
    ended: over.promise,
  }
}
export type JoinedBrowsers = ReturnType<typeof joinBrowsers>
