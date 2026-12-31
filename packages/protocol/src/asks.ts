// What the server asks a runner to do at once and answer: an action in a
// browser, a part of a command's output. A command that has to outlive the
// connection isn't one of these. It goes through the sync.
import { bad, id, integer, object, text } from "./parse.ts"

/**
 * One line each, over a connection that the runner opens and that stays open.
 * The first says which connection it is. An empty line only says that it still
 * stands. `to`: the part of the runner that it is for, which knows what `what` is.
 */
export type AskLine =
  | { asks: string }
  | { n: number; space: string; to: string; what: unknown }
  | { n: number; stop: true }
/** `part`: something on the way to the result, like a picture. The next one is sent when this was taken. `none`: it can't be done here and nothing happened, in words for people. `failed`: it broke, and what it did isn't known. */
export type AskAnswer = { asks: string; n: number } & ({ part: unknown } | { result: unknown } | { none: string } | { failed: true })
export const askAliveMs = 15_000

export function parseAskLine(x: unknown): AskLine {
  const l = object(x, "line")
  if (l.asks !== undefined) return { asks: id(l.asks, "asks") }
  const n = integer(l.n, "n")
  if (l.stop !== undefined) return l.stop === true ? { n, stop: true } : bad("stop")
  return { n, space: id(l.space, "space"), to: id(l.to, "to"), what: l.what }
}

export function parseAskAnswer(x: unknown): AskAnswer {
  const a = object(x, "answer"), which = { asks: id(a.asks, "asks"), n: integer(a.n, "n") }
  if (Object.keys(a).filter((k) => ["part", "result", "none", "failed"].includes(k)).length !== 1) bad("an answer says one thing")
  if ("part" in a) return { ...which, part: a.part }
  if ("result" in a) return { ...which, result: a.result }
  if ("none" in a) return { ...which, none: text(a.none, "none") }
  return a.failed === true ? { ...which, failed: true } : bad("failed")
}
