// What the browsers' process and whoever started it say to each other: one JSON
// value in each line.
import type { Readable } from "node:stream"
import type { Act, Done, Given, Input, Kept, Picture, Size, Waits } from "./browsers.ts"

/** `n` is the number of a call, and everything about it carries that. */
export type ToBrowsers = { n: number } & (
  | { do: "act"; bot: string; chat: string; act: Act }
  | { do: "input"; bot: string; chat: string; input: Input }
  | { do: "turn" | "watch" | "hold" | "dropChat"; bot: string; chat: string }
  | { do: "takeOver"; bot: string; chat: string }
  | { do: "handBack"; bot: string; chat: string; from?: string | undefined }
  | { do: "size"; bot: string; chat: string; size: Size }
  | { do: "rest"; bot: string }
  | { do: "dropBot" | "leave" | "epoch"; bot: string }
  | { do: "bring"; bot: string; epoch: number; size: number; from: number; data: string; secrets: string[]; gone?: string | undefined }
  | { do: "take"; bot: string; chat: string; id: string }
  | { do: "give"; bot: string; chat: string; file: Given; from: number; data: string }
  | { do: "running" | "kept" | "cannot" }
  /** Makes room for someone else's: stops the one that nobody has used for longest, if that is at least `ms`. */
  | { do: "spare"; ms: number }
  /** Gives up on an earlier call with this number. */
  | { do: "stop" }
  /** The last picture or piece of a file was passed on, so the next one can come. */
  | { do: "seen" }
  /** The answer to `check`. */
  | { do: "checked"; why?: string | undefined }
  /** About `turn`: others are first, or it may start now. */
  | { do: "queued" }
  | { do: "go" }
)
export type FromBrowsers =
  | { n: number; result: Done | boolean | number | string | string[] | Kept[] | null }
  /** No browser, and why, in words that people can be shown. */
  | { n: number; none: string }
  | { n: number; failed: true }
  | { n: number; picture: Omit<Picture, "jpeg"> & { jpeg?: string } }
  | { n: number; piece: string }
  /** Whether people can still be kept apart here. Asked before every start. */
  | { n: number; check: true }
  /** One more would like to run. */
  | { n: number; turn: true }
  /** The one that got this turn has ended, or doesn't want it anymore. */
  | { n: number; over: true }
  /** What was asked for waits, or doesn't anymore. */
  | { n: number; waits: Waits | null }

/** Something large in pieces, each once the one before was taken. */
export async function cut(data: Buffer, send: (piece: Buffer) => Promise<void>): Promise<void> { for (let at = 0; at < data.length; at += 1 << 20) await send(data.subarray(at, at + (1 << 20))) }

/** The longest line, which the largest picture still fits into. */
const longest = 260 * 1024 * 1024

/** `ended` is called once, also after a line that is too long or isn't JSON. Nothing after that is read. */
export function readLines<T>(from: Readable, each: (line: T) => void, ended: () => void, most = longest): void {
  let rest: string[] = [], size = 0, over = false
  const end = () => { if (!over) { over = true; rest = []; ended() } }
  from.setEncoding("utf8")
  from.on("data", (text: string) => {
    for (let at = 0; !over;) {
      const to = text.indexOf("\n", at), part = text.slice(at, to < 0 ? undefined : to)
      if ((size += part.length) > most) return end()
      rest.push(part)
      if (to < 0) return
      const line = rest.join("")
      rest = []; size = 0; at = to + 1
      let value: T
      try { value = JSON.parse(line) } catch { return end() }
      each(value)
    }
  })
  from.on("end", end)
  from.on("close", end)
  from.on("error", end)
}
