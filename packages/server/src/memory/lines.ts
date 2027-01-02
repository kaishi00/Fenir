// How a model is shown what is remembered. Every text in it was written by
// somebody, so none may look like something that Fenir says.
import { dayIn } from "../days.ts"
import { untagged } from "../outside.ts"
import type { Db } from "../storage.ts"
import type { MemoryRow } from "./rank.ts"
import { sourceLine } from "./source.ts"

/** On one line, and without the tags that Fenir's own words are in. */
export const plain = (text: string): string => untagged(text).replace(/\s+/g, " ").trim()

/** Short names for a memory and an old message, which a model can give back. */
export const codeOf = (kind: "m" | "p", id: string): string => `${kind}-${id.slice(0, 8)}`
/** The start of the ID that a code stands for, however the model put it. */
export const idOf = (kind: "m" | "p", code: string): string | undefined => new RegExp(`^\\[?${kind}-([A-Za-z0-9][A-Za-z0-9-]{0,7})\\]?$`).exec(code.trim())?.[1]

const dayOf = (at: number) => dayIn("UTC", at)

/** Such as "- [m-1a2b3c4d] Prefers Muse. Only for: casual chat (2026-12-30)". `old`: what it replaced. */
export function memoryLine(m: MemoryRow, old: { text: string }[] = []): string {
  const replaced = old.map((o) => `"${plain(o.text)}"`).join(" and ")
  return `- [${codeOf("m", m.id)}] ${plain(m.text)}${m.applies ? `. Only for: ${plain(m.applies)}` : ""} (${m.basis === "said" || m.source ? "" : "noticed "}${dayOf(m.about ?? m.created)}${m.source ? `, ${sourceLine(m.source)}` : ""})${replaced ? `. Replaces ${replaced}` : ""}`
}
/** `day`: where the person was. */
export type OldMessage = { message: string; from: "person" | "model"; created: number; day?: string | null; text: string; now?: MemoryRow; /** For what a tool gave: which one, with what. */ used?: string }
/** That something changed stands before the old words: after them, a model once took the new dose of a pill for the old one. */
export function passageLine(p: OldMessage): string {
  return `- [${codeOf("p", p.message)}] ${p.day ?? dayOf(p.created)}, ${p.from === "person" ? "the person" : p.used === undefined ? "you" : `what you got from ${plain(p.used)}`}${p.now ? `, before this changed to "${plain(p.now.text)}"` : ""}: ${plain(p.text)}`
}

const headings = { memories: "What you remember:", passages: "From before, in your chats with them:" }
/** Neither a memory nor a message: something that Fenir says about them. */
type Line = { memory: string | null; passage: string | null; text: string }
/** All that went with one message. */
export function noteOf(lines: Line[]): string {
  const of = (heading: string, some: Line[]) => (some.length ? [heading, ...some.map((l) => l.text)] : [])
  return [...of(headings.memories, lines.filter((l) => l.passage === null)), ...of(headings.passages, lines.filter((l) => l.passage !== null))].join("\n")
}
/** What went with a message. */
export const givenWith = (db: Db) => {
  const all = db.prepare("SELECT memory, passage, text FROM given WHERE message = ? ORDER BY nr")
  return (message: string): string => noteOf(all.all(message) as Line[])
}
