// A server whose owner set it up just now, for what their first chat offers. No recording is one.
import type { Page } from "@playwright/test"
import type { Welcome } from "@fenir/protocol"

/** Gives what the app asked to change. */
export async function welcome(page: Page, left: Welcome["left"] = ["web", "phone", "away", "invite", "tends"]): Promise<unknown[]> {
  const asked: unknown[] = []
  let now: Welcome = { chat: "chat-1", left }
  await page.route("**/v1/welcome", async (r) => {
    if (r.request().method() === "PUT") { asked.push(r.request().postDataJSON()); now = { chat: null, left: [] } }
    await r.fulfill({ json: now })
  })
  await page.route("**/v1/away", (r) => r.fulfill({ json: { way: null, key: null, relay: null, address: null, at: [], up: false, trouble: null, ready: false, home: ["http://192.168.1.20:8420"], onlyHttps: false } }))
  return asked
}
