// The scheduled task of the recording as one that runs a command first.
import type { Page } from "@playwright/test"

export const command = "df --output=pcent /srv | tail -n 1 | awk '$1+0 > 90 { print \"The disk is \" $1 \" full\" }'"

export async function checks(page: Page) {
  const run = { task: null, to: "inbox", inbox: false, delivered: 1, acted: null, how: "nothing", used: 0, old: false, tried: false, checking: false }
  const looks = (s: { id: string; words: string; job: object }) => Object.assign(s, { words: "", job: { ...s.job, tell: "news", check: { command, sites: ["example.org", "example.com"], minutes: 10 } } })
  await page.route("**/v1/schedules", async (r) => { const x = await (await r.fetch()).json(); x.checks = [x.schedules[0].bot]; looks(x.schedules.find((s: { id: string }) => s.id === "schedule-1")); await r.fulfill({ json: x }) })
  await page.route("**/v1/schedules/schedule-1", async (r) => {
    const x = await (await r.fetch()).json(), [one] = x.comings
    looks(x.schedule)
    const at = (days: number, more: object) => ({ ...one, due: one.due - days * 86_400_000, run: { ...run, ...more } })
    await r.fulfill({ json: { ...x, used: 0, comings: [at(0, { how: null, checking: true }), at(1, { how: "same" }), at(2, {}), { ...one, due: one.due - 3 * 86_400_000 }, at(4, { how: null })] } })
  })
  await page.route("**/v1/chats/chat-3/messages*", async (r) => {
    const x = await (await r.fetch()).json(), first = x.messages[0]
    await r.fulfill({ json: { ...x, messages: [{ ...first, from: "fenir", text: "The disk is 93% full", card: { kind: "found", command, code: 2 } }] } })
  })
}
