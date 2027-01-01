// A household as it really runs: the server as a process of its own with its own data, the built web app
// in a browser of its own for each person, and clients that know nothing but packages/protocol.
import assert from "node:assert/strict"
import { spawn, type ChildProcess } from "node:child_process"
import { once } from "node:events"
import { randomUUID } from "node:crypto"
import path from "node:path"
import type { TestContext } from "node:test"
import { chromium, devices, expect, type Browser, type Page } from "@playwright/test"
import { apply, emptyState, loaded, parseMessage, parseMessages, readUpdates, type AppState, type Message, type Update } from "@fenir/protocol"
import { openChats } from "../packages/server/src/chats.ts"
import { openServer, type Server } from "../packages/server/src/storage.ts"
import { folder, kill, until } from "../packages/runner/test/helpers.ts"

export { expect, type Page }

/** `more`: what else the server is started with. */
export const house = (t: TestContext, ...more: string[]) => houseWith(t, path.join(import.meta.dirname, "..", "packages", "server", "src", "main.ts"), ...more)
/** `main`: another file that starts the server, and takes the same. */
export async function houseWith(t: TestContext, main: string, ...more: string[]) {
  const dir = folder(t)
  let p: ChildProcess | undefined, port = 0, code = "", log = "", browser: Promise<Browser> | undefined
  let whole: Promise<Browser> | undefined
  const packages = path.join(import.meta.dirname, "..", "packages")
  const h = {
    dir,
    /** Whether the server may use a runner on its own computer, from its next start on. */
    runner: false,
    /** All that the server printed. */
    log: () => log,
    get base() { return `http://127.0.0.1:${port}` },
    /** On the same port each time, so clients find it again. */
    async start(): Promise<void> {
      let out = ""
      const mine = p = spawn(process.execPath, [main, "serve", "--dir", dir, "--port", String(port), "--no-downloads", ...(h.runner ? [] : ["--no-runner"]), "--web", path.join(packages, "web", "dist"), ...more], { stdio: ["ignore", "pipe", "pipe"] })
      for (const s of [mine.stdout, mine.stderr]) s.on("data", (d) => { out += d; log += d })
      await until("the server", () => { assert.equal(mine.exitCode, null, out); return /Listening on \S+\s/.test(out) })
      port = Number(/Listening on http:\S+:(\d+)/.exec(out)![1])
      code = /code: (\S+)/.exec(out)?.[1] ?? code
    },
    setUpCode: () => code,
    /** A browser that shares nothing with the others. */
    async browser(kind: "computer" | "phone" = "computer", o: { notifications?: boolean } = {}): Promise<Page> {
      // One for all, also when several ask at once. The small one that tests use otherwise shows no notifications.
      const one = o.notifications ? whole ??= chromium.launch({ channel: "chromium" }) : browser ??= chromium.launch()
      const context = await (await one).newContext(kind === "phone" ? devices["Pixel 7"] : { viewport: { width: 1280, height: 800 } })
      context.setDefaultTimeout(10_000)
      return context.newPage()
    },
    /** The same, with someone who is there already signed in on it. */
    async enter(name: string, kind: "computer" | "phone" = "computer"): Promise<Page> {
      const page = await h.browser(kind)
      await page.goto(h.base)
      await page.getByLabel("Name").fill(name)
      await page.getByLabel("Password", { exact: true }).fill(`${name}'s own password`)
      await page.getByRole("button", { name: "Sign in", exact: true }).click()
      await home(page, name)
      return page
    },
    kill: async () => { if (p && p.exitCode === null && p.signalCode === null) await kill(p) },
    /** As a computer that shuts down does. Gives how it ended. */
    async stop(): Promise<number | null> { const ended = once(p!, "exit"); p!.kill("SIGTERM"); return (await ended)[0] },
    /** What no app can do, done with the server's own code while the server is off. */
    async inside(f: (server: Server) => void): Promise<void> {
      await h.kill()
      const server = openServer(dir)
      try { f(server) } finally { server.close() }
      await h.start()
    },
    /** One more bot of a person's. */
    bot: (person: string, name: string): Promise<void> => h.inside((server) => { openChats(server).makeBot(server.access(person, server.personalSpace(person)), randomUUID(), { name }) }),
    /** Sets Fenir up as its owner. */
    async owner(name: string): Promise<Client> {
      const c = client(() => h.base)
      c.secret = (await c.ok("POST", "/v1/set-up", { code, name, password: `${name}'s own password`, device: "A script", keep: "secret" })).secret
      return c
    },
    /** Another device of someone who is there already. */
    async device(name: string): Promise<Client> {
      const c = client(() => h.base)
      c.secret = (await c.ok("POST", "/v1/sign-in", { name, password: `${name}'s own password`, device: "Another script", keep: "secret" })).secret
      return c
    },
    async join(by: Client, name: string, role: "member" | "guest" = "member"): Promise<Client> {
      const invite = await by.ok("POST", "/v1/invites", { name, role }), c = client(() => h.base)
      c.secret = (await c.ok("POST", "/v1/join", { code: invite.code, password: `${name}'s own password`, device: "A script", keep: "secret" })).secret
      return c
    },
  }
  t.after(async () => { for (const b of [browser, whole]) await (await b?.catch(() => undefined))?.close(); await h.kill() })
  await h.start()
  return h
}

/** An app that isn't a browser. It keeps up from `listen` on, and connects again by itself with its place. */
function client(base: () => string) {
  let place: string | undefined
  const c = {
    secret: "", state: emptyState as AppState, got: [] as Update[],
    async call(method: string, at: string, body?: unknown): Promise<{ status: number; body: any }> {
      const res = await fetch(base() + at, { method, headers: { connection: "close", ...(c.secret ? { authorization: `Bearer ${c.secret}` } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
      return { status: res.status, body: await res.json() }
    },
    async ok(method: string, at: string, body?: unknown): Promise<any> {
      const r = await c.call(method, at, body)
      assert.equal(r.status, 200, `${method} ${at}: ${JSON.stringify(r.body)}`)
      return r.body
    },
    async listen(t: TestContext): Promise<void> {
      const stop = new AbortController()
      const over = (async () => {
        while (!stop.signal.aborted) {
          try {
            const res = await fetch(`${base()}/v1/updates${place === undefined ? "" : `?after=${encodeURIComponent(place)}`}`, { headers: { authorization: `Bearer ${c.secret}` }, signal: stop.signal })
            for await (const u of readUpdates(res.body!)) {
              c.state = apply(c.state, u.update)
              place = u.place ?? place
              c.got.push(u.update)
            }
          } catch { /* the server went away, or the test is over */ }
          if (!stop.signal.aborted) await new Promise((r) => setTimeout(r, 100))
        }
      })()
      t.after(() => { stop.abort(); return over })
      await until("the updates", () => place !== undefined)
    },
    /** Shows what it sent at once, as an app does. */
    async say(chat: string, text: string, more: object = {}): Promise<void> {
      const { message } = await c.ok("POST", `/v1/chats/${chat}/messages`, { id: randomUUID(), text, ...more })
      c.state = apply(c.state, { kind: "message", message: parseMessage(message) })
    },
    /** What it shows as the last message of a chat, once nothing is being written there. */
    async answered(chat: string): Promise<Extract<Message, { from: "model" }>> {
      let last: Message | undefined
      await until("the answer", () => { last = c.state.messages[chat]?.at(-1); return last?.from === "model" && last.state !== "writing" })
      // What it kept up with is what the server has.
      const all = parseMessages(await c.ok("GET", `/v1/chats/${chat}/messages`))
      assert.deepEqual(c.state.messages[chat], loaded(emptyState, chat, all).messages[chat])
      return last as Extract<Message, { from: "model" }>
    },
  }
  return c
}
export type Client = ReturnType<typeof client>

/** Asks the server as the person who is signed in on this page. */
export const asked = (page: Page, method: string, where: string, body?: unknown): Promise<{ status: number; answer: any }> =>
  page.evaluate(async ([method, where, body]) => {
    const res = await fetch(where, { method, ...(body === undefined ? {} : { body }) })
    return { status: res.status, answer: await res.json() }
  }, [method, where, body === undefined ? undefined : JSON.stringify(body)] as const)

export const home = (page: Page, name: string) => expect(page.getByRole("heading", { name: new RegExp(`^(What’s on your mind, ${name}\\?|Nothing needs you right now\\.|.+ needs? you\\.)$`) })).toBeVisible()
export const write = async (page: Page, text: string): Promise<void> => { await page.getByLabel("Message", { exact: true }).fill(text); await page.getByRole("button", { name: /^Send(:|$)/ }).click() }
export const answers = (page: Page) => page.getByRole("region", { name: "Chat" }).getByRole("article")
