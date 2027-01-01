// How large an imported skill may be and how many versions of each are kept, as the owner says. It counts from the next import or change on.
import { largestSkill, parseSkillLimits, usualSkillLimits, type SkillLimits } from "@fenir/protocol"
import { Refused } from "../commands.ts"
import type { Server } from "../storage.ts"
import type { Most } from "../zip.ts"

export const skillLimitsOf = (server: Pick<Server, "setting">): SkillLimits => parseSkillLimits({ ...usualSkillLimits, ...JSON.parse(server.setting("skill-limits", () => "{}")) as Partial<SkillLimits> })

export function setSkillLimits(server: Server, person: string, to: SkillLimits): void {
  if (server.db.prepare("SELECT role FROM people WHERE id = ?").get(person)?.role !== "owner") throw new Refused("Only the owner can change how large a skill may be.")
  server.changeSetting("skill-limits", JSON.stringify(to))
}
export function mostOf(server: Pick<Server, "setting">): Most {
  const { files, mb } = skillLimitsOf(server)
  return { files: files ?? Infinity, bytes: (mb ?? largestSkill) * 2 ** 20 }
}
