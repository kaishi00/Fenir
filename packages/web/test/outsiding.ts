// What bots can wait for outside of Fenir, for tests, with a server that does what it is asked.
import type { Page } from "@playwright/test"
import type { EventSource, Outside } from "@fenir/protocol"
import { coding, type Open } from "./coding.ts"

const at = (n: number) => `00000000-0000-4000-8000-00000000000${n}`, minute = 60_000
export const source = (more: Partial<EventSource> = {}): EventSource => ({ id: at(1), name: "GitHub", kind: "github", address: "a".repeat(43), secret: "s".repeat(43), signed: true, asks: false, last: null, created: 1, ...more })
const now = Date.now()
export const full: Outside = {
  sources: [source({ last: now - 4 * minute }), source({ id: at(2), name: "Shop", kind: "other", signed: false, last: null })],
  waits: [{ id: at(3), chat: at(4), what: "The checks of PR 268", since: now - 9 * minute, until: now + 1400 * minute }],
  events: [{ source: at(1), kind: "checks", about: `kai/shop@${"1f".repeat(20)}`, at: now - 4 * minute, woke: 1 }, { source: at(1), kind: "review", about: "kai/shop#268", at: now - 30 * minute, woke: 0 }, { source: at(1), kind: null, about: null, at: now - 90 * minute, woke: 0 }],
}
/** The page, with these. `sent`: what was asked of the server, `all`: what it has. */
export async function outside(page: Page, open: Open, first: Outside) {
  const all = structuredClone(first), sent: { how: string; path: string; body: any }[] = []
  const server = await coding(page, open, { path: "/settings/account" })
  await page.route("**/v1/events**", (r) => r.fulfill({ json: all }))
  await page.route("**/v1/events/**", (r) => {
    const q = r.request(), path = new URL(q.url()).pathname, id = path.split("/").at(-1)!, body = q.postData() ? q.postDataJSON() : undefined
    sent.push({ how: q.method(), path: path.replace(id, "ID"), body })
    if (q.method() === "POST") { const s = source({ ...body, signed: body.signed }); all.sources.push(s); return r.fulfill({ json: { source: s } }) }
    if (q.method() === "PATCH") { const s = all.sources.find((x) => x.id === id)!; s.asks = body.asks; return r.fulfill({ json: { source: s } }) }
    all.sources = all.sources.filter((x) => x.id !== id)
    all.waits = all.waits.filter((x) => x.id !== id)
    return r.fulfill({ json: {} })
  })
  await page.goto(new URL("/settings/outside", page.url()).href)
  return { sent, all, server }
}
