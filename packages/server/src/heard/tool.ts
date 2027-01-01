// The tool with which a bot sees more of a video than the pictures that came with it.
import type { Tool } from "../answers.ts"
import { Refused } from "../commands.ts"
import type { Kept } from "../kept/store.ts"
import { clock } from "../kept/told.ts"

/** Of a stretch it gets so many moments. */
const some = 6
/** 1:05, 1:02:07 or 65, in seconds. */
function momentOf(x: unknown): number {
  const all = /^\s*(?:(?:(\d{1,3}):)?(\d{1,3}):)?(\d{1,6}(?:\.\d{1,3})?)\s*$/.exec(typeof x === "number" ? String(x) : typeof x === "string" ? x : "")
  if (!all) throw new Refused("`from` and `to` are moments, such as 1:05.")
  return Number(all[1] ?? 0) * 3600 + Number(all[2] ?? 0) * 60 + Number(all[3])
}

/** `kept`: comes later, since that needs what needs the tools. */
export const videoTool = (kept: () => Pick<Kept, "films" | "glance">): Tool => ({
  name: "see_video", outside: true, sight: true, work: "too", reads: true,
  description: `Shows you more of a video in this chat: one moment, larger, or ${some} moments from \`from\` to \`to\`.`,
  input: { type: "object", required: ["name", "from"], properties: { name: { type: "string" }, from: { type: "string", description: "Such as 1:05" }, to: { type: "string" } } },
  there: (a, chat) => kept().films(a, chat),
  async run(a, chat, { name, from, to }, signal, _, sees) {
    if (!sees) throw new Refused("You can't see pictures.")
    if (typeof name !== "string" || !name.trim()) throw new Refused("`name` is the name of the video.")
    const start = momentOf(from), end = to === undefined || to === null || to === "" ? undefined : momentOf(to)
    if (end !== undefined && end <= start) throw new Refused("`to` comes after `from`.")
    const { at, picture } = await kept().glance(a, chat, name, end === undefined ? [start] : Array.from({ length: some }, (_, i) => start + ((end - start) * i) / (some - 1)), signal)
    const say = (s: number) => { const tenths = Math.round(s * 10); return end !== undefined && end - start < some ? `${clock(Math.floor(tenths / 10))}.${tenths % 10}` : clock(s) }
    return { text: `The picture shows ${at.length === 1 ? `the video at ${say(at[0]!)}` : `it at ${at.map(say).join(", ")}, row by row`}. You have it only for a while, so note what matters.`, picture }
  },
})
