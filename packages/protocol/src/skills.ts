// Skills: how to do one kind of work, for the bots that have it. A skill is a
// folder with a SKILL.md, as in https://agentskills.io.

import { id, integer, list, object, oneOf, text } from "./parse.ts"

/** "ready": all it is known to need is there. "partly": its instructions work, and `missing` doesn't. "not-yet": it isn't offered to bots until `missing` is there. "unclear": it doesn't say what it needs. */
export type SkillFits = { how: "ready" | "partly" | "not-yet" | "unclear"; missing: string[] }
/** "written": by the person, or a bot's that they changed. */
export const skillOrigins = ["written", "imported", "bot"] as const
/**
 * `bot`: the one that made it. `bots`: those that have it. `off`: for all of them. `tokens`: our estimate of its
 * instructions, which a chat pays for once they are opened. `used`: how often, and when last. Null: never.
 */
export type Skill = {
  id: string; name: string; description: string; origin: (typeof skillOrigins)[number]; bot: string | null; version: number
  created: number; changed: number; off: boolean; pinned: boolean; bots: string[]; fits: SkillFits; tokens: number
  used: { last: number | null; times: number; by: { bot: string; times: number }[] }
}
export type SkillFile = { path: string; size: number }
export type SkillVersion = { version: number; at: number; by: "person" | "bot" }
/** `text`: its SKILL.md as it is. `versions`: the newest first. */
export type SkillWhole = Skill & { text: string; compatibility: string | null; files: SkillFile[]; versions: SkillVersion[] }
/** What an import holds, before it is saved. `also`: what its header says beside what Fenir uses. `secrets`: lines that look like a password or a key. `taken`: the bots that have another one of this name. */
export type SkillLook = { name: string; description: string; text: string; compatibility: string | null; also: string[]; files: SkillFile[]; fits: SkillFits; tokens: number; secrets: { path: string; line: number }[]; taken: string[] }

/** What the owner lets a skill have. Null: no limit. `files`, `mb`: of one that is imported. `versions`: how many of each are kept, with the one in use. */
export type SkillLimits = { files: number | null; mb: number | null; versions: number | null }
/** Until the owner says otherwise. Five versions are Eric's pick (2027-01-01). */
export const usualSkillLimits: SkillLimits = { files: 200, mb: 5, versions: 5 }
/** No setting goes over this. An import comes as one request, is held in memory and read through at once, and the server does nothing else for anyone while it reads. */
export const largestSkill = 50
/** The one before is always kept, or what a bot changed couldn't be taken back. */
export const leastVersions = 2
export function parseSkillLimits(x: unknown): SkillLimits {
  const l = object(x, "limits"), one = (k: keyof SkillLimits, least: number, most?: number) => (l[k] === null ? null : integer(l[k], k, least, most))
  return { files: one("files", 1), mb: one("mb", 1, largestSkill), versions: one("versions", leastVersions) }
}

const maybe = (x: unknown, what: string) => (x === null ? null : text(x, what))
function parseFits(x: unknown): SkillFits { const f = object(x, "fits"); return { how: oneOf(f.how, "how", ["ready", "partly", "not-yet", "unclear"]), missing: list(f.missing, "missing", (m) => text(m, "missing")) } }
const parseFiles = (x: unknown): SkillFile[] => list(x, "files", (y) => { const f = object(y, "file"); return { path: text(f.path, "path"), size: integer(f.size, "size") } })
export function parseSkill(x: unknown): Skill {
  const s = object(x, "skill"), u = object(s.used, "used")
  return {
    id: id(s.id), name: text(s.name, "name"), description: text(s.description, "description"), origin: oneOf(s.origin, "origin", skillOrigins), bot: s.bot === null ? null : id(s.bot, "bot"), version: integer(s.version, "version"),
    created: integer(s.created, "created"), changed: integer(s.changed, "changed"), off: s.off === true, pinned: s.pinned === true, bots: list(s.bots, "bots", (b) => id(b, "bot")), fits: parseFits(s.fits), tokens: integer(s.tokens, "tokens"),
    used: { last: u.last === null ? null : integer(u.last, "last"), times: integer(u.times, "times"), by: list(u.by, "by", (y) => { const b = object(y, "use"); return { bot: id(b.bot, "bot"), times: integer(b.times, "times") } }) },
  }
}
export const parseSkills = (x: unknown): Skill[] => list(object(x, "answer").skills, "skills", parseSkill)
export function parseSkillWhole(x: unknown): SkillWhole {
  const s = object(x, "skill")
  return { ...parseSkill(x), text: text(s.text, "text"), compatibility: maybe(s.compatibility, "compatibility"), files: parseFiles(s.files), versions: list(s.versions, "versions", (y) => { const v = object(y, "version"); return { version: integer(v.version, "version"), at: integer(v.at, "at"), by: oneOf(v.by, "by", ["person", "bot"]) } }) }
}
export function parseSkillLook(x: unknown): SkillLook {
  const l = object(x, "look")
  return {
    name: text(l.name, "name"), description: text(l.description, "description"), text: text(l.text, "text"), compatibility: maybe(l.compatibility, "compatibility"), also: list(l.also, "also", (a) => text(a, "also")), files: parseFiles(l.files), fits: parseFits(l.fits), tokens: integer(l.tokens, "tokens"),
    secrets: list(l.secrets, "secrets", (y) => { const s = object(y, "secret"); return { path: text(s.path, "path"), line: integer(s.line, "line") } }), taken: list(l.taken, "taken", (b) => id(b, "bot")),
  }
}
