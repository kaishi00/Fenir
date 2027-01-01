// A bot with a browser of its own, for tests: what the recordings can't have, since pictures are never saved.
import type { Page } from "@playwright/test"
import type { BrowserPicture, Message } from "@fenir/protocol"
import { button, expect, type test } from "./app.ts"

export type Open = Parameters<Parameters<typeof test>[2]>[0]["open"]
type Question = Extract<NonNullable<Extract<Message, { from: "model" }>["did"]>[number], { kind: "approval" }>
export const question: Question = { kind: "approval", id: "approval-1", of: "command", value: "ls", title: "Kiki wants to run ls.", may: ["chat", "always"], answer: "open" }

/** Kiki's Bot Chat, with the browser turned on. `asks`: it waits for a yes in there, or got this answer. */
export async function switched(page: Page, open: Open, allowed: string[] = []) {
  await page.route("**/v1/bots/*/allowed", (r) => (r.request().method() === "GET" ? r.fulfill({ json: { browser: true, commands: ["off", "contained", "ask", "trusted"], allowed: allowed.map((value) => ({ of: "command", value, title: value })) } }) : r.fulfill({ json: {} })))
  const s = await open("own-bots", { signedIn: true, after: "PATCH /v1/bots/bot-2 #2", path: "/chat/chat-2" }), has = async <T,>(path: string): Promise<T> => page.evaluate(async (path) => (await fetch(path)).json(), path)
  const kiki = (await has<{ bots: { id: string; name: string }[] }>("/v1/bots")).bots.find((b) => b.name === "Kiki")! as never as Parameters<typeof s.tell>[0] extends { bot: infer B } ? B : any
  const last = (await has<{ messages: Message[] }>("/v1/chats/chat-2/messages")).messages.at(-1)! as Extract<Message, { from: "model" }>
  s.tell({ kind: "bot", bot: { ...kiki, n: kiki.n + 1000, browser: true, commands: "contained" } })
  await expect(button(page, "Kiki’s browser")).toBeVisible()
  let n = last.n + 1000
  const did = (did: NonNullable<typeof last.did>, writes: boolean) => s.tell({ kind: "message", message: { ...last, n: ++n, state: writes ? "writing" : "done", did } })
  return Object.assign(s, { kiki, did, asks: (answer: Question["answer"] = "open") => did([{ ...question, answer }, { kind: "browsed" }], answer === "open") })
}
/** The same, with its page beside the chat. */
export async function watched(page: Page, open: Open) {
  const s = await switched(page, open)
  // A page of 640 by 400: white, with one gray field.
  const jpeg = await page.evaluate(() => { const c = document.createElement("canvas"), x = c.getContext("2d")!; c.width = 640; c.height = 400; x.fillStyle = "#fff"; x.fillRect(0, 0, 640, 400); x.fillStyle = "#999"; x.fillRect(40, 40, 200, 30); return c.toDataURL("image/jpeg").split(",")[1]! })
  const picture: BrowserPicture = { n: 1, jpeg, width: 1280, height: 800, address: "https://shop.test/", title: "Shop", tab: 1, tabs: 1, turn: "bot" }
  s.show({ picture })
  await button(page, "Kiki’s browser").click()
  await expect(page.getByRole("img", { name: "Kiki’s page: Shop" })).toBeVisible()
  return Object.assign(s, { picture, panel: page.getByRole("complementary", { name: "Kiki’s browser" }) })
}
