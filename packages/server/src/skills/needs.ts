// What a skill needs, as far as its files say it. No model is asked, and nothing
// is claimed that wasn't found. A need is never a permission.
import type { SkillFits } from "@fenir/protocol"
import type { Header } from "./header.ts"

/** Running programs comes with stage 4. A skill that wants it can still be read and followed. */
export const programs = "programs"
/** What other apps call their tools, and which of Fenir's does that. Null: it needs none here, since a skill's own files can be read. */
const called: Record<string, string | null> = {
  Bash: programs, PowerShell: programs, BashOutput: programs, KillShell: programs, NotebookEdit: programs, WebSearch: "search_web", WebFetch: "search_web", Write: "make_file", Edit: "make_file", MultiEdit: "make_file",
  Read: null, Glob: null, Grep: null, LS: null, TodoWrite: null, Skill: null, AskUserQuestion: null,
}
/** Tools that Fenir has or will have. */
const ours = new Set([programs, "search_web", "make_file"])
const program = /(?:^|\/)scripts\/|\.(?:py|sh|bash|zsh|js|mjs|cjs|ts|rb|pl|ps1|bat|cmd|exe|php|lua|go|rs|jar)$/i

/** By Fenir's names, or by their own if Fenir has none. `must`: without these it can't be used at all. `said`: whether it says anything of what it needs. */
export type Needs = { must: string[]; may: string[]; said: boolean }
/** Without what is in brackets, which can hold others. */
function outside(text: string): string {
  let out = "", deep = 0
  for (const c of text) {
    if (c === "(") { deep++; out += " " } else if (c === ")") deep = Math.max(0, deep - 1)
    else if (!deep) out += c
  }
  return out
}
/** `text`: the instructions. */
export function needsOf(header: Pick<Header, "allowed-tools" | "compatibility">, text: string, paths: string[]): Needs {
  const must = new Set<string>(), may = new Set<string>(), tools = header["allowed-tools"]
  if (paths.some((p) => program.test(p))) may.add(programs)
  // "Bash(git add *) Read", with commas or without.
  for (const [name] of outside(tools ?? "").matchAll(/[A-Za-z][\w:.-]*/g)) {
    const own = called[name] === undefined ? name : called[name]
    if (own !== null) (ours.has(own) ? may : must).add(own)
  }
  // One that is only named in the text may be one of several ways to do it.
  for (const [name] of text.matchAll(/\bmcp__\w[\w-]*/g)) if (!must.has(name)) may.add(name)
  // "Write" is also a word, so it only counts where it is set apart or called a tool.
  for (const [, code, tool] of text.matchAll(/`([A-Z]\w+)(?:\([^`\n]{0,200}\))?`|\b([A-Z]\w+) tool\b/g)) { const own = called[code ?? tool!]; if (own) may.add(own) }
  return { must: [...must].sort(), may: [...may].sort(), said: tools !== undefined || header.compatibility !== undefined || may.size > 0 }
}

/** `has`: the tools that Fenir has now. */
export function fitsNow({ must, may, said }: Needs, has: ReadonlySet<string>): SkillFits {
  const missing = [...must, ...may].filter((n) => !has.has(n))
  return { how: must.some((n) => !has.has(n)) ? "not-yet" : missing.length ? "partly" : said ? "ready" : "unclear", missing }
}
