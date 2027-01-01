/** The branch of a task. It names what it is about, and no other task's. */
export function branchFor(title: string, chat: string): string {
  const about = title.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "")
  return `fenir/${[about, chat.slice(0, 6).toLowerCase()].filter(Boolean).join("-")}`
}
