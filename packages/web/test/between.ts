// What bots may do in each other's work, for tests: what no recording has.
import type { Page } from "@playwright/test"
import type { Exception, ForOther } from "@fenir/protocol"
import { recording } from "./app.ts"
import type { Open } from "./browsing.ts"

export const [rex, kiki, old] = ["bot-1", "bot-2", "made-1"]
/** Three that were allowed already, and a server that remembers what is allowed and taken back. `lost`: the next answer gets lost after it did that. */
export async function between(page: Page, open: Open, o: { handing?: Exception[]; always?: ForOther[] } = {}) {
  const has = { handing: o.handing ?? [{ id: old, giver: kiki!, doer: rex!, of: "web" as const, at: 1 }], always: o.always ?? [{ of: "browser", value: kiki!, title: "Use its browser", giver: kiki!, doer: rex! }, { of: "command", value: "git status --short", title: "Run git status", giver: rex!, doer: kiki! }] }, sent: unknown[] = [], next = { lost: false }
  const answer = (r: Parameters<Parameters<Page["route"]>[1]>[0], json: object = {}) => { if (!next.lost) return r.fulfill({ json }); next.lost = false; return r.abort() }
  await page.route("**/v1/handing", (r) => {
    if (r.request().method() === "GET") return r.fulfill({ json: has })
    const b = r.request().postDataJSON(), x = has.handing.find((y) => y.giver === b.giver && y.doer === b.doer && y.of === b.of) ?? { id: `made-${has.handing.length + 2}`, ...b, at: 2 }
    sent.push(b)
    if (!has.handing.includes(x)) has.handing.push(x)
    return answer(r, { handing: x })
  })
  await page.route("**/v1/handing/*", (r) => { sent.push(new URL(r.request().url()).pathname); has.handing = has.handing.filter((x) => !r.request().url().endsWith(x.id)); return answer(r) })
  await page.route("**/v1/bots/*/allowed", (r) => { if (r.request().method() !== "DELETE") return r.fallback(); const b = r.request().postDataJSON(); sent.push(b); has.always = has.always.filter((x) => x.value !== b.value || x.of !== b.of); return answer(r) })
  const server = await open(recording("own-bots"), { signedIn: true, after: "PATCH /v1/bots/bot-2 #2", path: "/settings/between" })
  return { server, has, sent, next }
}
