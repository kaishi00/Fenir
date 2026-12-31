// A task that works in a repository, for tests: what the recordings can't have, since that needs a computer that runs Git.
import type { Page } from "@playwright/test"
import type { Changes, Message, Repository } from "@fenir/protocol"
import { recording, type test } from "./app.ts"

export type Open = Parameters<Parameters<typeof test>[2]>[0]["open"]
export const kitchen: Repository = { id: "00000000-0000-4000-8000-000000000001", name: "kitchen", folder: "/home/ana/code/kitchen", address: null, base: "main", remote: "https://github.com/ana/kitchen", setup: "pnpm install", sites: ["registry.npmjs.org"], files: [], created: 0 }
export const now = "a".repeat(40)
export const changes: Changes = {
  now, more: 0, loose: true, url: null, end: null, can: ["bring", "push", "pull", "merge"], commits: [{ id: "b".repeat(40), words: "Offer more tea" }],
  files: [{ path: "src/pages/tea.ts", how: "changed", added: 2, removed: 1 }, { path: "docs/a-rather-long-name-for-a-page-about-all-of-the-kitchen-equipment.md", how: "added", added: 1, removed: 0 }, { path: "public/kettle.png", was: "public/pot.png", how: "renamed", added: null, removed: null }],
}
const patches: Record<string, string> = {
  "src/pages/tea.ts": "diff --git a/src/pages/tea.ts b/src/pages/tea.ts\nindex 1..2 100644\n--- a/src/pages/tea.ts\n+++ b/src/pages/tea.ts\n@@ -1,2 +1,3 @@\n export const kinds = [\n-  \"green\",\n+  \"green\", \"black\",\n+  \"rooibos\", // the one without caffeine that everybody asks for when it is late, so it stands at the end\n",
  "docs/a-rather-long-name-for-a-page-about-all-of-the-kitchen-equipment.md": "diff --git a/docs/x.md b/docs/x.md\nnew file mode 100644\n--- /dev/null\n+++ b/docs/x.md\n@@ -0,0 +1 @@\n+# Equipment\n",
}
/** The task in chat-3, which is done. `hands`: what the server answers to "Looks good". `asked`: what was sent there. */
export async function coding(page: Page, open: Open, o: { changes?: Partial<Changes>; repositories?: Repository[]; hands?: (how: string) => { status?: number; json: unknown } | undefined; path?: string } = {}) {
  const said = JSON.parse(JSON.stringify(recording("tasks")), (_, x) => (x?.task && x.id === "chat-3" ? { ...x, task: { ...x.task, code: { repository: kitchen.id, name: "kitchen", branch: "fenir/more-tea" } } } : x)) as ReturnType<typeof recording>
  const asked: { how: string; now: string }[] = [], has = { ...changes, ...o.changes }
  await page.route("**/v1/repositories", (r) => (r.request().method() === "GET" ? r.fulfill({ json: { repositories: o.repositories ?? [kitchen] } }) : r.fallback()))
  await page.route("**/v1/tasks/*/changes", (r) => {
    if (r.request().method() === "GET") return r.fulfill({ json: { changes: has } })
    const sent = r.request().postDataJSON()
    asked.push(sent)
    const x = o.hands?.(sent.how)
    return x ? r.fulfill(x) : r.abort()
  })
  await page.route("**/v1/tasks/*/patch?*", (r) => r.fulfill({ json: { patch: patches[new URL(r.request().url()).searchParams.get("path") ?? ""] ?? Object.values(patches).join(""), cut: false } }))
  const s = await open(said, { signedIn: true, after: "POST /v1/tasks #6", path: o.path ?? "/chat/chat-3" })
  let n = 1000
  return Object.assign(s, {
    handed: asked, has, panel: page.getByRole("complementary", { name: "What it changed" }),
    did: async (did: NonNullable<Extract<Message, { from: "model" }>["did"]>, writes = false) => { const m = [...await page.evaluate(async () => (await (await fetch("/v1/chats/chat-3/messages")).json()).messages) as Message[]].findLast((x) => x.from === "model") as Extract<Message, { from: "model" }>; s.tell({ kind: "message", message: { ...m, n: m.n + ++n, state: writes ? "writing" : "done", did } }) },
  })
}
