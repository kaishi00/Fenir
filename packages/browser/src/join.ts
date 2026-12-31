// The other end of main.ts: a person's browsers in another process, used as if
// they were here.
import type { Readable, Writable } from "node:stream"
import { NoBrowser } from "./place.ts"
import type { Act, Done, Input, Kept, Picture } from "./browsers.ts"
import { readLines, type FromBrowsers, type ToBrowsers } from "./lines.ts"

/** Without its number, which `ask` gives it. */
type Ask = ToBrowsers extends infer T ? T extends { n: number } ? Omit<T, "n"> : never : never
type Call = { answer: PromiseWithResolvers<unknown>; send: ((p: Picture) => Promise<void> | void) | undefined; take?: ((piece: Buffer) => Promise<void>) | undefined }

const lost = "The browser's process ended."

/** `to` and `from` are that process's input and output. `check` is Place's, and is answered here, outside of the person's limits. */
export function joinBrowsers(to: Writable, from: Readable, check: () => Promise<string | undefined>) {
  const calls = new Map<number, Call>(), over = Promise.withResolvers<void>()
  let n = 0, ended = false
  const say = (m: ToBrowsers) => { if (!ended) to.write(`${JSON.stringify(m)}\n`) }
  function end(): void {
    if (ended) return
    ended = true
    for (const c of calls.values()) c.answer.reject(new Error(lost)) // it was on its way, so nobody knows how far it came
    calls.clear()
    to.destroy()
    over.resolve()
  }
  to.on("error", end)
  to.on("close", end)
  readLines<FromBrowsers>(from, (m) => {
    if ("check" in m) return void check().catch(() => "It isn't known whether people are kept apart here.").then((why) => say({ n: m.n, do: "checked", why }))
    const c = calls.get(m.n)
    if (!c) return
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

  async function ask<T>(m: Ask, signal?: AbortSignal, send?: Call["send"], take?: Call["take"]): Promise<T> {
    if (ended) throw new NoBrowser(lost)
    const mine = ++n, answer = Promise.withResolvers<unknown>(), stop = () => say({ n: mine, do: "stop" })
    calls.set(mine, { answer, send, take })
    say({ n: mine, ...m } as ToBrowsers)
    if (signal?.aborted) stop()
    signal?.addEventListener("abort", stop, { once: true })
    try { return await answer.promise as T } finally { signal?.removeEventListener("abort", stop) }
  }

  return {
    async act(bot: string, chat: string, act: Act, signal?: AbortSignal): Promise<Done> {
      if (signal?.aborted) return { done: "no", why: "This was stopped." }
      if (ended) throw new NoBrowser(lost)
      try { return await ask<Done>({ do: "act", bot, chat, act }, signal) } catch (e) {
        // It was on its way when the process ended, so nobody saw whether it was done.
        if (ended && act.do !== "read" && act.do !== "find" && act.do !== "look") return { done: "unknown", why: "The browser ended during this, and it isn't known whether it took effect. Look at the page before you go on, and don't just repeat it." }
        throw ended && !(e instanceof NoBrowser) ? new NoBrowser(lost) : e
      }
    },
    takeOver: (bot: string, chat: string) => ask<null>({ do: "takeOver", bot, chat }).then(() => {}),
    handBack: (bot: string, chat: string) => ask<null>({ do: "handBack", bot, chat }).then(() => {}),
    input: (bot: string, chat: string, input: Input) => ask<boolean>({ do: "input", bot, chat, input }),
    /** Until `signal` says it's over. Rejected if there is nothing to watch, or not anymore. */
    watch: (bot: string, chat: string, send: NonNullable<Call["send"]>, signal: AbortSignal) => ask<null>({ do: "watch", bot, chat }, signal, send).then(() => {}),
    /** One that the page offered, piece by piece. It is gone from there afterwards. Gives what the bot must not read in it. */
    take: (bot: string, chat: string, id: string, piece: (p: Buffer) => Promise<void>, signal?: AbortSignal) => ask<string[]>({ do: "take", bot, chat, id }, signal, undefined, piece),
    turn: (bot: string, chat: string) => ask<"bot" | "person">({ do: "turn", bot, chat }),
    kept: () => ask<Kept[]>({ do: "kept" }),
    running: () => ask<string[]>({ do: "running" }),
    dropChat: (bot: string, chat: string) => ask<null>({ do: "dropChat", bot, chat }).then(() => {}),
    dropBot: (bot: string) => ask<null>({ do: "dropBot", bot }).then(() => {}),
    /** The process stops its browsers and ends by itself. */
    close(): void { if (!ended) to.end() },
    /** Resolved when the process is gone. All that comes after is refused, and a new one has to be started. */
    ended: over.promise,
  }
}
export type JoinedBrowsers = ReturnType<typeof joinBrowsers>
