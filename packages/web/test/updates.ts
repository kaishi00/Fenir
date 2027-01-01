// A server that is a release, for the page about updates. No recording is one.
import type { Page } from "@playwright/test"
import type { NewerState } from "@fenir/protocol"

const hours = { alone: false, from: "03:00", to: "05:00", zone: "UTC", soon: 15, copies: 7, aside: 30 }
/** A computer that Fenir can keep awake. Gives what the app asked for. */
export async function awake(page: Page, on = true): Promise<unknown[]> {
  const asked: unknown[] = []
  await page.route("**/v1/awake", async (r) => {
    if (r.request().method() === "PUT") { asked.push(r.request().postDataJSON()); on = (r.request().postDataJSON() as { on: boolean }).on }
    await r.fulfill({ json: { on } })
  })
  return asked
}
/** Gives what the app asked to change, and answers as the server would. */
export async function newer(page: Page, owner: Partial<NonNullable<NewerState["owner"]>> | null = {}): Promise<Record<string, unknown>[]> {
  const asked: Record<string, unknown>[] = [], idle = { tasks: 0, answers: 0, commands: 0, browsers: 0 }
  const now: NewerState = { version: "1.3.0", owner: owner && { newest: "1.4.0", hours, asked: false, waits: null, work: idle, noQuiet: false, busy: false, problem: null, failed: null, ...owner } }
  await page.route("**/v1/newer", async (r) => {
    if (r.request().method() === "PUT") {
      const b = r.request().postDataJSON() as { hours?: typeof hours; update?: string }, o = now.owner!
      asked.push(b)
      if (b.hours) o.hours = b.hours
      if (b.update) Object.assign(o, b.update === "not" ? { asked: false, waits: null, problem: null } : { asked: true, failed: null, ...(b.update === "now" ? { busy: true, waits: null } : { waits: o.work.tasks ? "work" : null }) })
    }
    await r.fulfill({ json: now })
  })
  return asked
}
