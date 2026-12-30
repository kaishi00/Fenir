// Skills: how to do one kind of work, for the bots that have it. A skill is a
// folder with a SKILL.md, as in https://agentskills.io.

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
