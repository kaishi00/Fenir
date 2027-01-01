// A person's skills: the page, importing and exporting, and which bots have them.
import { bad, id, integer, list, object, oneOf, parseSkillLimits, text, type Fields } from "@fenir/protocol"
import { route, type Context } from "../http.ts"
import { mostOf, setSkillLimits, skillLimitsOf } from "../skills/limits.ts"
import { filesOf, unpacked } from "../skills/store.ts"
import type { File, Most } from "../zip.ts"

/** All of it is the asking person's own. */
const account = (c: Context) => { const person = c.person(); return c.server.access(person, c.server.personalSpace(person)) }
const yes = (x: unknown, what: string): boolean => (typeof x === "boolean" ? x : bad(what))
const bytes = (x: unknown, what: string): Buffer => { const t = text(x, what).replace(/\s+/g, ""); return t.length % 4 === 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(t) ? Buffer.from(t, "base64") : bad(what) }
/** What a skill with all its files takes as JSON. Only who is signed in can have the server hold that much. */
const largest = (c: Omit<Context, "body">): number => { c.person(); return Math.ceil(mostOf(c.server).bytes / 3) * 4 + (1 << 20) }

/** `zip`, `files` with their bytes, `text` for the SKILL.md alone, or `name`, `description` and `instructions` for one that is written in Fenir. */
function filesIn(b: Fields, most: Most): { files: File[]; imported: boolean; only: boolean } {
  if (b.zip !== undefined) return { files: unpacked(bytes(b.zip, "zip"), most), imported: true, only: false }
  if (b.files !== undefined) return { files: list(b.files, "files", (x) => { const f = object(x, "file"); return { path: text(f.path, "path"), data: bytes(f.data, "data") } }), imported: true, only: false }
  if (b.text !== undefined) return { files: [{ path: "SKILL.md", data: Buffer.from(text(b.text, "text")) }], imported: false, only: true }
  return { files: filesOf(text(b.name, "name"), text(b.description, "description"), text(b.instructions, "instructions")), imported: false, only: true }
}
const anyway = (b: Fields) => b.anyway !== undefined && yes(b.anyway, "anyway")
const bots = (x: unknown) => list(x, "bots", (y) => id(y, "bot"))

route("skills", "GET", "/v1/skills", (c) => ({ skills: c.skills.list(account(c)) }))
/** How large an import can be, and how many versions are kept. */
route("skill-limits", "GET", "/v1/skill-limits", (c) => { c.person(); return skillLimitsOf(c.server) })
route("skill-limits-set", "PUT", "/v1/skill-limits", (c) => {
  setSkillLimits(c.server, c.person(), parseSkillLimits(c.body))
  c.updates.tell("skills")
  return skillLimitsOf(c.server)
})
route("skill", "GET", "/v1/skills/:skill", (c) => ({ skill: c.skills.get(account(c), c.params.skill!) }))
/** One of its files. `text`: null if it isn't one. */
route("skill-file", "GET", "/v1/skills/:skill/file", (c) => {
  const version = c.query.get("version")
  return { text: c.skills.file(account(c), c.params.skill!, c.query.get("path") ?? bad("path"), version === null ? undefined : integer(Number(version), "version", 1)) }
})
/** What an import holds. Nothing is saved. */
route("skill-look", "POST", "/v1/skills/look", (c) => { const a = account(c); return { look: c.skills.look(a, filesIn(object(c.body, "body"), mostOf(c.server)).files) } }, largest)
/** The app makes its ID, so that asking again saves nothing twice. */
route("skill-add", "POST", "/v1/skills", (c) => {
  const a = account(c), b = object(c.body, "body"), had = c.skills.added(a, id(b.id))
  if (had) return { skill: had }
  const { files, imported } = filesIn(b, mostOf(c.server))
  return { skill: c.skills.add(a, id(b.id), files, { by: "person", origin: imported ? "imported" : "written", bots: bots(b.bots), anyway: anyway(b) }) }
}, largest)
/** `was`: the version that the person had before them. */
route("skill-change", "PUT", "/v1/skills/:skill", (c) => {
  const a = account(c), b = object(c.body, "body"), wrote = b.instructions !== undefined
  const { files, only } = wrote ? { files: c.skills.rewrite(a, c.params.skill!, { name: text(b.name, "name"), description: text(b.description, "description"), instructions: text(b.instructions, "instructions") }), only: true } : filesIn(b, mostOf(c.server))
  return { skill: c.skills.update(a, c.params.skill!, files, { by: "person", was: integer(b.was, "was", 1), only, anyway: anyway(b) }) }
}, largest)
route("skill-set", "PATCH", "/v1/skills/:skill", (c) => {
  const a = account(c), b = object(c.body, "body")
  return { skill: c.skills.set(a, c.params.skill!, { ...(b.bots === undefined ? {} : { bots: bots(b.bots) }), ...(b.off === undefined ? {} : { off: yes(b.off, "off") }), ...(b.pinned === undefined ? {} : { pinned: yes(b.pinned, "pinned") }) }) }
})
/** `was`: as above. */
route("skill-back", "POST", "/v1/skills/:skill/back", (c) => { const b = object(c.body, "body"); return { skill: c.skills.back(account(c), c.params.skill!, integer(b.version, "version", 1), integer(b.was, "was", 1)) } })
route("skill-remove", "DELETE", "/v1/skills/:skill", (c) => { c.skills.remove(account(c), c.params.skill!) })
/** Takes back what a bot saved as this version. `skill`: null if it is gone with that. */
route("skill-undo", "POST", "/v1/skills/:skill/undo", (c) => ({ skill: c.saves.undo(account(c), c.params.skill!, integer(object(c.body, "body").version, "version", 1)) }))
/** The person's answer to what a bot may not save by itself. */
route("skill-card", "POST", "/v1/skill-cards/:card", (c) => ({ card: c.saves.answer(account(c), c.params.card!, oneOf(object(c.body, "body").answer, "answer", ["done", "declined"])) }))
/** `zip`: in base64. */
route("skill-export", "GET", "/v1/skills/:skill/export", (c) => { const { name, zip } = c.skills.export(account(c), c.params.skill!); return { name, zip: zip.toString("base64") } })
