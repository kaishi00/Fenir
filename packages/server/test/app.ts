// A server with the stand-in model, and apps that keep up with it as a real one does.
import type { Tasks } from "../src/tasks.ts"
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import type http from "node:http"
import type { AddressInfo } from "node:net"
import type { TestContext } from "node:test"
import type { Asker, Model, Provider } from "@fenir/engine"
import type { Tool } from "../src/answers.ts"
import type { Transport } from "../src/notices/send.ts"
import { apply, emptyState, loaded, parseBots, parseChats, parseMessages, readUpdates, type AppState, type Bot, type Message, type Update } from "@fenir/protocol"
import { folder, until } from "../../runner/test/helpers.ts"
import type { Options as AwayOptions } from "../src/away/open.ts"
import type { Options as TailscaleOptions } from "../src/away/tailscale.ts"
import { openChats } from "../src/chats.ts"
import type { Approvals } from "../src/approvals.ts"
import type { Long } from "../src/long/store.ts"
import type { Options as MeaningOptions } from "../src/memory/meaning.ts"
import type { OtherMemory } from "../src/memory/boundary.ts"
import type { Look } from "../src/events/store.ts"
import { openPeople, type People } from "../src/people.ts"
import { serve } from "../src/routes.ts"
import { openServer, type Access, type Db, type Role, type Server } from "../src/storage.ts"
import { signedIn } from "./session.ts"
import { standin } from "./standin.ts"

export const model = { account: "stand-in", model: "stand-in" }
export type Device = { person: string; space: string; session: string; secret: string }

/** `memory`: its bots have all of the server's own tools, and `tasks`: only those for tasks. `noticing`: they notice things by themselves, also as soon as there is another chat. Most tests are about something else, and count what a request holds. In those, a bot that remembers something was asked to in the message it answers, whatever that says. */
export async function app(t: TestContext, o: {
  small?: number
  hearing?: NonNullable<Parameters<typeof serve>[1]>["hearing"] & {}
  uncounted?: boolean
  thinks?: NonNullable<Parameters<typeof standin>[0]>["thinks"] & {}
  more?: Model[]
  slowMs?: number
  between?: () => Promise<void>
  looks?: NonNullable<Parameters<typeof standin>[0]>["looks"] & {}
  reads?: NonNullable<Parameters<typeof standin>[0]>["reads"] & {}
  notices?: NonNullable<Parameters<typeof standin>[0]>["notices"] & {}
  scopes?: NonNullable<Parameters<typeof standin>[0]>["scopes"] & {}
  readEveryMs?: number
  lookEveryMs?: number
  mostMissed?: number
  lookAgainMs?: number
  claude?: string[]
  providers?: Partial<Record<Provider, string>>
  tryAgainMs?: number[]
  lookUp?: Asker["lookUp"]
  lookUpEveryMs?: number
  transports?: Transport[]
  pushAt?: string[]
  relayAt?: string[]
  settleMs?: number
  againMs?: number
  jobsAgainMs?: number
  clockEveryMs?: number
  sweepEveryMs?: number
  free?: () => number
  now?: () => number
  tools?: Tool[] | ((long: Long, approvals: Approvals, own: Tool[], tasks: Tasks) => Tool[])
  memory?: boolean
  tasks?: boolean
  noticing?: boolean
  meaning?: MeaningOptions
  otherMemory?: (a: Access) => OtherMemory | undefined
  openAt?: { address: string; port: number }
  parallelAt?: string
  searchMs?: number
  atFirstMs?: number
  goneAfterMs?: number
  newestAgainMs?: number
  dir?: string
  away?: AwayOptions
  tailscale?: TailscaleOptions
  itself?: (req: http.IncomingMessage) => boolean
  look?: Look
  github?: string
  lookTriesMs?: number[]
} = {}) {
  const dir = o.dir ?? folder(t), ai = standin(o)
  let server!: Server, web!: http.Server, people!: People, base = ""
  const asked = (tools: Tool[]): Tool[] => (o.noticing ? tools : tools.map((x) => (x.name !== "remember" ? x : {
    ...x, run: (a, chat, input, signal, news, sees) => x.run(a, chat, { asked: server.space(a).prepare("SELECT text FROM messages WHERE chat = ? AND sender = 'person' ORDER BY created DESC LIMIT 1").get(chat)?.text, ...input }, signal, news, sees),
  })))
  async function start(): Promise<void> {
    server = openServer(dir)
    people = openPeople(server)
    web = serve(server, { people, standin: ai, hidden: () => false, github: "http://127.0.0.1:1", ...o, tools: (own, long, approvals, tasks) => [...(o.memory ? asked(own) : []), ...(typeof o.tools === "function" ? o.tools(long, approvals, own, tasks) : o.tools ?? []), ...(o.tasks && !o.memory ? own.filter((x) => x.name === "start_task" || x.name === "tasks") : [])] })
    web.listen(0, "127.0.0.1")
    await once(web, "listening")
    base = `http://127.0.0.1:${(web.address() as AddressInfo).port}`
  }
  async function stop(): Promise<void> {
    const closed = once(web, "close")
    web.close()
    web.closeAllConnections()
    await closed
    server.close()
  }
  await start()
  t.after(stop)

  async function call(d: Device | undefined, method: string, at: string, body?: unknown): Promise<{ status: number; body: any }> {
    const res = await fetch(base + at, { method, headers: { connection: "close", ...(d ? { authorization: `Bearer ${d.secret}` } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    return { status: res.status, body: await res.json() }
  }
  async function ok(d: Device, method: string, at: string, body?: unknown): Promise<any> {
    const r = await call(d, method, at, body)
    assert.equal(r.status, 200, `${method} ${at}: ${JSON.stringify(r.body)}`)
    return r.body
  }
  const device = (person: string): Device => {
    const { id, secret } = signedIn(server, person)
    return { person, space: server.personalSpace(person), session: id, secret }
  }

  const self = {
    dir, ai, call, ok, device, start, stop,
    get server() { return server },
    /** The database of a person's own space. */
    db: (d: Device): Db => server.space(server.access(d.person, d.space)),
    get people() { return people },
    get base() { return base },
    person(name: string, role: Role = "member"): Device {
      const d = device(server.addPerson(name, role))
      if (!o.noticing) openChats(server).open(server.access(d.person, d.space)).prepare("UPDATE bots SET notices = 0").run()
      return d
    },
    /** Another bot of theirs, with the stand-in as its model. */
    bot: (d: Device, name: string): Bot => { return openChats(server).makeBot(server.access(d.person, d.space), randomUUID(), { name, model, notices: o.noticing ?? false }) },
    bots: async (d: Device): Promise<Bot[]> => parseBots(await ok(d, "GET", "/v1/bots")),
    /** A new session that uses a ChatGPT plan, which they are signed in to. Its answers come from openai.ts. */
    async planChat(d: Device): Promise<string> {
      const sealed = server.secrets.seal(JSON.stringify({ type: "oauth", access: "access-secret", refresh: "refresh-secret", expires: Date.now() + 1e9, clientId: "c" }), `sign-in/${d.space}/openai`)
      server.space(server.access(d.person, d.space)).prepare("INSERT INTO sign_ins (provider, sealed) VALUES ('openai', ?)").run(sealed)
      const chat = await self.chat(d)
      await ok(d, "PATCH", `/v1/chats/${chat}`, { model: { account: "chatgpt", model: "gpt-5.4" } })
      return chat
    },
    /** A new session, with their first bot unless another is named. */
    async chat(d: Device, bot?: string): Promise<string> { return (await ok(d, "POST", "/v1/chats", { id: randomUUID(), bot: bot ?? (await self.bots(d))[0]!.id, model })).chat.id },
    send: (d: Device, chat: string, text: string, id: string = randomUUID()): Promise<any> => ok(d, "POST", `/v1/chats/${chat}/messages`, { id, text }),
    messages: async (d: Device, chat: string): Promise<Message[]> => parseMessages(await ok(d, "GET", `/v1/chats/${chat}/messages`)),
    /** Waits until nothing in the chat is being written, and gives its last message. */
    async answered(d: Device, chat: string): Promise<Extract<Message, { from: "model" }>> {
      let last: Message | undefined
      await until("the answer", async () => { last = (await self.messages(d, chat)).at(-1); return last?.from === "model" && last.state !== "writing" })
      return last as Extract<Message, { from: "model" }>
    },
    /** The same for one whose model can't be asked: once it says why, it is stopped if it waits to ask again. */
    async troubled(d: Device, chat: string): Promise<Extract<Message, { from: "model" }>> {
      let last: Message | undefined
      await until("the problem", async () => { last = (await self.messages(d, chat)).at(-1); return last?.from === "model" && (last.state !== "writing" || last.problem !== undefined) })
      const m = last as Extract<Message, { from: "model" }>
      return m.state !== "writing" ? m : { ...(await ok(d, "POST", `/v1/chats/${chat}/stop`, { message: m.id })).message, problem: m.problem }
    },
    /** All that a newly opened app shows. */
    async fresh(d: Device): Promise<AppState> {
      let s = emptyState
      for (const bot of await self.bots(d)) s = apply(s, { kind: "bot", bot })
      for (const chat of parseChats(await ok(d, "GET", "/v1/chats"))) {
        s = apply(s, { kind: "chat", chat })
        s = loaded(s, chat.id, await self.messages(d, chat.id))
      }
      return s
    },
    follow: (d: Device, o: { after?: string; state?: AppState; seen?: (u: Update) => void } = {}) => follow(base, d, o),
  }
  return self
}
export type App = Awaited<ReturnType<typeof app>>

/** One connection of an app. It keeps its state and its place, for the next one. */
export function follow(base: string, d: Device, o: { after?: string; state?: AppState; seen?: (u: Update) => void } = {}) {
  const stop = new AbortController()
  const f = {
    state: o.state ?? emptyState, place: o.after, got: [] as Update[], status: 0, open: true,
    cut: () => { stop.abort(); return f.over },
    over: Promise.resolve(),
    has: (kind: Update["kind"]) => until(kind, () => {
      if (f.got.some((u) => u.kind === kind)) return true
      assert.ok(f.open, `the connection ended without: ${kind}`)
      return false
    }),
  }
  f.over = (async () => {
    try {
      const res = await fetch(`${base}/v1/updates${o.after === undefined ? "" : `?after=${encodeURIComponent(o.after)}`}`, { headers: { authorization: `Bearer ${d.secret}` }, signal: stop.signal })
      f.status = res.status
      if (res.ok) for await (const { place, update } of readUpdates(res.body!)) {
        if (stop.signal.aborted) break
        f.state = apply(f.state, update)
        if (place !== undefined) f.place = place
        f.got.push(update)
        o.seen?.(update)
      }
    } catch { /* cut off, by the test or the server */ }
    f.open = false
  })()
  return f
}

/** As after a crash or a power cut, and started again: nothing says that it was stopped on purpose. */
export async function crash(a: App, d: Device): Promise<void> {
  await a.stop()
  const server = openServer(a.dir)
  server.space(server.access(d.person, d.space)).exec("UPDATE starts SET ended = NULL")
  server.close()
  await a.start()
}
