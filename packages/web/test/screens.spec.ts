// What holds on every screen: it fits, it works without a mouse, and a screen reader can use it.
import path from "node:path"
import { welcome } from "./welcome.ts"
import { checks } from "./checking.ts"
import AxeBuilder from "@axe-core/playwright"
import type { Page } from "@playwright/test"
import { between } from "./between.ts"
import { coding, kitchen } from "./coding.ts"
import { looks, macbook, machines, nas, own } from "./machining.ts"
import * as drawn from "./drawn.ts"
import { full, outside } from "./outsiding.ts"
import { browser } from "./notify-browser.ts"
import { painted } from "../../../e2e/paint.ts"
import * as recordings from "./recordings.ts"
import { blind, box, button, chooseReport, expect, invite, password, secret, settings, signIn, taken, test, tab, signOut, toTask, limits } from "./app.ts"
import { line as groupLine, party } from "./party.ts"
import { awake, newer } from "./updates.ts"
import { switched, watched, type Open } from "./browsing.ts"

const skills = { signedIn: true, after: "POST /v1/chats/chat-3/messages #4" }
const inside = { after: "PUT /v1/me/password", signedIn: true }
const ran = { signedIn: true, after: "POST /v1/chats/chat-2/messages" }
const screens: Record<string, (page: Page, open: Open) => Promise<unknown>> = {
  "a new server": (_, open) => open("set-up"),
  "who you are": async (page, open) => { await open("set-up"); await page.getByLabel("Set-up code").fill("code-1"); await button(page, "Continue").click() },
  "the first model": async (page, open) => { await open("set-up"); await page.getByLabel("Set-up code").fill("code-1"); await button(page, "Continue").click(); await page.getByLabel("Name").fill("Ana"); await secret(page, "Choose a password").fill(password); await button(page, "Continue").click(); await page.getByRole("button", { name: /^An API key, or a model/ }).click(); await page.getByRole("button", { name: /^OpenRouter/ }).click() },
  "what the first chat offers": async (page, open) => { await welcome(page); await open("first-chat", { ...ran, path: "/chat/chat-1" }); await page.getByRole("button", { name: /^Use Fenir on your phone/ }).click(); await page.getByRole("img", { name: "The code for your phone" }).waitFor() },
  "signing in": async (page, open) => { await open("sign-in"); await button(page, "Forgot your password?").click() },
  "a code": async (page, open) => { await open("sign-in"); await button(page, "Forgot your password?").click(); await button(page, "I have a code").click() },
  "who is here": async (page, open) => { await open("sign-in", inside); await settings(page).click(); await signOut(page) },
  "an invitation": (_, open) => open("invite-and-join", { after: "DELETE /v1/sign-in", path: "/join#code-1" }),
  "a dead link": (_, open) => open("invite-and-join", { after: "DELETE /v1/sign-in", path: "/join#code-3" }),
  "Home": (_, open) => open("sign-in", inside),
  "Home with chats": (_, open) => open("bots", { signedIn: true, after: "DELETE /v1/chats/chat-2" }),
  "a session": (_, open) => open("bots", { signedIn: true, after: "DELETE /v1/chats/chat-2", path: "/chat/chat-4" }),
  "answers that failed": (_, open) => open("failed-answer", { signedIn: true, after: "POST /v1/chats/chat-2/messages #5", path: "/chat/chat-2" }),
  "everything a bot can draw": async (page, open) => {
    drawn.says(await open("first-chat", { signedIn: true, after: "PATCH /v1/chats/chat-2", path: "/chat/chat-2" }), drawn.all)
    await page.locator(".diagram img").first().waitFor(); await page.getByRole("button", { name: "Show the numbers" }).first().click(); await page.getByRole("slider", { name: /^Harvest/ }).press("ArrowRight")
  },
  "a long Bot Chat": (_, open) => open("chat-full", { signedIn: true, after: "POST /v1/chats/chat-1/messages #4", path: "/chat/chat-1" }),
  "a model that waits for a summary": async (page, open) => { await open("chat-summary", { signedIn: true, after: "PATCH /v1/chats/chat-2", byHand: true, path: "/chat/chat-2" }); await page.getByRole("button", { name: /waiting to take over, model$/ }).click() },
  "a bot's profile": async (page, open) => { await open("bots", { signedIn: true, after: "DELETE /v1/chats/chat-2", path: "/chat/chat-4" }); await button(page, "Profile").click() },
  "a bot's own browser, and what it may do without asking": async (page, open) => { await switched(page, open, ["ls"]); await button(page, "Profile").click(); await button(page, "Ask again before ls").waitFor() },
  "a bot's browser": async (page, open) => { await watched(page, open) },
  "a bot's browser that one took over, with a question of the page": async (page, open) => { const s = await watched(page, open); s.show({ picture: { ...s.picture, n: 2, turn: "person", tabs: 3, asks: "Leave this page?" } }); await page.getByRole("group", { name: "The page asks" }).waitFor() },
  "what a bot asks first": async (page, open) => { const s = await switched(page, open); s.asks(); await page.getByRole("group", { name: /asks first$/ }).waitFor() },
  "a new bot": (_, open) => open("own-bots", { signedIn: true, path: "/bot/new" }),
  "a bot's personality and face": async (page, open) => { await open("own-bots", { signedIn: true, after: "PATCH /v1/bots/bot-2 #2", path: "/chat/chat-2" }); await button(page, "Profile").click(); await page.getByRole("button", { name: /^What it’s for/ }).click(); await button(page, "Older versions").click(); await page.getByRole("button", { name: /^Change .* face$/ }).click(); await page.getByRole("textbox", { name: "What it’s for" }).fill("Something else") },
  "a bot's own picture": async (page, open) => { await open("own-bots", { signedIn: true, after: "PATCH /v1/bots/bot-2 #2", path: "/chat/chat-2" }); await button(page, "Profile").click(); await page.getByRole("button", { name: /^Change Kiki’s face/ }).click(); await page.locator(".own-face input").setInputFiles(path.join(import.meta.dirname, "pictures", "video.webm")); await page.getByRole("slider", { name: "Begins at" }).waitFor() },
  "deleting a bot": async (page, open) => { await open("own-bots", { signedIn: true, after: "PATCH /v1/bots/bot-2 #2", path: "/chat/chat-2" }); await button(page, "Profile").click(); await button(page, "Delete Kiki").click() },
  "a bot's suggestion": async (page, open) => { await open("profile", { signedIn: true, after: "POST /v1/chats/chat-2/messages #2", path: "/chat/chat-2" }); await page.getByRole("group", { name: /suggestion$/ }).getByRole("button", { name: "Edit" }).click() },
  "About you": async (page, open) => { await open("profile", { signedIn: true, after: "PUT /v1/profile", path: "/settings/about" }); await button(page, "Older versions").click(); await page.getByRole("textbox", { name: "About you" }).fill("Something else") },
  "what was remembered in a chat": async (page, open) => { await open("memory", { signedIn: true, after: "POST /v1/bots/bot-1/memory", path: "/chat/chat-2" }); await page.getByRole("button", { name: "More for this answer" }).last().click(); await page.getByRole("menuitem", { name: "Remember this" }).click(); },
  "what a bot remembers": async (page, open) => { await open("memory", { signedIn: true, after: "PATCH /v1/bots/bot-1/memory/memory-4", path: "/bot/bot-1/memory" }); await page.getByRole("button", { name: /^More for “The bins/ }).click(); await page.getByRole("menuitem", { name: "See what it was before" }).click(); await button(page, "Add").click(); await page.getByRole("button", { name: /^More for “Lives/ }).click() },
  "forgetting what was said in more places": async (page, open) => { await open("forget", { signedIn: true, after: "PUT /v1/profile", path: "/bot/bot-1/memory" }); for (const [one, there] of [["I’m allergic", page.getByRole("checkbox").first()], ["Plays chess", button(page, "Undo: Plays chess on Sundays")]] as const) { await page.getByRole("button", { name: new RegExp(`^More for “${one}`) }).click(); await page.getByRole("menuitem", { name: "Forget it" }).click(); await there.waitFor() } },
  "deleting a session with what was remembered from it": async (page, open) => { await open("forget", { signedIn: true, after: "POST /v1/chats/chat-3/messages", path: "/chat/chat-3" }); await button(page, "Profile").click(); await button(page, "Delete this session").click(); await page.getByRole("checkbox").waitFor() },
  "what a bot forgot in a chat": async (page, open) => { await open("forget", { signedIn: true, after: "POST /v1/chats/chat-2/messages #5", path: "/chat/chat-2" }); await button(page, "Undo: forgetting this").waitFor() },
  "files in the message box": async (page, open) => { await open("files", { signedIn: true, after: "POST /v1/chats/chat-2/messages #1", path: "/chat/chat-2" }); await page.route("**/bytes?at=0", async (r) => (r.request().postData()?.startsWith("MZ") ? r.fallback() : new Promise(() => {}))); await page.locator("input[type=file]").setInputFiles([{ name: "setup.exe", mimeType: "", buffer: Buffer.from("MZ\0\0\0 a program") }]); await page.getByText(/^Fenir can't read/).waitFor(); await page.route("**/v1/files", (r) => r.abort()); await page.locator("input[type=file]").setInputFiles([{ name: "A long name of a file with everything about the garden in it.txt", mimeType: "", buffer: Buffer.from("Beans") }]); await page.getByText("Sending, 0%").waitFor() },
  "files in messages": async (page, open) => { const server = await open("files", { signedIn: true, after: "DELETE /v1/files/file-3", path: "/chat/chat-2" }); await page.getByText("Deleted").waitFor(); server.tell({ kind: "message", message: { id: "late", chat: "chat-2", n: 100, created: 1767704620000, text: "And these?", from: "person", files: [{ id: "f-1", name: "plan.txt", type: null, size: 9_300_000, state: "arriving" }, { id: "f-2", name: "letter.txt", type: null, size: 900, state: "failed", problem: "Not all of it arrived. Add the file again." }, { id: "f-3", name: "book.txt", type: "text/plain", size: 2_300_000, state: "ready", part: { tokens: 3000, of: 12_400 } }] } }); await page.getByText("plan.txt").waitFor() },
  "sound and video in a message": async (page, open) => { await recordings.say(page, await open("files", { signedIn: true, after: "POST /v1/chats", path: "/chat/chat-2" })); await page.getByText("This browser couldn’t play it.").waitFor() },
  "a picture in a message": async (page, open) => { await open("pictures", { signedIn: true, after: "GET /v1/files", path: "/chat/chat-2" }); await button(page, "Open IMG_2041.HEIC").locator("img").waitFor() },
  "a picture, large": async (page, open) => { await open("pictures", { signedIn: true, after: "GET /v1/files", path: "/chat/chat-2" }); await button(page, "Open IMG_2041.HEIC").locator("img").waitFor(); await button(page, "Open IMG_2041.HEIC").click(); await page.getByRole("dialog").waitFor(); await page.waitForTimeout(350) },
  "a picture for a model that can’t see": async (page, open) => { await open("pictures", { signedIn: true, after: "POST /v1/chats", path: "/chat/chat-2" }); await blind(page); await taken(page); await page.locator("input[type=file]").setInputFiles({ name: "bean.png", mimeType: "", buffer: painted(900, 600) }); await page.getByText(/can’t see pictures/).waitFor() },
  "Files": async (page, open) => { await open("files", { signedIn: true, after: "PUT /v1/space", path: "/files" }); await button(page, "Delete garden.txt").click(); await page.getByText("Delete this file?").waitFor() },
  "a download on an iPhone's home screen": async (page, open) => {
    await page.addInitScript(() => { Object.defineProperty(navigator, "userAgent", { value: "iPhone" }); Object.defineProperty(navigator, "canShare", { value: () => true }); Object.defineProperty(navigator, "share", { value: async () => { throw new DOMException("No", "NotAllowedError") } }) })
    await page.route("**/v1/files/*/content", (r) => r.fulfill({ body: "Sow the beans" }))
    await open("files", { signedIn: true, after: "PUT /v1/space", path: "/files" })
    await page.getByRole("link", { name: "Download garden.txt" }).click()
    await button(page, "Save or open").waitFor()
  },
  "what a bot made": async (page, open) => { await open("made-files", { signedIn: true, after: "GET /v1/files/file-2/text", path: "/chat/chat-2" }); await button(page, "Open Garden plan.docx").first().waitFor() },
  "a made file with versions, open": async (page, open) => { await open("made-files", { signedIn: true, after: "GET /v1/files/file-2/text", path: "/chat/chat-2" }); await button(page, "Open Garden plan.docx").last().click(); await page.getByLabel("Version").waitFor(); await page.getByRole("dialog").getByText("Water").waitFor() },
  "a made table, open": async (page, open) => { await open("made-files", { signedIn: true, after: "GET /v1/files/file-2/text", path: "/chat/chat-2" }); await button(page, "Open Costs.xlsx").click(); await page.getByRole("cell", { name: "€30.30" }).waitFor() },
  "deleting a session with files": async (page, open) => { await open("files", { signedIn: true, after: "DELETE /v1/files/file-3", path: "/chat/chat-2" }); await button(page, "Profile").click(); await button(page, "Delete this session").click(); await page.getByText(/goes with it\.$/).waitFor() },
  "room for files": async (page, open) => { await open("files", { signedIn: true, after: "POST /v1/chats/chat-2/messages #2", path: "/settings/people" }); await button(page, "Set a limit for Ana").click() },
  "all skills": (_, open) => open("skills", { ...skills, path: "/skills" }),
  "one skill": async (page, open) => { await open("skills", { ...skills, path: "/skills/skill-1" }); await button(page, "Older versions").click(); await page.getByRole("button", { name: /by you$/ }).click(); await page.getByRole("region", { name: /^Version of/ }).waitFor(); await button(page, "Delete").click() },
  "a skill with files": async (page, open) => { await open("skills", { ...skills, path: "/skills/skill-2" }); await page.getByRole("button", { name: /^references/ }).click(); await page.getByRole("region", { name: /^references/ }).waitFor() },
  "a skill to change": async (page, open) => { await open("skills", { ...skills, path: "/skills/skill-1" }); await button(page, "Edit").click() },
  "a new skill": (_, open) => open("skills", { ...skills, path: "/skills/new" }),
  "a skill to import": async (page, open) => { await open("skills", { signedIn: true, after: "POST /v1/skills", path: "/skills/import" }); await expect(button(page, "Choose a file")).toBeVisible(); await chooseReport(page); await page.getByRole("heading", { name: "weekly-report" }).waitFor(); await button(page, "Read what it says").click() },
  "skills in a chat, with one that a bot would save": async (page, open) => { await open("skills", { ...skills, path: "/chat/chat-3" }); await button(page, "Read what it says").click(); await box(page).fill("Go on /"); await page.getByRole("option").first().waitFor() },
  "a new session": async (page, open) => { await open("bots", { signedIn: true, after: "DELETE /v1/chats/chat-2", path: "/new" }); await page.getByRole("button", { name: /model$/ }).click() },
  "a model whose efforts nobody knows": async (page, open) => {
    await page.route("**/v1/models", async (r) => { const answer = await r.fetch(), all = await answer.json(); await r.fulfill({ response: answer, json: { ...all, models: all.models.map((m: object) => ({ ...m, efforts: ["off", "minimal", "low", "medium", "high", "xhigh", "max"], guessed: true })) } }) })
    await open("effort", { signedIn: true, after: "PATCH /v1/bots/bot-1 #3", path: "/chat/chat-1" }); await page.getByRole("button", { name: /model$/ }).click()
    await expect(page.getByText("Fenir can’t tell which of these it has.")).toBeVisible()
  },
  "pinned models, and one with an effort": async (page, open) => { await open("effort", { signedIn: true, after: "PATCH /v1/bots/bot-1 #3", path: "/chat/chat-1" }); await page.getByRole("button", { name: /model$/ }).click(); await page.getByRole("button", { name: /^OpenAI/ }).click() },
  "a chat that isn't there": (_, open) => open("bots", { signedIn: true, after: "DELETE /v1/chats/chat-2", path: "/chat/nobody" }),
  "tasks beside a chat": async (page, open) => { await open("tasks", { signedIn: true, after: "POST /v1/tasks #6", path: "/chat/chat-2" }); await page.getByRole("button", { name: /^Tasks/ }).click(); await button(page, "New task").click(); await page.getByRole("link", { name: /Compare boilers/ }).last().waitFor(); await limits(page).click() },
  "a task that needs an answer": (_, open) => open("tasks", { signedIn: true, after: "POST /v1/tasks #6", path: "/chat/chat-5" }),
  "about a task": async (page, open) => { await open("tasks", { signedIn: true, after: "POST /v1/tasks #6", path: "/chat/chat-3" }); await button(page, "Profile").click(); await button(page, "Delete this task").click() },
  "Home where two bots ask": async (page, open) => {
    const server = await open("bots", { signedIn: true, after: "DELETE /v1/chats/chat-2" })
    await expect(page.getByRole("heading", { name: "New", exact: true })).toBeVisible()
    for (const [i, c] of (await page.evaluate(async () => (await (await fetch("/v1/chats")).json()).chats as { kind: string; id: string }[])).filter((c) => c.kind === "bot-chat").entries())
      server.tell({ kind: "message", message: { id: `message-9${i}`, chat: c.id, n: 9100 + i, created: 1767604500000, text: "", from: "model", model: { account: "account-1", model: "stand-in" }, state: "writing", did: [{ kind: "approval", id: `approval-${i}`, of: "command", value: "git push origin a-branch-with-a-long-name", title: "Sends the fix to GitHub.", may: ["once", "chat", "always"], answer: "open" }] } } as never, { kind: "chat", chat: { ...c, n: 9200 + i, doing: "asks" } } as never)
    await expect(page.getByRole("article")).toHaveCount(2)
  },
  "a task beside its chat": async (page, open) => { await open("tasks", { signedIn: true, after: "POST /v1/tasks #6", path: "/chat/chat-2" }); await toTask(page).click(); await expect(page.getByText("Completed", { exact: true }).last()).toBeVisible() },
  "a task beside Home": async (page, open) => { await open("tasks", { signedIn: true, after: "POST /v1/tasks #6" }); await page.getByRole("link", { name: /Find a plumber/ }).click(); await expect(page.getByText("Needs you", { exact: true }).last()).toBeVisible() },
  "what a task changed": async (page, open) => { const s = await coding(page, open); await button(page, "Changes").click(); await s.panel.getByRole("button", { name: /^tea\.ts/ }).click(); await s.panel.getByRole("region", { name: /tea\.ts/ }).waitFor() },
  "what a task beside its chat changed": async (page, open) => { const s = await coding(page, open, { path: "/chat/chat-2" }); await toTask(page).click(); await button(page, "Changes").click(); await s.panel.getByRole("button", { name: /^tea\.ts/ }).waitFor() },
  "a task that asks before it pushes": async (page, open) => { const s = await coding(page, open); await s.did([{ kind: "edited", files: ["src/tea.ts"] }, { kind: "approval", id: "approval-1", of: "push", value: kitchen.remote!, title: "Fenir wants to push its changes to kitchen.", command: "Offer more tea", may: ["once", "always"], answer: "open" }], true); await button(page, "Push it").waitFor() },
  "a new task in a repository": async (page, open) => { await coding(page, open, { path: "/chat/chat-2" }); await page.getByRole("button", { name: /^Tasks/ }).click(); await button(page, "New task").click(); await button(page, "No repository, change").click() },
  "what bots may do in each other's work": async (page, open) => { await between(page, open); await button(page, "Allow more").click(); await page.getByRole("radio", { name: "Commands" }).click() },
  "tasks for one thing, open": async (page, open) => { await party(page, open); await groupLine(page).click(); await button(page, "What they told each other").click(); await button(page, "Write to several").click() },
  "Repositories": async (page, open) => { await coding(page, open, { path: "/settings/repositories" }); await button(page, "Change kitchen").click(); await button(page, "Remove it from Fenir").click(); await button(page, "Add a repository").click() },
  "two chats beside each other": async (page, open) => {
    await open("bots", { signedIn: true, after: "DELETE /v1/chats/chat-2", path: "/chat/chat-4" })
    if (page.viewportSize()!.width <= 760) return // there is one thing at a time
    await page.getByRole("link", { name: /^Fenir/ }).click({ modifiers: ["ControlOrMeta"] })
    await button(page, "Open something beside this").click()
    await page.getByRole("menuitem", { name: "Home" }).click()
  },
  "Machines": async (page, open) => { await machines(page, open, [nas], () => looks.other); await page.getByText("Shows another identity").waitFor(); await button(page, "Remove nas").click() },
  "adding a computer": async (page, open) => { await machines(page, open, [], () => looks.in, [], () => [own, macbook, { ...macbook, id: "r2", name: "gaming-pc", platform: "win32", connection: "disconnected" }]); await button(page, "Remove gaming-pc").click(); await button(page, "Add a computer").click(); await page.getByLabel("Name, as you call it to your bots").fill("mac mini"); await page.getByLabel("Fenir’s address").fill("https://fenir.example.com"); await button(page, "Go on").click(); await page.getByText("Waiting for mac mini").waitFor() },
  "adding a machine": async (page, open) => { await machines(page, open, [nas], () => looks.out, [{ host: "backup" }]); await button(page, "Add a machine").click(); await page.getByLabel("Address").fill("pi.local"); await button(page, "Look at it").click(); await page.getByText("Line to add", { exact: true }).last().waitFor() },
  "Home with tasks": (_, open) => open("tasks", { signedIn: true, after: "POST /v1/tasks #6" }),
  "outside events": async (page, open) => { await outside(page, open, full); await button(page, "Set up GitHub").click(); await page.getByText("Payload URL").first().waitFor() },
  "connecting something": async (page, open) => { await outside(page, open, { sources: [], waits: [], events: [] }); await button(page, "Connect something").click(); await page.getByRole("radio", { name: "Another service" }).click() },
  "messages that wait": async (page, open) => {
    const server = await open("while-working", { signedIn: true, after: "POST /v1/chats/chat-2/stop", path: "/chat/chat-2" })
    await expect(button(page, "Send “say When you can”")).toBeVisible()
    server.tell({ kind: "message", message: { id: "a", chat: "chat-2", n: 900, created: 1767700000000, text: "Let me look.", from: "model", model: { account: "stand-in", model: "stand-in" }, state: "writing" } }, { kind: "chat", chat: { id: "chat-2", bot: "bot-1", kind: "session", n: 901, title: "Milk", model: null, created: 1767603900000, active: 1767704620000, doing: "writing", ended: null, read: 0, answered: null, waiting: [{ id: "w1", text: "say When you can", how: "queue", held: true, created: 1, files: [{ id: null, name: "eggs.txt", state: "gone" }] }, { id: "w2", text: "", how: "steer", held: false, created: 2, files: [{ id: "11111111-1111-4111-8111-111111111111", name: "The shopping list for the weekend and the days after it.txt", type: "text/plain", size: 38, state: "arriving" }] }] } } as never)
    await page.getByLabel("Message", { exact: true }).fill("And one more")
    await page.getByRole("button", { name: "Other ways to send this" }).click()
    await expect(page.getByRole("menuitem", { name: "Interrupt" })).toBeVisible()
  },
  "all chats": (_, open) => open("bots", { signedIn: true, after: "DELETE /v1/chats/chat-2", path: "/chats" }),
  "recordings and what is said in them": async (page, open) => {
    const server = await open("files", { signedIn: true, after: "POST /v1/chats", path: "/chat/chat-2" })
    await recordings.say(page, server, [{ state: "waits", through: 40 }, { state: "done", language: "en" }, { state: "failed", problem: "Its sound couldn't be opened, so your bot can't know what is said in it." }])
    await page.route("**/heard", (r) => r.fulfill({ json: { text: "[0:03] Please call me back.\n[1:05] It is about the boat." } }))
    await page.getByText("What is said in it", { exact: true }).click()
    await page.getByText("It is about the boat").waitFor()
  },
  "Account": (_, open) => open("sign-in", { ...inside, path: "/settings/account" }),
  "Account with a new password": async (page, open) => { await open("sign-in", { signedIn: true, after: "POST /v1/sign-in #7", path: "/settings/account" }); await button(page, "Change your password").click() },
  "notifications that are on": async (page, open) => { await browser(page); await open("sign-in", { ...inside, path: "/settings/notify" }); await page.getByRole("switch", { name: "Tell me on this device" }).click(); await expect(button(page, "Send a test")).toBeVisible() },
  "notifications on an iPhone": async (page, open) => { await browser(page, { without: "push", agent: "iPhone" }); await open("sign-in", { ...inside, path: "/settings/notify" }); await expect(page.getByText("Add to Home Screen")).toBeVisible() },
  "a summary of a long chat": async (page, open) => { await open("chat-summary", { signedIn: true, after: "POST /v1/chats/chat-2/messages #10", path: "/chat/chat-2" }); await button(page, "Fenir reads a summary of what is above").click(); await page.getByText("The story has eight parts.").waitFor() },
  "what there is to know about a setting": async (page, open) => { await open("key-pending", { signedIn: true, after: "PUT /v1/accounts/account-1", path: "/settings/models" }); await button(page, "More about “Model for summaries and memory”").click(); await page.getByRole("dialog").waitFor() },
  "Models": (_, open) => open("key-pending", { signedIn: true, after: "PUT /v1/accounts/account-1", path: "/settings/models" }),
  "Models while search by meaning is downloaded": async (page, open) => { await page.route("**/v1/meaning", (r) => r.fulfill({ json: { on: true, ready: false, size: 173_325_567, got: 12_000_000 } })); await open("key-pending", { signedIn: true, after: "PUT /v1/accounts/account-1", path: "/settings/models" }); await expect(page.getByText(/Downloading/)).toBeVisible() },
  "a model for the work beside the chats": async (page, open) => { await open("reader", { signedIn: true, after: "PUT /v1/reader", path: "/settings/models" }); await page.getByRole("button", { name: "GPT-5.5, model" }).click(); await page.getByRole("dialog", { name: "Model" }).waitFor() },
  "a key to replace": async (page, open) => { await open("key-pending", { signedIn: true, after: "PUT /v1/accounts/account-1 #2", path: "/settings/models" }); await button(page, "Change Anthropic").click(); await button(page, "Remove Anthropic").click() },
  "a shared model": async (page, open) => { await open("sharing", { signedIn: true, after: "PUT /v1/accounts/account-1/share #2", path: "/settings/models" }); await button(page, "Change Home server").click(); await button(page, "Change the limit for Ben").click() },
  "a Grok plan to sign in to": async (page, open) => {
    await open("sign-in", { ...inside, path: "/settings/models" }); await page.route("**/v1/grok/sign-in", (r) => r.fulfill({ json: r.request().method() === "POST" ? { id: "s1", url: "https://accounts.x.ai/oauth2/device?user_code=7NFJ-KTBX", code: "7NFJ-KTBX" } : { signedIn: false, now: { id: "s1", problem: null } } }))
    await page.getByRole("button", { name: /^Grok plan/ }).click(); await button(page, "Sign in at xAI").click(); await page.getByText("7NFJ-KTBX").waitFor()
  },
  "a Claude plan to sign in to": async (page, open) => {
    await page.route("**/v1/claude", (r) => r.fulfill({ json: { on: true, signedIn: false, note: "Anthropic's rules: https://code.claude.com/docs/en/legal-and-compliance" } }))
    await open("sign-in", { ...inside, path: "/settings/models" }); await page.route("**/v1/claude/sign-in", (r) => r.fulfill({ json: { id: "s1", said: "If the browser didn't open, visit:\nhttps://claude.example/oauth/authorize?code=true&client_id=9d1c250a-e61b-44d9-88ed-5944d1962f5e&state=1\nPaste code here if prompted > ", open: true, signedIn: false } }))
    await page.getByRole("button", { name: /^Claude plan/ }).click(); await button(page, "Start Claude Code’s sign-in").click(); await page.getByLabel("Type to Claude Code").waitFor()
  },
  "what can be added": (_, open) => open("sign-in", { ...inside, path: "/settings/models" }),
  "an address to add": async (page, open) => { await open("sign-in", { ...inside, path: "/settings/models" }); await page.getByRole("button", { name: "An address of your own" }).click() },
  "Web": async (page, open) => { await open("web", { signedIn: true, after: "PUT /v1/web #7", path: "/settings/web" }); await button(page, "Change Firecrawl").click(); await button(page, "Change the limit").click(); await button(page, "Change how many run").click(); await button(page, "Add a network").click() },
  "what was looked up for an answer": async (page, open) => { await page.route("**/steps", (r) => r.fulfill({ json: { steps: [{ kind: "thought", text: "May, most likely.", started: 1, ms: 2000 }, { kind: "tool", tool: "search_web", of: "sow beans outdoors month", started: 1, ms: 900 }, { kind: "tool", tool: "read", of: "http://garden.example/app", started: 1, ms: 900 }, { kind: "tool", tool: "run", of: "python beans.py --with a_very_long_name_that_has_nowhere_to_break_at_all", started: 1, ms: 900, failed: true }] } })); await open("web", { signedIn: true, after: "POST /v1/chats/chat-2/messages", path: "/chat/chat-2" }); await page.getByRole("button", { name: /^Searched once, read one page/ }).click() },
  "a bot that asks before it changes what it remembers": async (page, open) => { await open("web", { signedIn: true, after: "POST /v1/chats/chat-2/messages #3", path: "/chat/chat-2" }); await page.getByRole("group", { name: /asks to change/ }).waitFor() },
  "the computer that Fenir is on": async (page, open) => { await awake(page); await newer(page, { asked: true, waits: "work", work: { tasks: 8, answers: 1, commands: 0, browsers: 0 } }); await open("sign-in", { ...inside, path: "/settings/updates" }); await button(page, "Change the hours and how long copies stay").click() },
  "an update that went back": async (page, open) => { await newer(page, { failed: "back" }); await open("sign-in", { ...inside, path: "/settings/updates" }); await expect(page.getByText("didn’t start")).toBeVisible() },
  "Tokens": async (page, open) => { await page.clock.setFixedTime(Date.UTC(2026, 0, 7, 12)); await open("tokens", { signedIn: true, after: "POST /v1/chats/chat-2/stop", path: "/settings/tokens" }); await page.getByRole("slider").press("ArrowLeft") },
  "People": async (page, open) => { await open("invite-and-join", { signedIn: true, path: "/settings/people" }); await invite(page, "Ben"); await button(page, "Invite someone").click() },
  "limits for others": async (page, open) => { await page.route("**/v1/people", (r) => r.fulfill({ json: { people: [{ id: "person-1", name: "Ana", role: "owner" }, { id: "person-2", name: "Ben", role: "member" }] } })); await open("invite-and-join", { signedIn: true, path: "/settings/people" }); await button(page, "Change these limits").click() },
  "Home with what is coming up": (_, open) => open("reminders", { signedIn: true, after: "POST /v1/schedules/schedule-2/answer" }),
  "a reminder that a bot would like to set": (_, open) => open("reminders", { signedIn: true, after: "POST /v1/chats/chat-2/messages #2", path: "/chat/chat-2" }),
  "a reminder that came": (_, open) => open("reminders", { signedIn: true, after: "POST /v1/schedules", path: "/chat/chat-1" }),
  "what is coming up": async (page, open) => { await open("reminders", { signedIn: true, after: "POST /v1/chats/chat-2/messages #2", path: "/coming-up" }); await button(page, "Change: Water the tomatoes").click(); await button(page, "Add a reminder").click(); await button(page, "Change your time zone").click() },
  "Remote access": async (page, open) => { await open("away", { signedIn: true, after: "PUT /v1/away #3", path: "/settings/away" }); await button(page, "Change the address").click() },
  "an invitation to scan": async (page, open) => { await page.clock.setFixedTime(1767603900000); await open("away", { signedIn: true, after: "PUT /v1/away #3", path: "/settings/people" }); await invite(page, "Ben"); await expect(page.getByRole("img", { name: "The code for Ben to scan" })).toBeVisible() },
  "Home with something in Inbox": (_, open) => open("scheduled", ran),
  "what a bot follows up on": async (page, open) => {
    const follow = { id: "follow-1", bot: "bot-1", chat: "chat-2", message: "message-1", quote: "", what: "Whether the passport form was sent", why: "It is due on Friday", look: "", known: "", told: "", earliest: null, exact: false, latest: null, next: Date.UTC(2026, 0, 7), looked: null, state: "open", version: 1, created: 0, closed: null }
    await page.route("**/v1/bots/bot-1/follows*", (r) => r.fulfill({ json: { on: true, model: { account: "chatgpt", model: "gpt" }, plan: false, waits: "plan", failing: true, tokens: 48_200, follows: [follow, { ...follow, id: "follow-2", what: "A cheaper kettle", state: "dismissed" }] } }))
    await open("scheduled", { ...ran, path: "/chat/chat-2" })
    await button(page, "Profile").click()
    await expect(page.getByRole("switch", { name: "Proactive follow-ups" })).toBeChecked()
  },
  "Inbox": (_, open) => open("scheduled", { ...ran, path: "/inbox" }),
  "a scheduled task and what came of it": (_, open) => open("scheduled", { ...ran, path: "/coming-up/schedule-1" }),
  "a scheduled task being set": async (page, open) => { await open("scheduled", { ...ran, path: "/coming-up" }); await button(page, "Add a scheduled task").click(); await page.getByLabel("Let Fenir act").check() },
  "a check being set": async (page, open) => { await checks(page); await open("scheduled", { ...ran, path: "/coming-up" }); await button(page, "Add a check").click(); await page.getByLabel("Let Fenir look into").check() },
  "a check and how it went": async (page, open) => { await checks(page); await open("scheduled", { ...ran, path: "/coming-up/schedule-1" }) },
  "what a check found": async (page, open) => { await checks(page); await open("scheduled", { ...ran, path: "/chat/chat-3" }) },
  "what a bot does with what came of one": (_, open) => open("scheduled", { ...ran, path: "/chat/chat-1" }),
  "Keyboard shortcuts": (_, open) => open("sign-in", { ...inside, path: "/settings/keys" }),
  "the search": async (page, open) => { await open("bots", { signedIn: true, after: "DELETE /v1/chats/chat-2", path: "/chat/chat-4" }); await box(page).waitFor(); await page.keyboard.press("Control+k"); await page.getByRole("searchbox").fill("s"); await page.getByRole("dialog", { name: "Search" }).getByRole("link").first().waitFor() },
  "Look": async (page, open) => { await open("sign-in", { ...inside, path: "/settings/look" }); await page.getByRole("radio", { name: "Your own" }).click(); await page.getByText("Share this theme").click() },
}

/** Nothing sticks out at the side, and no text is cut off. */
const sticksOut = (page: Page) => page.evaluate(async () => {
  for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame) // what measures its own room has it by the next picture
  const wide = [...document.querySelectorAll("main *, nav *")].filter((e) => {
    const r = e.getBoundingClientRect()
    return r.width > 1 && !e.closest(".mark, .unseen, code, .tabs, .wide") && (r.right > innerWidth + 1 || r.left < -1)
  })
  return [...wide.map((e) => e.outerHTML.slice(0, 120)), ...(document.documentElement.scrollWidth > innerWidth ? ["the page scrolls sideways"] : [])]
})

for (const [name, open] of Object.entries(screens)) {
  test(`${name}: nothing serious for a screen reader, 360 pixels wide, and with text twice as large`, async ({ page, open: start }) => {
    await page.emulateMedia({ reducedMotion: "reduce" })
    await open(page, start)
    await expect(page.locator("main h1:visible, main h2:visible").first()).toBeVisible()
    for (const colorScheme of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme })
      const { violations } = await new AxeBuilder({ page }).analyze()
      expect(violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(" ")}`)).toEqual([])
    }
    await page.setViewportSize({ width: 360, height: 740 })
    expect(await sticksOut(page)).toEqual([])
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%" })
    expect(await sticksOut(page)).toEqual([])
  })
}

test("everything works by keyboard alone, and one always sees where one is", async ({ page, open, browserName }) => {
  await open("sign-in", { after: "PUT /v1/me/password", signedIn: true })
  await expect(page.getByRole("heading", { name: "What’s on your mind, Ana?" })).toBeVisible()
  /** Goes on with Tab until it is there. */
  async function to(role: "link" | "button" | "radio", name: RegExp) {
    for (let i = 0; i < 20; i++) {
      await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab") // Safari goes to links only so
      // After the last one the browser itself has it, and then it starts over.
      await expect.poll(() => page.evaluate(() => {
        const e = document.activeElement!, mark = e.querySelector("i"), around = e.closest(".composer")
        return e === document.body || getComputedStyle(e).outlineStyle !== "none" || (mark && getComputedStyle(mark).opacity !== "0") || (around && e.id === "message" && getComputedStyle(around).backgroundImage.includes("95deg")) ? "seen" : e.outerHTML.slice(0, 200)
      })).toBe("seen")
      if (await page.getByRole(role, { name }).evaluate((e) => e === document.activeElement)) return
    }
    throw new Error(`Tab never came to ${name}`)
  }
  await to("link", /Settings$/)
  await page.keyboard.press("Enter")
  await to("link", /^Appearance/)
  await page.keyboard.press("Enter")
  await expect(page.getByRole("radio", { name: "Fenir" })).toBeChecked()
  await to("radio", /^Fenir$/)
  await page.keyboard.press("ArrowRight")
  await expect(page.getByRole("radio", { name: "Ember" })).toBeChecked()
  await expect(page.getByRole("radio", { name: "Ember" })).toBeFocused()
})

test("each step puts the focus where one goes on", async ({ page, open }, { project }) => {
  test.skip(project.name === "phone", "there the keyboard would cover the page, so the heading has it")
  await open("set-up")
  await expect(page.getByLabel("Set-up code")).toBeFocused()
  await page.keyboard.type("code-1")
  await page.keyboard.press("Enter")
  await expect(page.getByLabel("Name")).toBeFocused()
  await page.keyboard.type("Ana")
  await page.keyboard.press("Enter")
  await expect(secret(page, "Choose a password")).toBeFocused()
  await page.keyboard.type(password)
  await page.keyboard.press("Enter")
  await expect(page.getByRole("heading", { name: "What should answer?" })).toBeFocused()
  await page.keyboard.press("Tab")
  await page.keyboard.press("Enter")
  await expect(page.getByRole("button", { name: "Sign in at OpenAI" })).toBeVisible()
})

test("the list is as wide as one drags it, collapses, and stays so", async ({ page, open }, { project }) => {
  test.skip(project.name === "phone", "it has no list at the side")
  await open("sign-in", inside)
  const edge = page.getByRole("separator", { name: "Width of the list" }), width = async () => (await page.getByRole("navigation", { name: "Main" }).boundingBox())!.width
  expect(await width()).toBe(252)
  // What a heading names stands right below it.
  const under = await page.getByRole("heading", { name: "Bots" }).evaluate((h) => h.nextElementSibling!.getBoundingClientRect().top - h.getBoundingClientRect().bottom)
  expect(under).toBeLessThan(10)
  // Also where a link reaches up to it.
  const box = (await edge.boundingBox())!, link = (await page.locator(".list .label-row a").first().boundingBox())!, y = link.y + link.height / 2
  await page.mouse.move(box.x + 6, y)
  await page.mouse.down()
  await page.mouse.move(box.x + 66, y, { steps: 4 })
  await page.mouse.up()
  expect(await width()).toBe(312)
  await page.reload()
  expect(await width()).toBe(312)
  await page.keyboard.press("Control+b")
  await expect.poll(width).toBe(88)
  await page.getByRole("button", { name: "Open the list" }).click()
  await expect.poll(width).toBe(312)
  await edge.dblclick()
  await expect.poll(width).toBe(252)
  await edge.focus()
  await page.keyboard.press("ArrowRight")
  await expect.poll(width).toBe(276)
})

test("a chat is in its bot's color, and beside a panel the panel gives way first, then the list", async ({ page, open }, { project }) => {
  test.skip(project.name === "phone", "there is one thing at a time")
  await page.setViewportSize({ width: 1280, height: 800 })
  await open("bots", { signedIn: true, after: "DELETE /v1/chats/chat-2", path: "/chat/chat-4" })
  const list = page.getByRole("navigation", { name: "Main" }), back = (e: Element) => getComputedStyle(e).backgroundColor, width = async (of: string) => (await page.locator(of).boundingBox())!.width
  const header = page.locator("header.top"), face = page.locator(".top-face .face")
  await expect(header).toHaveText(/with Kiko/)
  await expect.poll(() => header.evaluate(back)).toBe(await face.evaluate(back)) // it turns into it
  expect(await list.locator("a[data-chosen]").evaluate((e) => getComputedStyle(e, "::before").backgroundColor)).toBe(await header.evaluate(back))
  await button(page, "Profile").click()
  await expect.poll(async () => (await header.boundingBox())!.width).toBe(1280 - 252)
  await expect.poll(() => width("main")).toBeLessThan(1280 - 252 - 300)
  await page.setViewportSize({ width: 840, height: 800 })
  await expect.poll(() => width("main")).toBe(340)
  expect(await width("nav.list")).toBeGreaterThan(200)
  await page.setViewportSize({ width: 790, height: 800 })
  await expect.poll(() => width("nav.list")).toBe(88)
  await expect.poll(() => width("main")).toBeGreaterThanOrEqual(340)
  await page.setViewportSize({ width: 1280, height: 800 })
  await expect.poll(() => width("nav.list")).toBe(252)
})

test("a list that folded for a panel opens when one wants it, and is back as it was without the panel", async ({ page, open }, { project }) => {
  test.skip(project.name === "phone", "there is one thing at a time")
  await page.setViewportSize({ width: 790, height: 800 })
  await open("bots", { signedIn: true, after: "DELETE /v1/chats/chat-2", path: "/chat/chat-4" })
  const list = async () => (await page.locator("nav.list").boundingBox())!.width, main = page.getByRole("navigation", { name: "Main" }), edge = page.getByRole("separator", { name: "Width of the list" }), profile = button(page, "Profile")
  const folded = async () => { await profile.click(); await expect.poll(list).toBe(88) }, normal = async () => { await profile.click(); await expect.poll(list).toBe(220) }
  await folded()
  await button(page, "Open the list").click()
  await expect.poll(list).toBe(220)
  await expect(page.getByRole("complementary", { name: "About this chat" })).toBeVisible()
  await normal()
  await folded() // the next panel folds it again
  await page.keyboard.press("Control+b")
  await expect.poll(list).toBe(220)
  await normal()
  await folded()
  await edge.focus()
  await page.keyboard.press("ArrowLeft") // there is nothing to fold, and it isn't folded for good
  await normal()
  await folded()
  await edge.focus()
  await page.keyboard.press("ArrowRight")
  await expect.poll(list).toBe(220)
  await normal()
  // A press on the edge that moves a little isn't a choice either.
  await folded()
  const at = (await edge.boundingBox())!
  await page.mouse.move(at.x + 6, 300)
  await page.mouse.down()
  await page.mouse.move(at.x + 12, 300, { steps: 3 })
  await page.mouse.up()
  await normal()
  // Another page has no panel, so there is room.
  await folded()
  await main.getByRole("link", { name: "Home" }).click()
  await expect.poll(list).toBe(220)
})

test("a list that gets wider beside a panel stays open, also where it would have folded", async ({ page, open }, { project }) => {
  test.skip(project.name === "phone", "there is one thing at a time")
  await page.setViewportSize({ width: 860, height: 800 })
  await open("bots", { signedIn: true, after: "DELETE /v1/chats/chat-2", path: "/chat/chat-4" })
  const list = async () => (await page.locator("nav.list").boundingBox())!.width, edge = page.getByRole("separator", { name: "Width of the list" })
  await button(page, "Profile").click()
  await expect.poll(list).toBe(220)
  await edge.focus()
  for (const width of [244, 268, 292]) { await page.keyboard.press("ArrowRight"); await expect.poll(list).toBe(width) }
  await button(page, "Profile").click()
  await edge.dblclick()
  await button(page, "Profile").click()
  await expect.poll(list).toBe(220)
  // One move that goes far enough, and let go there.
  const at = (await edge.boundingBox())!
  await page.mouse.move(at.x + 6, 300)
  await page.mouse.down()
  await page.mouse.move(at.x + 76, 300)
  await page.mouse.up()
  await expect.poll(list).toBe(290)
})

test("a panel that is dragged shut opens as wide as it was, and the focus goes to what opens it", async ({ page, open }, { project }) => {
  test.skip(project.name === "phone", "it has no edge there")
  await open("bots", { signedIn: true, after: "DELETE /v1/chats/chat-2", path: "/chat/chat-4" })
  const profile = button(page, "Profile"), edge = page.getByRole("separator", { name: "Width of the panel" }), side = page.locator(".side"), wide = async () => (await side.boundingBox())?.width
  await profile.click()
  await expect.poll(wide).toBe(340)
  const at = (await edge.boundingBox())!
  await page.mouse.move(at.x + 6, 300)
  await page.mouse.down()
  await page.mouse.move(at.x + 76, 300, { steps: 4 })
  await page.mouse.move(at.x + 306, 300, { steps: 8 })
  await page.mouse.up()
  await expect(side).toHaveCount(0)
  await expect(profile).toBeFocused()
  await profile.click()
  await expect.poll(wide).toBe(340)
})

test("in a narrow chat beside a panel, what its header says stays clear of its buttons, also with large text", async ({ page, open }, { project }) => {
  test.skip(project.name === "phone", "there is one thing at a time")
  await page.setViewportSize({ width: 840, height: 800 })
  await page.addInitScript(() => localStorage.setItem("fenir.panels", JSON.stringify({ about: 900 })))
  await open("bots", { signedIn: true, after: "DELETE /v1/chats/chat-2", path: "/chat/chat-4" })
  await button(page, "Profile").click()
  const name = page.locator(".its-name"), box = async (of: typeof name) => (await of.boundingBox())!
  await expect.poll(async () => (await box(page.locator("main"))).width).toBe(340)
  for (const size of ["16px", "24px"]) {
    await page.evaluate((s) => { document.documentElement.style.fontSize = s }, size)
    await page.locator(".its-state").evaluate((e) => { if (!e.querySelector(".long")) e.insertAdjacentHTML("beforeend", '<span class="status long">Waiting for your answer</span>') })
    const a = await box(name), first = await box(page.locator(".top button").first())
    expect(a.x + a.width <= first.x + 1 || first.y >= a.y + a.height - 1).toBe(true)
    await page.getByRole("button", { name: "Close the profile" }).click({ trial: true, timeout: 2000 })
  }
})

test("a window that gets narrower or wider keeps the focus in the settings", async ({ page, open }, { project }) => {
  test.skip(project.name === "phone", "its width stays")
  const wide = page.viewportSize()!, narrow = { width: 500, height: wide.height }, look = page.getByRole("link", { name: "Appearance" })
  await open("sign-in", { ...inside, path: "/settings" })
  await page.locator(".set-page").getByRole("textbox").first().focus()
  await page.setViewportSize(narrow)
  await expect(page.getByRole("link", { name: "About you" })).toBeFocused()
  await page.setViewportSize(wide)
  await look.click()
  await look.focus()
  await page.setViewportSize(narrow)
  await expect(page.getByRole("link", { name: "Back to the settings" })).toBeFocused()
  await page.setViewportSize(wide)
  await expect(look).toBeFocused()
})
test("where only the list or one of the settings fits, the focus goes along, and only what is there is the chosen one", async ({ page, open }, { project }) => {
  await open("bots", { signedIn: true, after: "DELETE /v1/chats/chat-2", path: "/settings" })
  if (project.name === "computer") {
    await expect(tab(page, "About you")).toHaveAttribute("aria-current", "page")
    await page.setViewportSize({ width: 840, height: 800 }) // the list beside it leaves less than both need
  }
  await expect(page.getByRole("heading", { level: 1, name: "About you" })).toBeHidden()
  await expect(tab(page, "About you")).not.toHaveAttribute("aria-current")
  await tab(page, "Appearance").focus()
  await page.keyboard.press("Enter")
  await expect(page.getByRole("link", { name: "Back to the settings" })).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(tab(page, "Appearance")).toBeFocused()
  if (project.name === "phone") return
  await page.setViewportSize({ width: 700, height: 800 }) // without that list there is room for both
  await expect(page.getByRole("heading", { level: 1, name: "About you" })).toBeVisible()
  await expect(tab(page, "About you")).toHaveAttribute("aria-current", "page")
})

test("back goes back", async ({ page, open }, { project }) => {
  await open("sign-in", inside)
  await settings(page).click()
  await tab(page, "Appearance").click()
  expect(new URL(page.url()).pathname).toBe("/settings/look")
  await page.goBack()
  if (project.name === "phone") await expect(tab(page, "Appearance")).toBeVisible(); else await expect(tab(page, "About you")).toHaveAttribute("aria-current", "page")
  await page.goBack()
  await expect(page.getByRole("heading", { name: "What’s on your mind, Ana?" })).toBeVisible()
})

test("light and dark follow the system until someone picks one", { tag: "@app.colors" }, async ({ page, open }) => {
  await open("sign-in", { ...inside, path: "/settings/look" })
  const back = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor)
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" })
  await expect.poll(back).toBe("rgb(243, 245, 252)")
  await page.emulateMedia({ colorScheme: "dark" })
  await expect.poll(back).toBe("rgb(8, 11, 20)")
  await page.getByRole("radio", { name: "Light" }).click()
  await expect.poll(back).toBe("rgb(243, 245, 252)")
})

test("everyone has their own colors, there from the first picture, and gone when they leave", { tag: "@app.colors" }, async ({ page, open }) => {
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  const server = await open("invite-and-join")
  await signIn(page)
  await settings(page).click()
  await tab(page, "Appearance").click()
  await page.getByRole("radio", { name: "Ember" }).click()
  const turn = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--turn").trim())
  const ember = await turn()
  expect(ember).not.toBe("#9982ff")
  // Before the app itself has even arrived.
  await page.route("**/assets/*.js", (r) => r.abort())
  await page.reload()
  expect(await turn()).toBe(ember)
  await page.unroute("**/assets/*.js")
  await page.reload()

    await signOut(page)
  await expect(page.getByRole("heading", { name: "Who’s here?" })).toBeVisible()
  expect(await turn()).not.toBe(ember)
  await page.goto(`${server.url}/join#code-1`)
  await secret(page, "Choose a password").fill("Ben's own password")
  await button(page, "Join").click()
  await expect(page.getByRole("heading", { name: "What’s on your mind, Ben?" })).toBeVisible()
  expect(await turn()).not.toBe(ember)
})

test("a theme that someone sent is on once it is pasted whole", { tag: "@app.colors" }, async ({ page, open }) => {
  await open("sign-in", { ...inside, path: "/settings/look" })
  await page.getByText("Share this theme").click()
  await page.getByLabel("Theme as text").fill('{"background":"#101010","yourTurn":"#ff0000"}')
  await expect(page.getByText("isn’t a complete theme yet")).toBeVisible()
  await expect(page.getByRole("radio", { name: "Fenir" })).toBeChecked()
  await page.getByLabel("Theme as text").fill('{"background":"#101010","yourTurn":"#ff8800","working":"#00aaff","corners":"round"}')
  await expect(page.getByText("That works.")).toBeVisible()
  await expect(page.getByRole("radio", { name: "Your own" })).toBeChecked()
  await expect(page.getByRole("radio", { name: "Round" })).toBeChecked()
})
