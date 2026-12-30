// What a person is told about, when, and in which words. It knows no database and no transport.
import type { State } from "@fenir/protocol"

export type Why = "answered" | "needs-you"
/** By how an answer ended. Whoever stopped it knows. */
export function worth(ended: State): Why | undefined {
  if (ended === "done" || ended === "too-long") return "answered"
  return ended === "failed" || ended === "interrupted" ? "needs-you" : undefined
}
/** For so long an app has time to say that it was read. */
export const settleMs = 10_000
/** After that it is no news any more. */
export const lastsMs = 24 * 3600_000
/** How long until the next try, after so many. A service may ask for more. */
export const againMs = (tries: number, first = 30_000): number => Math.min(3600_000, first * 2 ** Math.min(tries, 20))

const most = 180
/** The beginning of an answer as one line, without the marks that only a page can draw. */
export function preview(text: string): string {
  const words = [...text.slice(0, 8000)].slice(0, 4000).join("") // whole letters
    .replace(/^\s*```(chart|mermaid)\b[^]*?(^\s*```|$(?![^]))/gm, (_, k) => (k === "chart" ? " Chart " : " Diagram "))
    .replace(/^\s*(```|~~~).*$/gm, " ").replace(/^\s*(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, "")
    .replace(/!?\[([^\]]*)\]\([^)\s]*\)/g, "$1").replace(/(\*\*|__|~~|`)(?=\S)(.+?)(?<=\S)\1/g, "$2").replace(/(?<![\w*])([*_])(?=\S)([^*_\n]+)(?<=\S)\1(?![\w*])/g, "$2")
    .replace(/[\s\p{Cc}]+/gu, " ").trim()
  const letters = [...words]
  return letters.length > most ? `${letters.slice(0, most - 1).join("").trimEnd()}…` : words
}
