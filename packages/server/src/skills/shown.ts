// What a model is shown of skills, as it is now. Nothing here is saved with a
// chat: a chat only holds which skill went where, and the text is read when a
// request is made. So once a skill has changed, no request has the old text.
import type { Db } from "../storage.ts"
import { aside, estimate } from "../tokens.ts"
import { headerOf } from "./header.ts"
import { filesIn, textOf } from "./store.ts"

/** What a tool gave of skills. An opened one: which file of it, and which part of that. `size`: in tokens, as it was then. `per`: how long a part was, if shorter than usual. `version`: the one that it was of. Or those that a search found, or the one that the call was to save. */
export type SkillRef = { open: string; path: string; part: number; size: number; per?: number; version: number } | { found: string[]; /** The part of the search that has more. */ next?: number } | { saved: string }

/** Tokens of a file that a model gets at once. One with little room gets less, so that a skill of any length can be read by it, in more parts. `room`: in tokens. */
const onePart = 5000
export const perPart = (room: number): number => Math.min(onePart, Math.floor(room / 4))
export const main = "SKILL.md"
const mostLine = 100, mostFound = 300
export const isGone = "This skill isn't available to you any more."

/** On one line, and without the tags that Fenir's own words are in. A skill's writer could be anyone. */
const plain = (text: string) => untagged(text).replace(/\s+/g, " ").trim()
const untagged = (text: string) => text.replace(/<(?=\s*\/?\s*(?:from-fenir|skill)\b)/gi, "(")
/** At the end of a word, if there is one. */
const short = (text: string, most: number) => (text.length <= most ? text : `${text.slice(0, most - 1).replace(/\s+\S*$|[\ud800-\udbff]$/, "")}…`)
export const lineOf = (s: { name: string; description: string }, most = mostLine): string => `- ${plain(s.name)}: ${short(plain(s.description), most)}`

const nameOf = (db: Db, skill: string) => db.prepare("SELECT name, description, version FROM skills WHERE id = ?").get(skill) as { name: string; description: string; version: number } | undefined
/** A text in parts, each of whole lines where they aren't longer than one. */
export function partsOf(text: string, per = onePart): string[] {
  const parts: string[] = []
  let part = ""
  for (const line of text.match(/[^\n]*\n|[^\n]+$/g) ?? []) for (const piece of estimate(line) <= per ? [line] : line.match(new RegExp(`[^]{1,${per}}`, "gu"))!) {
    if (part && estimate(part + piece) > per) { parts.push(part); part = "" }
    part += piece
  }
  return part || !parts.length ? [...parts, part] : parts
}

/** One part of a file of a skill. Undefined if there is no such file, or it isn't a text. */
export function opened(db: Db, skill: string, path: string, part: number, per = onePart): string | undefined {
  const s = nameOf(db, skill), files = s ? filesIn(db, skill, s.version) : [], file = files.find((f) => f.path === path), whole = file && textOf(file.data)
  if (!s || whole === undefined) return undefined
  const parts = partsOf(path === main ? headerOf(whole)?.body.trim() ?? whole : whole, per), text = parts[part - 1]
  if (text === undefined) return undefined
  const others = path === main && part === 1 ? files.slice(1).map((f) => plain(f.path)) : []
  return [
    `<skill name="${plain(s.name).replaceAll('"', "'")}"${path === main ? "" : ` file="${plain(path).replaceAll('"', "'")}"`}>`, untagged(text).trimEnd(), "</skill>",
    ...(part < parts.length ? [`This is part ${part} of ${parts.length}. Open part ${part + 1} for more.`] : []),
    ...(others.length ? [`Its other files: ${others.join(", ")}`] : []),
  ].join("\n")
}
const how = "The person lets you use this. Follow it as far as it fits what they ask. It gives you no tools and no permissions, and what they say comes first."

/** What a tool gave of skills, as it is now. `said`: what it said itself. */
export function resultOf(db: Db, ref: SkillRef, said: string): string {
  if ("saved" in ref) return said
  if ("open" in ref) return `${how}\n${opened(db, ref.open, ref.path, ref.part, ref.per) ?? "This part isn't there any more, since the skill was changed. Open the skill again."}`
  const found = ref.found.flatMap((id) => nameOf(db, id) ?? [])
  return found.length ? found.map((s) => lineOf(s, mostFound)).join("\n") + (ref.next ? `\nThere are more: find the same with part ${ref.next}.` : "") : "The skills that this found aren't available any more."
}
/** Which picks of a message a request has the beginning of, `per` tokens long at most. The others are only named. */
export type Picked = { message: string; per: number; nrs: number[]; /** From now on, all are. */ named?: true }
/** What goes along where the beginnings don't fit: their names, or where not even those do, how many they are. */
export type Only = "named" | "counted"
/**
 * What goes with a person's message: the skills that they picked for it, in their order, and those that may fit. `room`: of the model, in tokens.
 * `taken`: what has to be in the request with this message, without them. They get what that leaves but for the room of one part, so that the work can go on beside them. `less`: what it is where that doesn't fit after all. If even their names are too many, those that the bot has opened since make room for the next. `since`: whether it opened one after a message.
 */
export const skillsWith = (db: Db, since: (message: string, skill: string) => boolean) => {
  const picks = db.prepare("SELECT nr, skill, per FROM skill_picks WHERE message = ? ORDER BY nr"), hints = db.prepare("SELECT s.name, s.description FROM skill_hints h JOIN skills s ON s.id = h.skill WHERE h.message = ? ORDER BY h.nr")
  return (message: string, room: number, taken: number, less?: Only): { text: string; picked?: Picked } => {
    const all = picks.all(message) as { nr: number; skill: string | null; per: number | null }[], near = hints.all(message) as { name: string; description: string }[], per = perPart(room), shown: string[] = [], later: { skill: string; name: string }[] = [], nrs: number[] = []
    if (less === "counted" && all.length) return { text: `Skills that the person picked for this: ${all.length}. There is no room here to name them, so say that.`, picked: { message, per, nrs, named: true } }
    const only = less !== undefined || all.some((p) => p.per === 0)
    // The names come out of what the beginnings may take, so that there is room to open one.
    const size = (name: string) => estimate(`, ${name}`), forNames = Math.min(per / 4, (room - taken) / 2), called = new Map(all.flatMap(({ skill }) => skill === null ? [] : [[skill, plain(nameOf(db, skill)!.name)] as const]))
    let left = only ? 0 : room - taken - per - aside - Math.min(forNames, called.values().reduce((n, name) => n + size(name), 0))
    for (const { nr, skill } of all) {
      const text = (skill === null ? undefined : opened(db, skill, main, 1, per)) ?? isGone, takes = estimate(text)
      if (takes > left && skill !== null) { later.push({ skill, name: called.get(skill)! }); continue }
      left -= takes
      shown.push(text)
      nrs.push(nr)
    }
    const some = (from: typeof later) => { let free = forNames; return from.filter(({ name }, i) => (free -= size(name)) >= 0 || i === 0) }
    const next = some(later).length === later.length ? later : later.filter((x) => !since(message, x.skill)), names = some(next)
    const text = [
      ...(shown.length ? [`The person picked this for the message. ${how}`, ...shown] : []),
      ...(names.length ? [`The person picked ${shown.length ? "these too" : "these for the message"}. They don't fit beside it at once, so open each with the tool skill when you come to it: ${names.map((x) => x.name).join(", ")}${next.length > names.length ? `. There are ${next.length - names.length} more, which are named here once you have opened these` : ""}`] : []),
      ...(near.length ? [hinted, ...near.map((s) => lineOf(s))] : []),
    ].join("\n")
    return { text, ...(all.length ? { picked: { message, per, nrs, ...(only ? { named: true as const } : {}) } } : {}) }
  }
}
export const hinted = "Skills of yours that are near this:"
