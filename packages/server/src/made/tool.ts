// The tool with which a bot makes a file that the person can open and download.
import type { Tool } from "../answers.ts"
import { Refused } from "../commands.ts"
import type { Kept } from "../kept/store.ts"

/** `kept`: comes later, since that needs what needs the tools. */
export const makeTool = (kept: () => Pick<Kept, "make">): Tool => ({
  name: "make_file", work: "too",
  description: "Makes a file that the person can open and download. Write Markdown for .docx and .pdf, CSV with formulas for .xlsx (`## Name` begins a sheet), and else its own text.",
  input: {
    type: "object", required: ["name", "content"],
    properties: { name: { type: "string", description: "With its ending" }, content: { type: "string" }, replaces: { type: "string", description: "Code of one you made, to change it" } },
  },
  async run(a, chat, { name, content, replaces }, signal) {
    if (typeof name !== "string" || !name.trim() || typeof content !== "string" || !content.trim() || (replaces !== undefined && typeof replaces !== "string")) throw new Refused("`name` and `content` are texts, and neither is empty. `replaces` is the code of a file that you made.")
    return { text: await kept().make(a, chat, { name, content, ...(replaces?.trim() ? { replaces: replaces.trim() } : {}) }, signal) }
  },
})
