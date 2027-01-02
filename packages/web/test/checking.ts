// The scheduled task of the recording as one that runs a command first.
import type { Page } from "@playwright/test"

export const command = "df --output=pcent /srv | tail -n 1 | awk '$1+0 > 90 { print \"The disk is \" $1 \" full\" }'"

/** One of them runs now, for 50 minutes so far. `under`: what else is known of it. `more`: what is different about the schedule. What is returned says what was asked about it, and a stop goes on for the rest of the test. */
export async function checks(page: Page, under: object = {}, more: object = {}): Promise<unknown[]> {
  const asked: unknown[] = [], run = { task: null, to: "inbox", inbox: false, delivered: 1, acted: null, how: "nothing", used: 0, old: false, tried: false, checking: null, asked: 1, began: 1, took: 1000 }
  let stopping = false
  const now = async (one: object) => {
    const at = await page.evaluate(() => Date.now())
    return { ...one, run: { ...run, how: null, delivered: null, took: null, asked: at - 51 * 60_000, began: at - 50 * 60_000, checking: { away: null, late: null, ...under, stopping } } }
  }
  const looks = async (s: { words: string; job: object; last: object; now: object }) => Object.assign(s, { words: "", now: await now(s.last), job: { ...s.job, tell: "news", check: { command, sites: ["example.org", "example.com"], minutes: null } }, ...more })
  let last: any
  await page.route("**/v1/schedules", async (r) => { const x = await (await r.fetch()).json(); x.checks = [x.schedules[0].bot]; last = await looks(x.schedules.find((s: { id: string }) => s.id === "schedule-1")); await r.fulfill({ json: x }) })
  await page.route("**/v1/schedules/schedule-1", async (r) => {
    const x = await (await r.fetch()).json(), [one] = x.comings
    last = x.schedule
    await looks(last)
    const at = (days: number, more: object) => ({ ...one, due: one.due - days * 86_400_000, run: { ...run, ...more } })
    await r.fulfill({ json: { ...x, used: 0, comings: [await now(one), at(1, { how: "same" }), at(2, { took: 720_000 }), { ...one, due: one.due - 3 * 86_400_000 }, at(4, { how: null }), { ...one, due: one.due - 5 * 86_400_000, state: "skipped", busy: true, more: 2, run: null }] } })
  })
  await page.route("**/v1/schedules/schedule-1/turn", async (r) => { asked.push(r.request().postDataJSON()); stopping = true; await looks(last); await r.fulfill({ json: { schedule: last } }) })
  await page.route("**/v1/chats/chat-3/messages*", async (r) => {
    const x = await (await r.fetch()).json(), first = x.messages[0]
    await r.fulfill({ json: { ...x, messages: [{ ...first, from: "fenir", text: "The disk is 93% full", card: { kind: "found", command, code: 2 } }] } })
  })
  return asked
}
