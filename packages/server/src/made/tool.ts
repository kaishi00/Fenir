// The tool with which a bot makes a file that the person can open and download.
import type { Tool } from "../answers.ts"
import { Refused } from "../commands.ts"
import type { Kept } from "../kept/store.ts"

/** `kept`: comes later, since that needs what needs the tools. */
export const makeTool = (kept: () => Pick<Kept, "make">): Tool => ({
  name: "make_file", work: "too",
  description: "Makes a file for the person, who can open and download it. Write Markdown for .docx and .pdf, CSV for .xlsx (formulas work, `## Name` begins a sheet), and any other as its text.",
  input: {
    type: "object", required: ["name", "content"],
    properties: { name: { type: "string", description: "With its ending" }, content: { type: "string" }, replaces: { type: "string", description: "Code of a file you made, for a new version of it" } },
  },
  async run(a, chat, { name, content, replaces }, signal) {
    if (typeof name !== "string" || !name.trim() || typeof content !== "string" || !content.trim() || (replaces !== undefined && typeof replaces !== "string")) throw new Refused("`name` and `content` are texts, and neither is empty. `replaces` is the code of a file that you made.")
    return { text: await kept().make(a, chat, { name, content, ...(replaces?.trim() ? { replaces: replaces.trim() } : {}) }, signal) }
  },
})
