// Plays each scenario against a real server with the stand-in model, and says
// what one browser asked and got.
//   node contract/record.ts     writes recordings/ again
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import fs from "node:fs"
import type { AddressInfo } from "node:net"
import os from "node:os"
import path from "node:path"
import { apply, emptyState, loaded, parseBots, parseChats, parseMessages, readUpdates, type AppState, type Bot, type Update } from "@fenir/protocol"
import { provider } from "../e2e/provider.ts"
import { openChats } from "../packages/server/src/chats.ts"
import { openPeople } from "../packages/server/src/people.ts"
import type { Tool } from "../packages/server/src/answers.ts"
import { serve } from "../packages/server/src/routes.ts"
import { openServer } from "../packages/server/src/storage.ts"
import { services } from "../packages/server/test/search-services.ts"
import { jpeg } from "../packages/server/test/made.ts"
import { standin, summary } from "../packages/server/test/standin.ts"
import type { Recording, Step } from "./recording.ts"

export const folder = path.join(import.meta.dirname, "recordings")
/** As it is saved. */
export const written = (r: Recording) => `${JSON.stringify(r, null, 1)}\n`

const model = { account: "stand-in", model: "stand-in" }
const password = (name: string) => `${name}'s own password`
type Arrived = Extract<Step, { updates: unknown }>["updates"][number]

/** A made-up tool, which finds the text it is asked for. */
const lookUp: Tool = {
  name: "look_up", description: "Looks something up.", input: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
  run: async (_, __, { text }) => ({ text: `The note says: ${text}.`, did: { kind: "searched" } }),
}

/** `can`: the tools of Fenir that the models get. */
async function house(dir: string, can: string[]) {
  // The clock stands still, and moves on a minute with each thing the client does.
  const clock = { now: Date.UTC(2026, 0, 5, 9) }, now = () => clock.now
  /** Slow answers that wait for `more` before their next piece. */
  const pieces: (() => void)[] = []
  /** Whoever asks for a summary, until `summarize`. */
  const summaries: ((text: string) => void)[] = []
  const ai = standin({ small: 4140, between: () => new Promise((go) => pieces.push(go)), reads: () => new Promise((go) => summaries.push(go)) })
  const server = openServer(dir), people = openPeople(server, now), home = await provider({ key: "a-key-of-the-home-server" })
  // What is searched with, and one site.
  const ends: (() => void)[] = [], internet = await services({ after: (f: () => void) => { ends.push(f) } }), site = "http://garden.example"
  internet.page = "<title>Beans in the garden</title><h1>Beans</h1><p>Sow them from the middle of May."
  server.changeSetting("memory-for-reading", String(4 * 2 ** 30)) // otherwise it goes by the computer
  // Nothing here is open to anyone, and every relay answers.
  const away = { relay: "https://relay.fenir.example/", bind: async ({ relay }: { relay: string | null }) => ({ key: "5e".repeat(32), at: () => ["203.0.113.7:45203", "192.168.1.20:45203"], up: () => relay !== null, close: async () => {} }), home: async () => ["http://192.168.1.20:8420"] }
  const web = serve(server, { people, away, standin: ai, now, lookEveryMs: 200, clockEveryMs: 20, mostMissed: 12, parallelAt: internet.parallelAt, openAt: { address: "127.0.0.1", port: Number(new URL(internet.base).port) }, providers: home.providers, tryAgainMs: [1000], tools: (own) => [lookUp, ...own.filter((t) => can.includes(t.name))] })
  web.listen(0, "127.0.0.1")
  await once(web, "listening")
  const base = `http://127.0.0.1:${(web.address() as AddressInfo).port}`

  // Everything that is different each time gets a name in the order it turns up.
  const names = new Map<string, string>(), counts = new Map<string, number>()
  function name(value: string, kind: string): string {
    if (!names.has(value)) {
      counts.set(kind, (counts.get(kind) ?? 0) + 1)
      names.set(value, `${kind}-${counts.get(kind)}`)
    }
    return names.get(value)!
  }
  const isId = (x: string) => /^[0-9a-f]{8}-[0-9a-f-]{27}$/.test(x)
  const single: Record<string, string> = { bots: "bot", chats: "chat", tasks: "chat", schedules: "schedule", messages: "message", waiting: "message", people: "person", invites: "invite", devices: "session", accounts: "account", files: "file", versions: "file", skills: "skill" }
  /** `kind`: what the thing around it is. */
  function tidy(x: unknown, kind: string, key = ""): unknown {
    if (Array.isArray(x)) return x.map((y) => tidy(y, single[key] ?? key, key))
    if (typeof x === "object" && x !== null) return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, tidy(v, typeof v === "object" ? (single[k] ?? k) : kind, k)]))
    if (typeof x !== "string") return x
    if (/\bm-[0-9a-f]{8}\b/.test(x)) return x.replace(/\bm-[0-9a-f]{8}\b/g, "m-1a2b3c4d")
    if (/\bf-[0-9a-f]{8}\b/.test(x)) return x.replace(/\bf-[0-9a-f]{8}\b/g, "f-1a2b3c4d")
    if (x.includes(internet.base)) return x.replaceAll(internet.base, site)
    if (x === new URL(internet.base).host) return new URL(site).host
    if (x.startsWith(home.address)) return x.replace(home.address, "http://homeserver:11434/v1")
    if (key === "code" && x !== "WRONG-CODE") return name(x, "code")
    return isId(x) ? name(x, key === "id" ? kind : key) : x
  }
  const tidyPath = (at: string) => at.split(/([/?=&])/).map((part) => names.get(part) ?? part).join("")

  /** One browser. What it asks and gets goes into `steps`. */
  function browser(steps?: Step[]) {
    let cookie = "", stop: AbortController | undefined
    let got: Arrived[] = [], place: string | undefined, over = Promise.resolve(), connect: { after?: string } | undefined
    async function ask(method: string, at: string, body?: unknown): Promise<any> {
      clock.now += 60_000
      const res = await fetch(base + at, {
        method, headers: { connection: "close", origin: base, ...(cookie ? { cookie } : {}) }, ...(body === undefined ? {} : { body: Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body) }),
      })
      const set = res.headers.get("set-cookie")
      if (set) cookie = set.split(";")[0]!
      const answer = await res.json() as any
      if (method === "DELETE" && at === "/v1/sign-in" && res.ok) place = undefined // it was of whoever left
      // What is made gets its name from where it is made.
      const kind = at.includes("/memory") ? "memory" : single[at.split("/").at(-1)!.split("?")[0]!] ?? ""
      steps?.push({ ask: { method, path: tidyPath(at), ...(body === undefined || Buffer.isBuffer(body) ? {} : { body: tidy(body, kind) }) }, status: res.status, answer: tidy(answer, kind) })
      return answer
    }
    return {
      ask,
      /** Opens the updates, from where it was if it had been connected. */
      async connect(): Promise<void> {
        stop = new AbortController()
        connect = place === undefined ? {} : { after: tidyPath(place) }
        const res = await fetch(`${base}/v1/updates${place === undefined ? "" : `?after=${encodeURIComponent(place)}`}`, { headers: { cookie }, signal: stop.signal })
        const { signal } = stop
        over = (async () => {
          try {
            for await (const u of readUpdates(res.body!)) {
              if (signal.aborted) return
              place = u.place ?? place
              got.push({ ...(u.place === undefined ? {} : { place: name(u.place, "place") }), update: tidy(u.update, "") as Update })
            }
          } catch { /* cut off, by itself or by the server */ }
        })()
      },
      async cut(): Promise<void> { stop?.abort(); await over },
      /** Waits until `last` has found so many, which have to be all there are. */
      async updates(last: (u: Update) => boolean, times = 1): Promise<void> {
        for (const end = Date.now() + 30_000; got.filter((u) => last(u.update)).length < times;) {
          if (Date.now() > end) throw new Error(`Waited too long after ${JSON.stringify(steps?.at(-1))}: ${JSON.stringify(got)}`)
          await new Promise((r) => setTimeout(r, 5))
        }
        steps?.push({ ...(connect ? { connect } : {}), updates: got })
        got = []
        connect = undefined
      },
      get left() { return got.length },
      /** What a client that opens now shows, in the recording's words. None of it is recorded. */
      async fresh(): Promise<AppState> {
        const get = async (at: string) => (await fetch(base + at, { headers: { connection: "close", cookie } })).json()
        let state = emptyState
        if (!people.check(cookie.split("=")[1] ?? "")) return state
        for (const bot of parseBots(tidy(await get("/v1/bots"), ""))) state = apply(state, { kind: "bot", bot })
        const chats = { chats: [...(await get("/v1/chats")).chats, ...(await get("/v1/tasks")).tasks] }
        for (const chat of parseChats(tidy(chats, ""))) state = apply(state, { kind: "chat", chat })
        for (const { id } of parseChats(chats)) state = loaded(state, name(id, "chat"), parseMessages(tidy(await get(`/v1/chats/${id}/messages`), "")))
        return state
      },
    }
  }
  return {
    server, people, browser, clock, internet, ai,
    /** A model service of their own. */
    home,
    /** Lets so many minutes go by. */
    pass(minutes: number): void { clock.now += minutes * 60_000 },
    /** Another bot of a person's. Apps can't make one yet. */
    addBot: (person: string, name: string) => { openChats(server, now).makeBot(server.access(person, server.personalSpace(person)), randomUUID(), { name }) },
    /** Lets the slow answer go on by so many pieces. */
    async more(n: number): Promise<void> {
      for (let i = 0; i < n; i++) {
        while (!pieces.length) await new Promise((r) => setTimeout(r, 1))
        pieces.shift()!()
      }
    },
    /** The summary that is being made is ready. */
    async summarize(facts: string): Promise<void> {
      while (!summaries.length) await new Promise((r) => setTimeout(r, 1))
      summaries.shift()!(summary({ facts }))
    },
    async close(): Promise<void> {
      web.closeAllConnections()
      const closed = once(web, "close")
      web.close()
      await closed
      server.close()
      for (const end of ends) end()
      await home.close()
    },
  }
}
type House = Awaited<ReturnType<typeof house>>
type Browser = ReturnType<House["browser"]>

const by = (name: string, device = "Browser") => ({ name, password: password(name), device, keep: "cookie" })
const done = (u: Update) => u.kind === "message" && u.message.from === "model" && u.message.state !== "writing"
const kind = (k: Update["kind"]) => (u: Update) => u.kind === k
const changed = (what: string) => (u: Update) => u.kind === "changed" && u.what === what

/** Ana lives here, and is signed in on the recorded browser. Gives her bots: Fenir, and `more`. */
async function home(h: House, ana: Browser, ...more: string[]): Promise<Bot[]> {
  const { session } = await h.people.setUp(h.people.setUpCode()!, "Ana", password("Ana"), "Ana's PC")
  for (const name of more) h.addBot(session.person, name)
  await ana.ask("POST", "/v1/sign-in", by("Ana"))
  await ana.ask("GET", "/v1/me")
  return opened(ana)
}
/** What an app asks for when it opens. */
async function opened(b: Browser, how: "start" | "far-behind" = "start"): Promise<Bot[]> {
  await b.connect()
  await b.updates(how === "start" ? kind(how) : changed("models")) // which comes last
  const { bots } = await b.ask("GET", "/v1/bots")
  await b.ask("GET", "/v1/chats")
  return bots
}
/** A new session, with the stand-in as its own model. */
async function chat(b: Browser, bot: Bot): Promise<string> {
  const id = randomUUID()
  await b.ask("POST", "/v1/chats", { id, bot: bot.id, model })
  await b.updates(kind("chat"))
  return `/v1/chats/${id}`
}
const say = (b: Browser, at: string, text: string) => b.ask("POST", `${at}/messages`, { id: randomUUID(), text })
const long = "Once there was a wolf who counted to ten, slowly: é, 😀, three."

const scenarios: Record<string, (h: House, ana: Browser) => Promise<void>> = {
  "set-up": async (h, ana) => {
    await ana.ask("GET", "/v1/house")
    await ana.ask("GET", "/v1/me")
    await ana.ask("POST", "/v1/set-up", { ...by("Ana"), code: "WRONG-CODE" })
    await ana.ask("POST", "/v1/set-up", { ...by("Ana"), password: "short", code: h.people.setUpCode() })
    await ana.ask("POST", "/v1/set-up", { ...by("Ana"), code: h.people.setUpCode() })
    await ana.ask("GET", "/v1/house")
    await ana.ask("GET", "/v1/me")
    await ana.ask("GET", "/v1/web")
    await ana.ask("PUT", "/v1/web", { on: true })
    await opened(ana)
    await ana.ask("GET", "/v1/people")
  },
  "sign-in": async (h, ana) => {
    const { secret } = await h.people.setUp(h.people.setUpCode()!, "Ana", password("Ana"), "Ana's PC")
    const other = h.people.check(secret)!.id
    await ana.ask("GET", "/v1/house")
    await ana.ask("GET", "/v1/me")
    for (let i = 0; i < 5; i++) { await ana.ask("POST", "/v1/sign-in", { ...by("Ana"), password: "not the password" }); h.clock.now -= 60_000 }
    await ana.ask("POST", "/v1/sign-in", by("Ana"))
    await ana.ask("POST", "/v1/sign-in", by("Ana"))
    await ana.ask("GET", "/v1/me")
    await ana.ask("GET", "/v1/devices")
    await ana.ask("DELETE", `/v1/devices/${other}`)
    await ana.ask("PUT", "/v1/me/password", { now: "not the password", next: "a new password" })
    await ana.ask("PUT", "/v1/me/password", { now: password("Ana"), next: "a new password" })
    await ana.ask("GET", "/v1/devices")
    await ana.ask("DELETE", "/v1/sign-in")
    await ana.ask("GET", "/v1/me")
  },
  "invite-and-join": async (h, ana) => {
    await home(h, ana)
    const ben = await ana.ask("POST", "/v1/invites", { name: "Ben", role: "member" }), cleo = await ana.ask("POST", "/v1/invites", { name: "Cleo", role: "guest" })
    const dan = await ana.ask("POST", "/v1/invites", { name: "Dan", role: "guest" })
    await ana.ask("POST", "/v1/invites", { name: "ben", role: "guest" })
    await ana.ask("DELETE", `/v1/invites/${dan.id}`)
    await ana.ask("GET", "/v1/invites")
    // Cleo opens the link somewhere else, and Ben on the browser that Ana used.
    const { name: _, ...who } = by("Cleo")
    await h.browser().ask("POST", "/v1/join", { ...who, code: cleo.code })
    await ana.updates(changed("people"))
    await ana.ask("GET", "/v1/people")
    await ana.ask("GET", "/v1/invites")
    await ana.ask("DELETE", "/v1/sign-in")
    await ana.cut()
    const { name: __, ...his } = by("Ben")
    await ana.ask("POST", "/v1/join/look", { code: dan.code })
    await ana.ask("POST", "/v1/join", { ...his, code: dan.code })
    await ana.ask("POST", "/v1/join/look", { code: ben.code })
    await ana.ask("POST", "/v1/join", { ...his, code: ben.code })
    await ana.ask("GET", "/v1/me")
    await opened(ana)
    await ana.ask("GET", "/v1/invites")
    await ana.ask("POST", "/v1/join", { ...his, code: ben.code })
  },
  // How Fenir is reached from outside, and an invitation that a phone scans.
  away: async (h, ana) => {
    await home(h, ana)
    await ana.ask("GET", "/v1/away")
    const change = async (body: object) => { await ana.ask("PUT", "/v1/away", body); await ana.ask("GET", "/v1/away") }
    await change({ way: "fenir" })
    await change({ way: "relay", relay: "relay.example.com" })
    await change({ way: "relay", relay: "https://relay.example.com" })
    await ana.ask("GET", "/v1/people")
    await ana.ask("GET", "/v1/invites")
    await ana.ask("POST", "/v1/invites", { name: "Ben", role: "member" })
    await ana.ask("GET", "/v1/invites")
    await change({ way: "address", address: "https://fenir.example.com" })
    await change({ way: "straight" })
    await change({ way: "home" })
    await ana.updates(changed("away"))
  },
  // Going on with a bot's Bot Chat, and starting sessions with it, for two bots.
  "bots": async (h, ana) => {
    const bots = await home(h, ana, "Kiko"), [fenir, kiko] = bots as [Bot, Bot]
    await ana.ask("POST", `/v1/chats/${fenir.chat}/messages`, { id: randomUUID(), text: "say Not yet" }) // it has no model
    for (const b of bots) {
      await ana.ask("PATCH", `/v1/bots/${b.id}`, { model })
      await ana.updates(kind("bot"))
    }
    for (const b of bots) {
      await say(ana, `/v1/chats/${b.chat}`, `say This is ${b.name}'s Bot Chat`)
      await ana.updates(done)
      const id = randomUUID()
      await ana.ask("POST", "/v1/chats", { id, bot: b.id })
      await ana.updates(kind("chat"))
      await say(ana, `/v1/chats/${id}`, `say This is a session with ${b.name}`)
      await ana.updates(done)
    }
    await say(ana, `/v1/chats/${fenir.chat}`, "say The Bot Chat goes on")
    await ana.updates(done)
    await ana.ask("PATCH", `/v1/bots/${kiko.id}`, { model: { ...model, model: "stand-in-2" } })
    await ana.updates(kind("bot"))
    await say(ana, `/v1/chats/${kiko.chat}`, "say With another model")
    await ana.updates(done)
    await ana.ask("DELETE", `/v1/chats/${kiko.chat}`)
    await ana.ask("GET", "/v1/bots")
    await ana.ask("GET", "/v1/chats")
  },
  // A bot of her own: made, changed on two devices, and deleted. One is refused.
  "own-bots": async (h, ana) => {
    const [fenir] = await home(h, ana) as [Bot], id = randomUUID(), at = `/v1/bots/${id}`, told = () => ana.updates(kind("bot"))
    await ana.ask("PATCH", `/v1/bots/${fenir.id}`, { model })
    await told()
    await ana.ask("POST", "/v1/bots", { id, name: "" })
    const { bot } = await ana.ask("POST", "/v1/bots", { id, name: "Kiko", personality: "You are a fox.", instructions: "Help with the garden.", face: { shape: "frog", color: null }, model })
    await ana.updates(kind("chat")) // its Bot Chat, right after it
    await say(ana, `/v1/chats/${bot.chat}`, "say Hello from Kiko")
    await ana.updates(done)
    await ana.ask("PATCH", at, { instructions: "Help with the garden and the bees.", was: { instructions: "Help with the garden." } })
    await told()
    await ana.ask("PATCH", at, { name: "Kiki" })
    await told()
    await ana.ask("PATCH", at, { instructions: "Help with the pond.", was: { instructions: "Help with the garden." } })
    await ana.ask("GET", `${at}/versions`)
    await ana.ask("PATCH", at, { face: { shape: "ghost", color: null } })
    await told()
    await ana.ask("PATCH", at, { notices: false })
    await told()
    await ana.ask("DELETE", at, { name: "Kiko" })
    await ana.ask("DELETE", at, { name: "Kiki" })
    await ana.updates(kind("bot-gone"))
    await ana.ask("DELETE", `/v1/bots/${fenir.id}`, { name: "Fenir" })
    await ana.ask("GET", "/v1/bots")
    await ana.ask("GET", "/v1/chats")
  },
  // What she wrote about herself, and what her bot suggests: added, changed first, turned down, and one whose line is gone.
  "profile": async (h, ana) => {
    const [fenir] = await home(h, ana) as [Bot], one = await chat(ana, fenir), put = (text: string, was?: string) => ana.ask("PUT", "/v1/profile", { text, ...(was === undefined ? {} : { was }) })
    const suggest = async (wish: object): Promise<string> => {
      await say(ana, one, `use suggest_change 1 ${JSON.stringify(wish)}`)
      await ana.updates(done)
      return `/v1/suggestions/${(await ana.ask("GET", `${one}/messages`)).messages.at(-1).did[0].id}`
    }
    await ana.ask("GET", "/v1/profile")
    await put("- I live in Lyon.\n- I teach maths.", "")
    await ana.updates(changed("profile"))
    await put("Something else", "")
    const tea = await suggest({ to: "profile", line: "I drink tea." })
    await ana.ask("POST", tea, { add: true, line: "I drink green tea." })
    await ana.updates(changed("profile"))
    await ana.ask("POST", tea, { add: false })
    const short = await suggest({ to: "personality", line: "Keep answers to a few sentences.", replaces: "Start with the answer. Keep it short, and go deeper when they ask or when it matters." })
    await ana.ask("POST", short, { add: true })
    await ana.updates(kind("message"))
    const no = await suggest({ to: "personality", line: "Use emoji." })
    await ana.ask("POST", no, { add: false })
    await ana.updates(kind("message"))
    const move = await suggest({ to: "profile", line: "I live in Boston.", replaces: "I live in Lyon." })
    await put("- I teach maths.")
    await ana.updates(changed("profile"))
    await ana.ask("POST", move, { add: true })
    await ana.ask("POST", move, { add: true, anew: true })
    await ana.updates(changed("profile"))
    await ana.ask("GET", "/v1/profile/versions")
    await ana.ask("GET", `${one}/messages`)
  },
  // One that she writes, one that she imports, and what her bot does with them: uses, saves, and asks about, since it had read the imported one.
  "skills": async (h, ana) => {
    const [fenir, kiki] = await home(h, ana, "Kiki") as [Bot, Bot], told = changed("skills"), data = (t: string) => Buffer.from(t).toString("base64")
    await ana.ask("GET", "/v1/skills")
    const { skill: trip } = await ana.ask("POST", "/v1/skills", { id: randomUUID(), name: "Trip plan", description: "Plans a trip day by day. Use it when we want to go somewhere.", instructions: "1. Ask for the days and who comes along.\n2. End with a table, one row a day.", bots: [fenir.id] })
    await ana.updates(told)
    await ana.ask("GET", "/v1/skills")
    const files = [["report/SKILL.md", "---\nname: weekly-report\ndescription: Puts a week’s numbers into a report. Use it when someone asks for the week.\nlicense: MIT\nallowed-tools: Bash Read\n---\n\n# Weekly report\n\nRead `references/layout.md`, then write the report.\n"], ["report/references/layout.md", "Totals first, then one line a day.\n"], ["report/scripts/sum.py", "print(sum([1, 2]))\n"]].map(([path, t]) => ({ path: path!, data: data(t!) }))
    await ana.ask("POST", "/v1/skills/look", { files })
    const { skill: report } = await ana.ask("POST", "/v1/skills", { files, id: randomUUID(), bots: [fenir.id] })
    await ana.updates(told)
    await ana.ask("GET", "/v1/skills")
    const its = `/v1/skills/${trip.id}`, others = `/v1/skills/${report.id}`
    await ana.ask("GET", its)
    await ana.ask("GET", others)
    await ana.ask("GET", `${others}/file?path=references%2Flayout.md`)
    await ana.ask("PATCH", others, { bots: [fenir.id, kiki.id] })
    await ana.updates(told)
    await ana.ask("GET", "/v1/skills")
    await ana.ask("PATCH", its, { pinned: true })
    await ana.updates(told)
    await ana.ask("GET", "/v1/skills")
    await ana.ask("PUT", its, { name: "trip-plan", description: "Plans a trip day by day. Use it when we want to go somewhere.", instructions: "1. Ask for the days and who comes along.\n2. Look up the weather.\n3. End with a table, one row a day.", was: 1 })
    await ana.updates(told)
    await ana.ask("GET", "/v1/skills")
    await ana.ask("GET", its)
    await ana.ask("GET", `${its}/file?path=SKILL.md&version=1`)

    const one = await chat(ana, fenir), save = (o: object) => `/learn use save_skill 1 ${JSON.stringify(o)}`
    await ana.ask("POST", `${one}/messages`, { id: randomUUID(), text: "say Which days, and who comes along?", skills: [trip.id] })
    await ana.updates(done)
    await say(ana, one, save({ name: "meal-plan", description: "Plans our meals for a week. Use it on Sundays.", text: "Four dinners, one without meat. End with a shopping list." }))
    await ana.updates(done)
    const { did: [{ id: first, skill: meals }] } = (await ana.ask("GET", `${one}/messages`)).messages.at(-1)
    await ana.ask("POST", `/v1/skill-cards/${first}`, { answer: "done" })
    await ana.updates(told)
    await ana.ask("GET", "/v1/skills")
    await say(ana, one, `use skill 1 ${JSON.stringify({ do: "open", name: "weekly-report" })}`)
    await ana.updates(done)
    await say(ana, one, save({ name: "packing-list", description: "Says what to pack for a journey. Use it the evening before.", text: "Clothes for each day, then the chargers." }))
    await ana.updates(done)
    const { did: [card] } = (await ana.ask("GET", `${one}/messages`)).messages.at(-1)
    await ana.ask("POST", `/v1/skills/${meals}/undo`, { version: 1 })
    await ana.updates(told)
    await ana.ask("GET", "/v1/skills")
    await ana.ask("POST", `/v1/skill-cards/${card.id}`, { answer: "done" })
    await ana.updates(told)
    await ana.ask("GET", "/v1/skills")
    await ana.ask("GET", `${one}/messages`)
    await ana.ask("DELETE", others)
    await ana.updates(told)
    await ana.ask("GET", "/v1/skills")
  },
  "first-chat": async (h, ana) => {
    const [fenir] = await home(h, ana) as [Bot]
    await ana.ask("GET", "/v1/models")
    const one = await chat(ana, fenir)
    await say(ana, one, "say Hello Ana")
    await ana.updates(done)
    await ana.ask("PATCH", one, { title: "Saying hello" })
    await ana.updates(kind("chat"))
    await say(ana, one, "And again?")
    await ana.updates(done)
    const two = await chat(ana, fenir)
    await ana.ask("DELETE", two)
    await ana.updates(kind("gone"))
    await ana.ask("GET", "/v1/chats")
    await ana.ask("GET", `${one}/messages`)
  },
  "answer-in-pieces": async (h, ana) => {
    const [fenir] = await home(h, ana) as [Bot], one = await chat(ana, fenir)
    await say(ana, one, `slow ${long}`)
    await ana.updates(kind("text"))
    await h.more(3)
    await ana.updates((u) => u.kind === "text" && u.at >= 15)
    // Written while it is still being answered.
    await say(ana, one, "say And then?")
    await ana.updates(kind("chat")) // it comes right after the message
    await h.more(Math.ceil([...long].length / 5) - 4)
    await ana.updates(done, 2)
  },
  "reconnect": async (h, ana) => {
    const [fenir] = await home(h, ana) as [Bot], one = await chat(ana, fenir), two = await chat(ana, fenir), phone = h.browser()
    await phone.ask("POST", "/v1/sign-in", by("Ana", "Phone"))
    await ana.updates(changed("devices"))
    await say(ana, one, `slow ${long}`)
    await ana.updates(kind("text"))
    await h.more(1)
    await ana.updates(kind("text"))
    await ana.cut()
    // While it is away: two more pieces, a new title, and a chat that is deleted.
    await h.more(2)
    await phone.ask("PATCH", one, { title: "The wolf" })
    await phone.ask("DELETE", two)
    await ana.connect()
    await ana.updates((u) => u.kind === "text" && u.at === 0)
    await h.more(Math.ceil([...long].length / 5) - 4)
    await ana.updates(done)
    // Away for all of an answer.
    await ana.cut()
    await phone.ask("POST", `${one}/messages`, { id: randomUUID(), text: "say From the phone" })
    for (let last; last !== "done";) last = (await phone.ask("GET", `${one}/messages`)).messages.at(-1).state
    await ana.connect()
    await ana.updates(done)
  },
  // So much changed meanwhile that it isn't all sent. The app goes on showing what it had, and loads the lists and the open chat.
  "long-away": async (h, ana) => {
    const [fenir] = await home(h, ana) as [Bot], one = await chat(ana, fenir), two = await chat(ana, fenir), phone = h.browser()
    for (const c of [one, two]) { await say(ana, c, "say Before"); await ana.updates(done) }
    await phone.ask("POST", "/v1/sign-in", by("Ana", "Phone"))
    await ana.updates(changed("devices"))
    await ana.cut()
    await phone.ask("DELETE", two)
    for (let i = 1; i <= 6; i++) {
      await phone.ask("POST", `${one}/messages`, { id: randomUUID(), text: `say Meanwhile ${i}` })
      for (let last; last !== "done";) last = (await phone.ask("GET", `${one}/messages`)).messages.at(-1).state
    }
    await opened(ana, "far-behind")
    await ana.ask("GET", `${one}/messages`)
  },
  // An answer she reads here, and one that she reads on her phone.
  "read": async (h, ana) => {
    const [fenir] = await home(h, ana) as [Bot], one = await chat(ana, fenir), phone = h.browser()
    await phone.ask("POST", "/v1/sign-in", by("Ana", "Phone"))
    await ana.updates(changed("devices"))
    for (const [text, who] of [["say Read here", ana], ["say Read on the phone", phone]] as const) {
      await say(ana, one, text)
      await ana.updates(done)
      const { messages } = await ana.ask("GET", `${one}/messages`)
      await who.ask("PUT", `${one}/read`, { message: messages.at(-1).id })
      await ana.updates(kind("chat"))
    }
  },
  "failed-answer": async (h, ana) => {
    const [fenir] = await home(h, ana) as [Bot], one = await chat(ana, fenir)
    for (const how of ["fail", "end early This is as far as it", "limit", "no count Nobody counted this", "say It works again"]) {
      await say(ana, one, how)
      await ana.updates(done)
    }
  },
  // Answers in several requests, with something said beside a tool and without, and one that breaks off after it used one.
  "tools": async (h, ana) => {
    const [fenir] = await home(h, ana) as [Bot], one = await chat(ana, fenir)
    for (const text of ["use look_up 1 the bins go out on Thursday / Let me look that up.", "use look_up 2 walnuts %n", "use look_up 1 the time / One moment. // end early It is ten past"]) {
      await say(ana, one, text)
      await ana.updates(done)
    }
    await ana.ask("GET", `${one}/requests`)
    await ana.ask("GET", `${one}/messages`)
  },
  // A task that a chat has, from its start to what came of it.
  "task": async (h, ana) => {
    const [fenir] = await home(h, ana) as [Bot], one = await chat(ana, fenir), id = randomUUID()
    await say(ana, one, "say I can look into that")
    await ana.updates(done)
    await ana.ask("POST", "/v1/tasks", { id, from: one.split("/").at(-1), title: "Compare boilers", goal: "slow The first one is cheaper to run." })
    await ana.updates(kind("chat"))
    await h.more(6)
    await ana.updates((u) => u.kind === "message" && u.message.from === "fenir" && u.message.card?.kind === "task")
    await ana.ask("GET", "/v1/tasks")
    await ana.ask("GET", `/v1/chats/${id}/messages`)
    await ana.ask("GET", `${one}/messages`)
    await ana.ask("PUT", `${one}/read`, { message: (await ana.ask("GET", `${one}/messages`)).messages.at(-1).id })
    await ana.updates(kind("chat"))
    // What is worth keeping of it.
    await ana.ask("POST", `/v1/chats/${id}/messages`, { id: randomUUID(), text: "/learn" })
    await ana.updates(done)
  },
  // One that the bot sets, one that waits for the person's yes, one that they cancel, and one that comes and is done.
  "reminders": async (h, ana) => {
    const [fenir] = await home(h, ana) as [Bot], one = await chat(ana, fenir), told = async () => { await ana.updates(changed("schedules")); return (await ana.ask("GET", "/v1/schedules")).schedules }
    const does = async (text: string) => { await say(ana, one, text); await ana.updates(done); await ana.ask("GET", `${one}/messages`); return (await ana.ask("GET", "/v1/schedules")).schedules }
    await ana.ask("PUT", "/v1/zone", { zone: "America/New_York" })
    await told()
    await does(`use reminder 1 ${JSON.stringify({ do: "set", text: "Water the tomatoes", at: "2026-01-06T09:00", repeat: { unit: "day" }, quote: "Remind me every day at 9" })} / Remind me every day at 9 to water the tomatoes. // say It’s set.`)
    const all = await does(`use reminder 1 ${JSON.stringify({ do: "set", text: "Call the dentist", at: "2026-01-07T15:00" })} / My tooth hurts again. // say I can remind you to call the dentist.`)
    const asks = all.find((s: { state: string }) => s.state === "proposed")
    await ana.ask("POST", `/v1/schedules/${asks.id}/answer`, { answer: "done", version: asks.version })
    const [, dentist] = await told()
    await ana.ask("POST", `/v1/schedules/${dentist.id}/turn`, { what: "cancel", version: dentist.version })
    await told()
    const id = randomUUID()
    await ana.ask("POST", "/v1/schedules", { id, bot: fenir.id, words: "Take the bread out", at: "2026-01-05T09:30", zone: "UTC", repeat: null, missed: "once" })
    await told()
    h.pass(30)
    await ana.updates((u) => u.kind === "changed" && u.what === "schedules")
    await ana.ask("GET", "/v1/schedules")
    const { messages } = await ana.ask("GET", `/v1/chats/${fenir.chat}/messages`)
    await ana.ask("POST", `/v1/schedules/${id}/done`, { due: messages.at(-1).card.due })
    await told()
  },
  // One whose result is in Inbox, one that a bot set and acts on, one that isn't news, and one that the person reads and goes on with.
  "scheduled": async (h, ana) => {
    const [fenir] = await home(h, ana) as [Bot], one = await chat(ana, fenir), told = async () => { await ana.updates(changed("schedules")); return (await ana.ask("GET", "/v1/schedules")).schedules }, id = randomUUID()
    const ended = async () => { let end = false, first: Update | undefined; await ana.updates((u) => { first ??= u; if (u === first) end = false; end ||= u.kind === "chat" && u.chat.kind === "task" && u.chat.task!.ended !== null; return end && changed("schedules")(u) }) }
    await ana.ask("PATCH", `/v1/bots/${fenir.id}`, { model })
    await ana.updates(kind("bot"))
    await ana.ask("PUT", "/v1/zone", { zone: "America/New_York" })
    await told()
    await ana.ask("POST", "/v1/schedules", { id, bot: fenir.id, words: "say It stays dry until Thursday.", at: "2026-01-05T09:30", zone: "UTC", repeat: { unit: "day" }, missed: "once", job: { title: "Morning weather" } })
    await told()
    h.pass(30)
    await ended()
    await ana.ask("GET", "/v1/schedules")
    const { runs } = await ana.ask("GET", "/v1/inbox"), run = `/v1/chats/${runs[0].chat.id}`
    await ana.ask("GET", `/v1/schedules/${id}`)
    const { messages } = await ana.ask("GET", `${run}/messages`)
    await ana.ask("PUT", `${run}/read`, { message: messages.at(-1).id })
    await ana.updates(kind("chat"))
    await say(ana, one, `use reminder 1 ${JSON.stringify({ do: "set", text: "say Two shops have it for less.", at: "2026-01-05T06:00", quote: "Look for a cheaper kettle at 6", task: { title: "Kettle prices", act: "say I would take the second one." } })} / Look for a cheaper kettle at 6 and tell me which to take. // say I’ll look then.`)
    await ana.updates(done)
    await ana.ask("GET", `${one}/messages`)
    await ana.ask("GET", "/v1/schedules")
    h.pass(120)
    await ana.updates(done, 2) // the run, and what its bot does with that
    await ana.ask("GET", "/v1/schedules")
    await ana.ask("GET", "/v1/inbox")
    await ana.ask("GET", `/v1/chats/${fenir.chat}/messages`)
  },
  // Some that ended in different ways, and some that are open. One needs the person, and one has used up its tokens and gets more.
  "tasks": async (h, ana) => {
    const [fenir] = await home(h, ana) as [Bot], one = await chat(ana, fenir), from = one.split("/").at(-1), ids: string[] = []
    const start = async (title: string, goal: string, state: string, more: object = {}) => {
      const id = randomUUID()
      ids.push(id)
      await ana.ask("POST", "/v1/tasks", { id, from, title, goal, ...more })
      await ana.updates((u) => state === "queued" || state === "running" ? u.kind === "chat" && u.chat.title === title && u.chat.task?.state === state : u.kind === "message" && u.message.from === "fenir" && u.message.card?.kind === "task" && u.message.card.title === title)
      return `/v1/tasks/${id}`
    }
    await say(ana, one, "say I can look into that")
    await ana.updates(done)
    await start("Compare boilers", "say The first one is cheaper to run.", "done")
    await start("Read the lease", "fail", "failed")
    await start("Find a plumber", "ask Which day suits you?", "waiting")
    const long = await start("Go through the photos", "say There are 40 of them.", "done", { most: 1000 })
    await ana.ask("PATCH", long, { most: 3_000_000 })
    await ana.updates(kind("chat"))
    await ana.ask("PUT", "/v1/tasks/at-once", { n: 1 })
    const runs = await start("Plan a week in Portugal", "hang", "running")
    await start("Sort the garage list", "say Sorted", "queued")
    await ana.ask("GET", "/v1/tasks")
    await ana.ask("POST", `${runs}/stop`)
    await ana.updates((u) => u.kind === "message" && u.message.from === "fenir" && u.message.card?.kind === "task" && u.message.card.title === "Sort the garage list")
    for (const id of ids) await ana.ask("GET", `/v1/chats/${id}/messages`)
    await ana.ask("GET", "/v1/tasks")
    await ana.ask("GET", "/v1/chats")
  },
  // One that the bot saves, one that is taken back, one from a message, and one that is typed in, corrected and put back.
  "memory": async (h, ana) => {
    const [fenir] = await home(h, ana) as [Bot], one = await chat(ana, fenir), at = `/v1/bots/${fenir.id}/memory`, id = randomUUID(), better = randomUUID(), told = async () => { await ana.updates(changed("memory")); await ana.ask("GET", at) }
    const does = async (text: string) => { await say(ana, one, text); await ana.updates(done); return (await ana.ask("GET", `${one}/messages`)).messages }
    await does(`use remember 1 ${JSON.stringify({ text: "Lives in Boston", quote: "I live in Boston" })} / I live in Boston. // say Noted.`)
    const all = await does(`use remember 1 ${JSON.stringify({ text: "Teaches maths", quote: "I teach maths" })} / I teach maths. // say Good to know.`)
    await ana.ask("GET", at)
    await ana.ask("POST", `${at}/${all.at(-1).did[0].memory}/undo`)
    await told()
    const messages = await does("I’m allergic to walnuts")
    await ana.ask("POST", at, { id: randomUUID(), text: "I’m allergic to walnuts", message: messages.at(-2).id })
    await told()
    await ana.ask("POST", at, { id, text: "The bins go out on Thursday" })
    await told()
    await ana.ask("PATCH", `${at}/${id}`, { id: better, text: "The bins go out on Friday" })
    await told()
    await ana.ask("GET", `${at}?words=bins`)
    await ana.ask("POST", at, { id: randomUUID(), text: "My password is hunter2!" })
    await ana.ask("GET", "/v1/memory/download?as=markdown")
    await ana.ask("GET", "/v1/memory/download?as=json")
    await ana.ask("POST", `${at}/${better}/undo`)
    await told()
  },
  // One that was said in more places, one that was said in none, one that the bot forgets in a chat, and those of a chat that is deleted.
  "forget": async (h, ana) => {
    const [fenir] = await home(h, ana) as [Bot], one = await chat(ana, fenir), at = `/v1/bots/${fenir.id}/memory`, told = async () => { await ana.updates(changed("memory")); await ana.ask("GET", at) }
    const does = async (text: string, where = one) => { await say(ana, where, text); await ana.updates(done); return (await ana.ask("GET", `${where}/messages`)).messages }
    const has = async (text: string, message?: string) => { const { memory } = await ana.ask("POST", at, { id: randomUUID(), text, ...(message === undefined ? {} : { message }) }); await told(); return memory.id as string }
    const [said] = await does("say Noted. / I’m allergic to walnuts")
    await does("say So no walnuts, since you’re allergic to them. // What can I bake?")
    await does("say I can’t know that. // Are my neighbours allergic to walnuts too?")
    const walnuts = await has("I’m allergic to walnuts", said.id), chess = await has("Plays chess on Sundays")
    await ana.ask("PUT", "/v1/profile", { text: "- Call me Ana.\n- I’m allergic to walnuts." })
    await ana.updates(changed("profile"))
    await ana.ask("GET", "/v1/profile")
    const { places } = await ana.ask("GET", `${at}/${walnuts}/places`), keep = places.filter((p: { text: string }) => p.text.includes("neighbours")).map(({ message, start, length }: { message: string; start: number; length: number }) => ({ message, start, length }))
    const { forget } = await ana.ask("DELETE", `${at}/${walnuts}`, { keep })
    await told()
    await ana.ask("POST", `/v1/bots/${fenir.id}/forgets/${forget}/undo`)
    await told()
    await ana.ask("GET", `${at}/${chess}/places`)
    await ana.ask("DELETE", `${at}/${chess}`)
    await told()
    await does("I lived in Boston for a year")
    const all = await does(`use remember 1 ${JSON.stringify({ text: "Lived in Boston", forget: [] })} / Forget that I lived in Boston. // say It’s forgotten.`)
    await ana.ask("POST", `/v1/bots/${fenir.id}/forgets/${all.at(-1).did[0].forget}/undo`)
    await told()
    const two = await chat(ana, fenir)
    await does(`use remember 1 ${JSON.stringify({ text: "Teaches maths", quote: "I teach maths" })} / I teach maths. // say Good to know.`, two)
    await ana.ask("GET", at)
    await ana.ask("GET", two)
    await ana.ask("DELETE", `${two}?forget=true`)
    await told()
  },
  // Stopped after a few pieces, with a question waiting behind it, and then asked again.
  "stop": async (h, ana) => {
    const [fenir] = await home(h, ana) as [Bot], one = await chat(ana, fenir)
    await say(ana, one, `slow ${long}`)
    await ana.updates(kind("text"))
    await h.more(2)
    await ana.updates((u) => u.kind === "text" && u.at >= 10)
    const { messages: [asked, answer] } = await ana.ask("GET", `${one}/messages`)
    await say(ana, one, "say The next one")
    await ana.updates(kind("chat"))
    await ana.ask("POST", `${one}/stop`, { message: answer.id })
    await ana.updates(done, 2)
    await ana.ask("POST", `${one}/stop`, { message: answer.id }) // another device was quicker
    await ana.ask("POST", `${one}/stop`, { message: asked.id })
    await ana.ask("POST", `${one}/again`, { message: answer.id }) // too late
  },
  // Written while the bot works: two wait and one is taken back, one interrupts, and one is held after a stop until it is sent.
  "while-working": async (h, ana) => {
    const [fenir] = await home(h, ana) as [Bot], one = await chat(ana, fenir), later = randomUUID(), never = randomUUID(), held = randomUUID()
    const last = async () => (await ana.ask("GET", `${one}/messages`)).messages.at(-1).id, waits = async (id: string, text: string) => { await ana.ask("POST", `${one}/messages`, { id, text, how: "queue" }); await ana.updates(kind("chat")) }
    const begins = async (pieces = 2) => { await say(ana, one, `slow ${long}`); await ana.updates(kind("text")); await h.more(pieces); await ana.updates((u) => u.kind === "text" && u.at >= 10) }
    await begins()
    await waits(later, "say Then this")
    await waits(never, "say Never mind")
    await ana.ask("DELETE", `${one}/waiting/${never}`)
    await ana.updates(kind("chat"))
    await ana.ask("POST", `${one}/messages`, { id: randomUUID(), text: "say This first", how: "interrupt", answer: await last() })
    await ana.updates(done, 3)
    await begins(3) // the one that was interrupted still waits for a piece
    await waits(held, "say When you can")
    await ana.ask("POST", `${one}/stop`, { message: await last() })
    await ana.updates(done)
    await ana.ask("PATCH", `${one}/waiting/${held}`, { how: "queue" })
    await ana.updates(done)
  },
  // Each kind of answer that didn't get to its end, and asking again.
  "interrupted": async (h, ana) => {
    const [fenir] = await home(h, ana) as [Bot], one = await chat(ana, fenir)
    const last = async () => (await ana.ask("GET", `${one}/messages`)).messages.at(-1).id
    await say(ana, one, "break once The canoe story, from the start to the end")
    await ana.updates(done)
    const broken = await last()
    await ana.ask("POST", `${one}/again`, { message: broken })
    await ana.updates(done)
    await ana.ask("POST", `${one}/again`, { message: broken }) // the same press again, after a lost connection
    await ana.ask("POST", `${one}/again`, { message: await last() }) // it is finished
    await say(ana, one, `limit ${h.clock.now + 3 * 3_600_000}`)
    await ana.updates(done)
    await ana.ask("POST", `${one}/again`, { message: await last() })
    await ana.updates(done)
  },
  // Another model from the next message on, and one that is too small for all that was said last.
  "switch-model": async (h, ana) => {
    const [fenir] = await home(h, ana) as [Bot], one = await chat(ana, fenir), use = (name: string | null) => ana.ask("PATCH", one, { model: name && { ...model, model: name } })
    await say(ana, one, `slow ${long}`)
    await ana.updates(kind("text"))
    await use("stand-in-2") // the answer goes on with the one it began with
    await ana.updates(kind("chat"))
    await h.more(Math.ceil([...long].length / 5) - 1)
    await ana.updates(done)
    await say(ana, one, `no count ${"A long story. ".repeat(600).trim()}`)
    await ana.updates(done)
    await use("stand-in-small")
    await use(null) // its bot has none
  },
  // A small model, and no summary yet. A session and a Bot Chat go on with their newest messages.
  "chat-full": async (h, ana) => {
    const [fenir] = await home(h, ana) as [Bot], one = await chat(ana, fenir), small = { ...model, model: "stand-in-small" }, story = (n: number) => `no count ${`Part ${n} of the story. `.repeat(110).trim()}`
    await ana.ask("PATCH", one, { model: small })
    await ana.updates(kind("chat"))
    for (const n of [1, 2]) { await say(ana, one, story(n)); await ana.updates(done) }
    await say(ana, one, story(3))
    await ana.updates(done)
    await ana.ask("PATCH", `/v1/bots/${fenir.id}`, { model: small })
    await ana.updates(kind("bot"))
    for (const n of [1, 2, 3, 4]) { await say(ana, `/v1/chats/${fenir.chat}`, story(n)); await ana.updates(done) }
    await ana.ask("GET", `/v1/chats/${fenir.chat}/messages`)
    await say(ana, `/v1/chats/${fenir.chat}`, "word ".repeat(3000).trim())
  },
  // A chat gets a model that is too small for it. It takes over once the older part is there in short.
  "chat-summary": async (h, ana) => {
    const [fenir] = await home(h, ana) as [Bot], small = { ...model, model: "stand-in-small" }
    await ana.ask("PATCH", `/v1/bots/${fenir.id}`, { model })
    await ana.updates(kind("bot"))
    const one = await chat(ana, fenir)
    for (let n = 1; n <= 8; n++) { await say(ana, one, `no count ${`Part ${n} of the story. `.repeat(59).trim()}`); await ana.updates(done) }
    await ana.ask("PATCH", one, { model: small })
    await ana.updates(kind("chat"))
    await say(ana, one, "say Not yet")
    await ana.updates(done)
    await h.summarize("- The story has eight parts.")
    await ana.updates(kind("chat"))
    await ana.ask("GET", `${one}/summary`)
    await say(ana, one, "say And now?")
    await ana.updates(done)
    await ana.ask("GET", `${one}/summary`)
    await ana.ask("GET", `${one}/messages`)
  },
  // A model service at home: refused with the wrong key, then added, chosen, renamed and removed.
  "address": async (h, ana) => {
    const [fenir] = await home(h, ana) as [Bot], id = randomUUID(), given = { id, kind: "address", provider: "openai", name: "Home server", address: h.home.address }
    await ana.ask("GET", "/v1/accounts")
    await ana.ask("POST", "/v1/accounts", { ...given, address: "not an address" })
    await ana.ask("POST", "/v1/accounts", { ...given, key: "not-the-key-at-all" })
    await ana.ask("POST", "/v1/accounts", { ...given, key: h.home.key })
    await ana.updates(changed("models"))
    await ana.ask("GET", "/v1/accounts")
    await ana.ask("GET", "/v1/models")
    await ana.ask("PATCH", `/v1/bots/${fenir.id}`, { model: { account: id, model: "small" } })
    await ana.updates(kind("bot"))
    await say(ana, `/v1/chats/${fenir.chat}`, "say Hello from home")
    await ana.updates(done)
    await ana.ask("PUT", `/v1/accounts/${id}`, { name: "Cellar", models: ["large"] })
    await ana.updates(changed("models"))
    await ana.ask("GET", "/v1/models")
    await ana.ask("DELETE", `/v1/accounts/${id}`)
    await ana.updates(changed("models"))
    await ana.ask("GET", "/v1/models")
    await say(ana, `/v1/chats/${fenir.chat}`, "say Anyone there?")
    await ana.updates(done)
  },
  // A new key while the provider is down: the one before stays, and the new one takes over when the provider is back. The next one is refused.
  "key-pending": async (h, ana) => {
    await home(h, ana)
    const id = randomUUID(), at = `/v1/accounts/${id}`, key = h.home.key!
    h.home.models = [{ id: "claude-sonnet-4-6", display_name: "Claude Sonnet 4.6" }]
    await ana.ask("POST", "/v1/accounts", { id, kind: "key", provider: "anthropic", key })
    await ana.updates(changed("models"))
    await ana.ask("GET", "/v1/models")
    while (h.home.looks < 2) await new Promise((r) => setTimeout(r, 1)) // the look beside it
    for (const next of ["another-key-of-hers", "a-key-with-a-typo-in-it"]) {
      h.home.down = true
      let back!: () => void
      await ana.ask("PUT", at, { key: next })
      h.home.held = new Promise((r) => { back = r }) // a try waits until everything is recorded
      h.home.down = false
      if (next === "another-key-of-hers") h.home.key = next
      await ana.updates(changed("models"))
      await ana.ask("GET", "/v1/accounts")
      back()
      h.home.held = undefined
      await ana.updates(changed("models"))
      await ana.ask("GET", "/v1/accounts")
    }
    await ana.ask("PUT", at, { pending: null })
    await ana.updates(changed("models"))
  },
  // A bot's first model, and how it answers. Two models are pinned, one of them only for a while.
  // Which model does the work beside the chats: one is picked, then each chat's own again, and one whose account goes.
  "reader": async (h, ana) => {
    await home(h, ana)
    const account = randomUUID(), gpt = { account, model: "gpt-5.5" }, told = async () => { await ana.updates(changed("models")); await ana.ask("GET", "/v1/reader") }
    h.home.models = ["gpt-5.5", "gpt-4.1"].map((id) => ({ id }))
    await ana.ask("POST", "/v1/accounts", { id: account, kind: "key", provider: "openai", key: h.home.key })
    await told()
    await ana.ask("GET", "/v1/accounts")
    await ana.ask("GET", "/v1/models")
    for (const model of [gpt, null, { account, model: "gpt-4.1" }]) {
      await ana.ask("PUT", "/v1/reader", { model })
      await told()
    }
    await ana.ask("DELETE", `/v1/accounts/${account}`)
    await told()
    await ana.ask("GET", "/v1/accounts")
    await ana.ask("GET", "/v1/models")
  },
  "effort": async (h, ana) => {
    const [fenir] = await home(h, ana) as [Bot], account = randomUUID(), gpt = { account, model: "gpt-5.5" }, astra = { account, model: "gpt-6.3-astra" }, bot = `/v1/bots/${fenir.id}`
    h.home.models = ["gpt-5.5", "gpt-6.3-astra", "gpt-4.1"].map((id) => ({ id }))
    await ana.ask("POST", "/v1/accounts", { id: account, kind: "key", provider: "openai", key: h.home.key })
    await ana.updates(changed("models"))
    await ana.ask("GET", "/v1/models")
    await ana.ask("PATCH", bot, { model: gpt })
    await ana.updates(kind("bot"))
    for (const model of [gpt, astra]) {
      await ana.ask("PUT", "/v1/models/pins", { model, on: true })
      await ana.updates(kind("pins"))
    }
    for (const model of [{ ...gpt, effort: "high" }, { ...gpt, effort: "high", fast: true }]) {
      await ana.ask("PATCH", bot, { model })
      await ana.updates(kind("pins")) // which comes after the bot
    }
    await ana.ask("GET", "/v1/models")
    await say(ana, `/v1/chats/${fenir.chat}`, "say Good morning")
    await ana.updates(done)
    await ana.ask("PATCH", `/v1/chats/${fenir.chat}`, { model: astra })
    await ana.updates(kind("chat"))
    await ana.ask("PUT", "/v1/models/pins", { model: astra, on: false })
    await ana.updates(kind("pins"))
    await ana.ask("GET", "/v1/models")
  },
  // Three days: counted ones, one that broke off, one without a count, and one that was stopped before anything came.
  "tokens": async (h, ana) => {
    const [fenir] = await home(h, ana) as [Bot], one = await chat(ana, fenir)
    await say(ana, one, "say Good morning")
    await ana.updates(done)
    h.clock.now += 24 * 3_600_000
    for (const how of [`say ${"All about canoes. ".repeat(40).trim()}`, "end early Only the first half of it", "no count Nobody counted this"]) {
      await say(ana, one, how)
      await ana.updates(done)
    }
    h.clock.now += 24 * 3_600_000
    await say(ana, one, "hang")
    await ana.updates(kind("chat"))
    const { messages } = await ana.ask("GET", `${one}/messages`)
    await ana.ask("POST", `${one}/stop`, { message: messages.at(-1).id })
    await ana.updates(done)
    await ana.ask("GET", `${one}/requests`)
    await ana.ask("GET", "/v1/tokens?since=0&zone=UTC")
  },
  // The owner shares a model, sets a limit, sees what was used and stops sharing.
  "sharing": async (h, ana) => {
    await home(h, ana)
    const { person } = await ana.ask("GET", "/v1/me"), ben = h.browser(), id = randomUUID(), at = `/v1/accounts/${id}`, { name: _, ...who } = by("Ben")
    const his = (await ben.ask("POST", "/v1/join", { ...who, code: h.people.invite(person, "Ben", "member").code })).person
    await ana.updates(changed("people"))
    await ana.ask("POST", "/v1/accounts", { id, kind: "address", name: "Home server", address: h.home.address, key: h.home.key, models: ["small"] })
    await ana.updates(changed("models"))
    await ana.ask("PUT", `${at}/share`, { on: true })
    await ana.updates(changed("models"))
    const [bot] = await opened(ben) as [Bot]
    await ben.ask("PATCH", `/v1/bots/${bot.id}`, { model: { account: id, model: "small" } })
    await say(ben, `/v1/chats/${bot.chat}`, "say The tomatoes need water")
    await ben.updates(done)
    await ana.ask("GET", "/v1/people")
    await ana.ask("GET", `${at}/uses?zone=UTC`)
    await ana.ask("PUT", `${at}/share`, { limits: [{ person: his, tokens: 20, days: 7 }] })
    await ana.updates(changed("models"))
    await ana.ask("GET", "/v1/accounts")
    await ana.ask("PUT", `${at}/share`, { on: false })
    await ana.updates(changed("models"))
  },
  // Someone else's model, up to the limit they set. Then it isn't shared any more.
  "shared-limit": async (h, ben) => {
    const { session } = await h.people.setUp(h.people.setUpCode()!, "Ana", password("Ana"), "Ana's PC"), ana = h.browser(), id = randomUUID(), at = `/v1/accounts/${id}`
    await ana.ask("POST", "/v1/sign-in", by("Ana"))
    await ana.ask("POST", "/v1/accounts", { id, kind: "address", name: "Home server", address: h.home.address, key: h.home.key, models: ["small"] })
    const { name: _, ...who } = by("Ben"), { person } = await ben.ask("POST", "/v1/join", { ...who, code: h.people.invite(session.person, "Ben", "member").code })
    await ana.ask("PUT", `${at}/share`, { on: true, limits: [{ person, tokens: 20, days: 7 }] })
    const [bot] = await opened(ben) as [Bot], c = `/v1/chats/${bot.chat}`
    await ben.ask("GET", "/v1/me")
    await ben.ask("GET", "/v1/models")
    await ben.ask("PATCH", `/v1/bots/${bot.id}`, { model: { account: id, model: "small" } })
    await ben.updates(kind("bot"))
    for (const text of ["say Hello from Ana's model", "say And again"]) {
      await say(ben, c, text)
      await ben.updates(done)
    }
    await ana.ask("PUT", `${at}/share`, { on: false })
    await ben.updates(changed("models"))
    await ben.ask("GET", "/v1/models")
    await say(ben, c, "say Anyone there?")
    await ben.updates(done)
  },
  // They live in one house and use it at once. Ana gets nothing of Ben's.
  "two-people": async (h, ana) => {
    const [fenir] = await home(h, ana) as [Bot], { person } = await ana.ask("GET", "/v1/me"), ben = h.browser()
    const { name: _, ...who } = by("Ben")
    await ben.ask("POST", "/v1/join", { ...who, code: h.people.invite(person, "Ben", "member").code })
    await ana.updates(changed("people"))
    await ana.ask("GET", "/v1/people")
    const one = await chat(ana, fenir), [his] = await opened(ben) as [Bot], id = randomUUID()
    await ben.ask("POST", "/v1/chats", { id, bot: his.id, model })
    await ben.ask("POST", `/v1/chats/${id}/messages`, { id: randomUUID(), text: "say The tomatoes need water" })
    await say(ana, one, "say Good morning")
    await ana.updates(done)
    await ben.updates(done)
    // Neither his chat nor his bot is there for her.
    await ana.ask("GET", `/v1/chats/${id}`)
    await ana.ask("POST", "/v1/chats", { id: randomUUID(), bot: his.id })
    await ana.ask("GET", "/v1/bots")
    await ana.ask("GET", "/v1/chats")
  },
  "web": async (h, ana) => {
    const [fenir] = await home(h, ana) as [Bot], set = async (body: object) => { await ana.ask("PUT", "/v1/web", body); await ana.updates(changed("web")) }, one = await chat(ana, fenir), page = `${h.internet.base}/app`
    const does = async (text: string) => { await say(ana, one, text); await ana.updates(done); return (await ana.ask("GET", `${one}/messages`)).messages.at(-1).did.at(-1) }
    const search = `use search_web 1 ${JSON.stringify({ goal: "Find out when to sow beans outdoors", words: ["sow beans outdoors month", "bean sowing calendar"] })}`, remember = (o: object) => `use search_memory 1 {"words":"beans"} // use remember 1 ${JSON.stringify(o)}`
    await ana.ask("GET", "/v1/people")
    await ana.ask("GET", "/v1/web")
    await set({ on: true })
    await set({ key: "a-key-for-parallel" })
    await set({ limit: 20 })
    await set({ searxng: `${h.internet.base}/searx`, service: "searxng" })
    await ana.ask("PUT", "/v1/web", { firecrawl: `${h.internet.base}/draw`, outside: false })
    await set({ firecrawl: `${h.internet.base}/draw`, outside: true })
    await set({ home: ["203.0.113.0/24"], was: [] })
    await ana.ask("PUT", "/v1/web", { home: ["203.0.113.0/24", "my router"], was: ["203.0.113.0/24"] })
    await set({ service: "parallel" })
    for (const web of [false, true]) { await ana.ask("PATCH", `/v1/bots/${fenir.id}`, { web }); await ana.updates(kind("bot")) }
    await does(`${search} / I’ll look. // use read 1 ${JSON.stringify({ what: page })} // say From the middle of May, once there is no more frost. ![A bean](https://garden.example/bean.png)`)
    await ana.ask("GET", "/v1/web")
    // Which "that" is meant could come from the page, so the person says.
    const means = (text: string, o: object, then: string) => { h.ai.means[text] = `${remember(o)} // say ${then}`; return does(text) }
    const beans = await means("Remember that", { text: "Sows beans in the middle of May", quote: "Remember that" }, "Shall I keep that?")
    await ana.ask("POST", `/v1/asks/${beans.id}`, { answer: "done" })
    await ana.updates(changed("memory"))
    const { memories: [{ id }] } = await ana.ask("GET", `/v1/bots/${fenir.id}/memory`), code = `m-${id.slice(0, 8)}`
    const june = await means("Please remember this", { text: "Sows beans in June", quote: "Please remember this", replaces: [code] }, "Shall I change it?")
    await ana.ask("POST", `/v1/asks/${june.id}`, { answer: "declined" })
    await ana.updates(kind("message"))
    const gone = await means("Please forget that", { forget: [code], quote: "Please forget that" }, "Shall I forget it?")
    await ana.ask("POST", `/v1/asks/${gone.id}`, { answer: "done" })
    await ana.updates(changed("memory"))
    await ana.ask("GET", `${one}/messages`)
  },
  // A photo with the small copy of it that the app makes, and one that is still on its way.
  "pictures": async (h, ana) => {
    const [fenir] = await home(h, ana) as [Bot], one = await chat(ana, fenir), id = randomUUID(), copy = randomUUID(), photo = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypheic"), Buffer.alloc(3000)]), small = jpeg(1200, 900)
    await ana.ask("POST", "/v1/files", { id, name: "IMG_2041.HEIC", size: photo.length })
    await ana.updates(changed("files"))
    await ana.ask("POST", `${one}/messages`, { id: randomUUID(), text: "say That is a bean, about two weeks old.", files: [id] })
    await ana.updates(kind("message"))
    await ana.ask("PUT", `/v1/files/${id}/bytes?at=0`, photo)
    await ana.updates(kind("message"), 2)
    await ana.ask("POST", "/v1/files", { id: copy, name: "IMG_2041.HEIC", size: small.length, smallOf: id })
    await ana.ask("PUT", `/v1/files/${copy}/bytes?at=0`, small)
    await ana.updates(done)
    await ana.ask("GET", `${one}/messages`)
    await ana.ask("GET", "/v1/files")
  },
  // What a bot makes: one with a newer version, a table and a page.
  "made-files": async (h, ana) => {
    const [fenir] = await home(h, ana) as [Bot], one = await chat(ana, fenir), plan = "# Garden 2027\n\nSow the **beans** from the middle of May.\n\n- [x] Seeds\n- [ ] Soil"
    const make = async (o: object, says: string) => { await say(ana, one, `use make_file 1 ${JSON.stringify(o)} // say ${says}`); await ana.updates(done) }
    await make({ name: "Garden plan.docx", content: plan }, "Here is the plan.")
    await make({ name: "Costs.xlsx", content: "Item,Count,Price,Sum\nBeans,3,€1.50,=B2*C2\nSoil,2,€12.90,=B3*C3\nTotal,,,=SUM(D2:D3)" }, "And what it costs.")
    await make({ name: "Label.html", content: "<h1>Beans</h1>" }, "A label for the bed.")
    await make({ name: "Garden plan.docx", content: `${plan}\n- [ ] Water`, replaces: "Garden plan.docx" }, "Now with the water.")
    const { files } = await ana.ask("GET", "/v1/files"), [now, , costs] = files
    for (const { id } of [...now.made.versions, costs]) { await ana.ask("GET", `/v1/files/${id}`); await ana.ask("GET", `/v1/files/${id}/text`) }
    await ana.ask("GET", `${one}/messages`)
    await ana.ask("DELETE", `/v1/files/${now.id}`)
    await ana.updates(changed("files"))
    await ana.ask("GET", "/v1/files")
    await ana.ask("GET", `${one}/messages`)
  },
  "given-files": async (h, ana) => {
    const [fenir, moss] = await home(h, ana, "Moss") as [Bot, Bot], one = await chat(ana, fenir), id = randomUUID(), text = Buffer.from("# The rent\n\nNine hundred.\n")
    await ana.ask("POST", "/v1/files", { id, name: "Rent.md", size: text.length })
    await ana.updates(changed("files"))
    await ana.ask("PUT", `/v1/files/${id}/bytes?at=0`, text)
    await ana.updates(changed("files"), 2)
    await ana.ask("POST", `${one}/messages`, { id: randomUUID(), text: "say I keep it.", files: [id] })
    await ana.updates(done)
    await ana.ask("GET", "/v1/files")
    await ana.ask("PUT", `/v1/files/${id}/bots/${moss.id}`)
    await ana.updates(changed("files"), 2)
    await ana.ask("GET", "/v1/files")
    await ana.ask("DELETE", `/v1/files/${id}/bots/${moss.id}`)
    await ana.updates(changed("files"))
    await ana.ask("GET", "/v1/files")
  },
  /** What Fenir can't read, and a picture that the app can't open and says so of with a copy of no bytes. */
  "any-file": async (h, ana) => {
    const [fenir] = await home(h, ana) as [Bot], one = await chat(ana, fenir), id = randomUUID(), picture = randomUUID(), bytes = Buffer.from("MZ\0\0\0 a program"), heic = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypheic"), Buffer.alloc(3000)])
    await ana.ask("POST", "/v1/files", { id, name: "setup.exe", size: bytes.length })
    await ana.updates(changed("files"))
    await ana.ask("PUT", `/v1/files/${id}/bytes?at=0`, bytes)
    await ana.updates(changed("files"), 2)
    await ana.ask("GET", `/v1/files/${id}`)
    await ana.ask("POST", `${one}/messages`, { id: randomUUID(), text: "say I can’t read it.", files: [id] })
    await ana.updates(done)
    await ana.ask("POST", "/v1/files", { id: picture, name: "IMG_1.HEIC", size: heic.length })
    await ana.updates(changed("files"))
    await ana.ask("PUT", `/v1/files/${picture}/bytes?at=0`, heic)
    await ana.updates(changed("files"), 2)
    await ana.ask("POST", "/v1/files", { id: randomUUID(), name: "IMG_1.HEIC", size: 0, smallOf: picture })
    await ana.updates(changed("files"))
    await ana.ask("GET", `/v1/files/${picture}`)
    await ana.ask("POST", `${one}/messages`, { id: randomUUID(), text: "say I can’t see it.", files: [picture] })
    await ana.updates(done)
  },
  "files": async (h, ana) => {
    const [fenir] = await home(h, ana) as [Bot], one = await chat(ana, fenir)
    /** `news`: how often its state changes from its first byte on. */
    const add = async (name: string, bytes: Buffer, news: number): Promise<string> => {
      const id = randomUUID()
      await ana.ask("POST", "/v1/files", { id, name, size: bytes.length })
      await ana.updates(changed("files"))
      await ana.ask("PUT", `/v1/files/${id}/bytes?at=0`, bytes)
      await ana.updates(changed("files"), news)
      await ana.ask("GET", `/v1/files/${id}`)
      return id
    }
    const send = async (text: string, ...files: string[]) => { await ana.ask("POST", `${one}/messages`, { id: randomUUID(), text, files }); await ana.updates(done) }
    await ana.ask("GET", "/v1/files")
    await send("say Sow them from the middle of May.", await add("garden.txt", Buffer.from("Sow the beans from the middle of May.\n".repeat(40)), 2))
    await add("setup.exe", Buffer.from("MZ\0\0\0 a program"), 2)
    await send("", await add("Shopping list for the weekend and the days after it.md", Buffer.from("# Shopping\n\n- Milk\n- Bread\n"), 2))
    await ana.ask("GET", one)
    await ana.ask("GET", "/v1/files")
    await ana.ask("GET", "/v1/files?words=garden")
    await ana.ask("GET", "/v1/space")
    await ana.ask("GET", "/v1/people")
    await ana.ask("GET", "/v1/invites")
    const { person } = await ana.ask("GET", "/v1/me")
    await ana.ask("PUT", "/v1/space", { person, limit: 5_000_000_000 })
    await ana.updates(changed("files"))
    await ana.ask("PUT", "/v1/space", { largest: { file: 100 * 2 ** 20 } })
    await ana.updates(changed("files"))
    const { files: [{ id }] } = await ana.ask("GET", "/v1/files")
    await ana.ask("DELETE", `/v1/files/${id}`)
    await ana.updates(changed("files"))
    await ana.ask("GET", "/v1/files")
    await ana.ask("GET", one)
    await ana.ask("DELETE", `${one}?files=keep`)
    await ana.updates(kind("gone"))
    await ana.ask("GET", "/v1/files")
  },
}
/** The recordings that need them. The others stay without, since they would be in every request. */
const tools: Record<string, string[]> = { profile: ["suggest_change"], memory: ["remember"], forget: ["remember"], web: ["search_web", "read", "search_memory", "remember"], reminders: ["reminder"], scheduled: ["reminder"], "made-files": ["make_file"], skills: ["skill", "save_skill"] }
export const names = Object.keys(scenarios)

/** `state`: what the server reports at the end. */
export async function record(scenario: string, dir: string): Promise<{ recording: Recording; state: AppState }> {
  const h = await house(dir, tools[scenario] ?? []), steps: Step[] = [], ana = h.browser(steps)
  try {
    await scenarios[scenario]!(h, ana)
    if (ana.left) throw new Error(`${scenario} left updates out`)
    await ana.cut()
    return { recording: { steps }, state: await ana.fresh() }
  } finally { await h.close() }
}

if (import.meta.main) {
  const all: [string, string][] = []
  for (const name of names) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fenir-record-"))
    try { all.push([`${name}.json`, written((await record(name, dir)).recording)]) } finally { fs.rmSync(dir, { recursive: true, force: true }) }
  }
  // Only when all of them worked.
  fs.rmSync(folder, { recursive: true, force: true })
  fs.mkdirSync(folder)
  for (const [file, text] of all) fs.writeFileSync(path.join(folder, file), text)
}
