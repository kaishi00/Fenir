// Each person's own ChatGPT or Grok plan. Both providers' terms tie a sign-in to
// the person who made it, so it stays in their own space and answers only them.
// Whether others than the owner may use one is a setting. ChatGPT's starts off,
// because OpenAI's terms don't say whether it is allowed.
import { randomBytes, randomUUID } from "node:crypto"
import { EngineError, openPlanEngine, type Answer, type AskRequest, type Engine, type Message, type Model, type PlanId, type SignIns, type Wait } from "@fenir/engine"
import { Refused } from "./commands.ts"
import type { Access, Server } from "./storage.ts"

/** `provider`: what the library saves its sign-ins as. `others`: whether others may use one until the owner says something else. `note`: shown wherever that can be changed, and to each person it is on for. `left`: what to do when the provider couldn't be told that someone signed out. `onePort`: a sign-in holds a port of the whole computer, so there is one at a time. */
type Kind = { provider: string; name: string; others: boolean; note: string; left: string; onePort: boolean }
const kinds: Record<PlanId, Kind> = {
  chatgpt: { provider: "openai", name: "ChatGPT", others: false, onePort: true, note: "Each person signs in to their own ChatGPT plan, and only their own chats use it. OpenAI's terms want requests to come from a computer or server that only that person controls, and don't say whether a shared home server is allowed. OpenAI could end a person's access: https://openai.com/policies/sign-in-with-chatgpt-terms/", left: "Fenir forgot the sign-in but couldn't tell ChatGPT. Remove Fenir in ChatGPT's settings too." },
  grok: { provider: "xai", name: "Grok", others: true, onePort: false, note: "Each person signs in to their own Grok plan, from SuperGrok or X Premium, and only their own chats use it. xAI lets people use their plan in other assistants. Its terms forbid sharing an account, and say nothing about home servers: https://x.ai/legal/terms-of-service", left: "Fenir forgot the sign-in but couldn't tell xAI. End it in the settings of your xAI account too." },
}

/** `id`: of this try. `problem`: why it ended without working. */
export type NowSigningIn = { id: string; worked: boolean; problem: string | null }
export interface Plan {
  name: string
  note: string
  left: string
  /** Whether people other than the owner may use a plan of their own. */
  others(): boolean
  /** Works at once. Turning it off refuses what others ask from then on and ends what is running for them. Their sign-ins stay saved until they sign out. */
  allowOthers(a: Access, on: boolean): void
  /** Whether this person may use a plan. Signing out works either way. */
  allowed(a: Access): boolean
  /** One at a time: a new one ends the person's earlier one. `code`: what the page at `url` shows, where nothing has to be brought back from it. `done` also settles when it is finished without `finish`. */
  startSignIn(a: Access): Promise<{ id: string; url: string; code?: string; done: Promise<void>; finish(address: string): Promise<void>; cancel(): void }>
  /** Finishes the sign-in this person started. An address from another one is refused, and the sign-in goes on. */
  finishSignIn(a: Access, address: string): Promise<void>
  /** The newest sign-in this person started. */
  nowSignIn(a: Access): NowSigningIn | null
  signOut(a: Access): Promise<{ revoked: boolean }>
  signedIn(a: Access): boolean
  ask(a: Access, r: AskRequest): Promise<Answer | Wait>
  models(a: Access, signal: AbortSignal): Promise<Model[]>
  /** One small question that needs a tool, to see that the plan answers and can call one. */
  check(a: Access, model: string, signal: AbortSignal): Promise<{ text: string; usedTool: boolean } | Wait>
  close(): void
}

type Running = { person: string; owner: boolean; stop: AbortController; paste(address: string): void; done: Promise<void> }
const cancelled = () => new Refused("The sign-in was cancelled")

/** Whether this is where the sign-in at `opened` ends, and not an earlier one. */
function belongs(address: string, opened: string): boolean {
  const at = URL.parse(address.trim()), want = new URL(opened).searchParams, end = URL.parse(want.get("redirect_uri") ?? "")
  return !!at && !!end && at.origin === end.origin && at.pathname === end.pathname && at.searchParams.get("state") === want.get("state")
}

export function openPlan(id: PlanId, server: Server, o: { giveUpAfterMs?: number; answerWithinMs?: number } = {}): Plan {
  const { provider, name, note, left, onePort, ...kind } = kinds[id], setting = `${id}-others`
  // Where no port is held, it lasts as long as the code does. The library looks at the time only between two requests, so one that stands still would hold it up for longer.
  const giveUpAfterMs = o.giveUpAfterMs ?? (onePort ? 10 * 60_000 : undefined), answerWithinMs = o.answerWithinMs ?? 30_000
  /** By person, or only one where it holds a port. */
  const running = new Map<string, Running>(), newest = new Map<string, NowSigningIn>()
  const slot = (a: Access) => (onePort ? "" : a.person)
  /** What each saved sign-in waits for, across all requests. */
  const queues = new Map<string, Promise<unknown>>()
  /** What people other than the owner are asking now. */
  const asking = new Set<AbortController>()
  const off = kind.others ? `The owner turned off ${name} plans for others.` : `The owner hasn't turned on ${name} plans for others.`
  const turnedOff = () => new Refused(off)

  const others = () => server.setting(setting, () => (kind.others ? "on" : "off")) === "on"
  /** Whether the person is the owner. A sign-in is used in the person's own space and nowhere else. */
  function ownSpace(a: Access): boolean {
    const p = server.db.prepare("SELECT role, space FROM people WHERE id = ?").get(a.person)
    server.space(a)
    if (p?.space !== a.space) throw new Refused(`A ${name} plan works only in the person's own space.`)
    return p.role === "owner"
  }
  const allowed = (a: Access) => ownSpace(a) || others()
  function engine(a: Access): Engine {
    if (!allowed(a)) throw turnedOff()
    return openPlanEngine(id, signInsOf(a))
  }

  /** Ends with a refusal if it is turned off meanwhile. */
  async function whileAllowed<T>(a: Access, signal: AbortSignal, f: (pi: Engine, signal: AbortSignal) => Promise<T>): Promise<T> {
    const pi = engine(a)
    if (ownSpace(a)) return f(pi, signal)
    const stop = new AbortController()
    asking.add(stop)
    try { return await f(pi, AbortSignal.any([signal, stop.signal])) } finally { asking.delete(stop) }
  }

  const aboutOf = (a: Access, provider: string) => `sign-in/${a.space}/${provider}`
  /** Null if one is saved that can't be opened. */
  function open(a: Access, provider: string): string | null | undefined {
    const row = server.space(a).prepare("SELECT sealed FROM sign_ins WHERE provider = ?").get(provider)
    if (!row) return undefined
    try { return server.secrets.unseal(row.sealed as string, aboutOf(a, provider)) } catch { return null }
  }

  function signInsOf(a: Access): SignIns {
    const about = (provider: string) => aboutOf(a, provider)
    // Without the key it was sealed with, it is as good as gone. They can sign in again.
    const read = (provider: string) => open(a, provider) ?? undefined
    function oneAtATime<T>(provider: string, f: () => Promise<T>): Promise<T> {
      const next = (queues.get(about(provider)) ?? Promise.resolve()).then(f)
      queues.set(about(provider), next.catch(() => {}))
      return next
    }
    return {
      read: async (provider) => read(provider),
      saved: async () => server.space(a).prepare("SELECT provider FROM sign_ins").all().map((r) => r.provider as string),
      change: (provider, f, signal) => oneAtATime(provider, async () => {
        signal?.throwIfAborted()
        const now = read(provider), next = await f(now)
        if (next === undefined) return now
        server.space(a).prepare("INSERT INTO sign_ins (provider, sealed) VALUES (?, ?) ON CONFLICT DO UPDATE SET sealed = excluded.sealed").run(provider, server.secrets.seal(next, about(provider)))
        return next
      }),
      remove: (provider) => oneAtATime(provider, async () => {
        const now = open(a, provider)
        server.space(a).prepare("DELETE FROM sign_ins WHERE provider = ?").run(provider)
        return now
      }),
    }
  }

  async function end(r: Running): Promise<void> {
    r.stop.abort(cancelled())
    await r.done.catch(() => {})
    await new Promise(setImmediate) // Pi lets go of its port just after
  }

  async function startSignIn(a: Access): ReturnType<Plan["startSignIn"]> {
    const pi = engine(a), earlier = running.get(slot(a))
    if (earlier && earlier.person !== a.person && !earlier.stop.signal.aborted) throw new Refused("Someone else is signing in. Try again in a few minutes.")
    const stop = new AbortController(), page = Promise.withResolvers<{ url: string; code?: string }>(), pasted = Promise.withResolvers<string>()
    const now: NowSigningIn = { id: randomUUID(), worked: false, problem: null }
    let opened: string | undefined
    const done = (async () => {
      if (earlier) await end(earlier)
      const endAfter = (ms: number, why = "The sign-in took too long. Start again.") => setTimeout(() => stop.abort(new Refused(why)), ms)
      let late = giveUpAfterMs === undefined ? endAfter(answerWithinMs, `${name} doesn't answer right now. Try again later.`) : endAfter(giveUpAfterMs)
      try {
        await pi.signIn({
          host: server.setting("host", randomUUID), signal: stop.signal, pasted: pasted.promise,
          open: (url, code, seconds) => { opened = url; if (giveUpAfterMs === undefined) { clearTimeout(late); if (seconds !== undefined) late = endAfter(seconds * 1000 + answerWithinMs) }; page.resolve({ url, ...(code === undefined ? {} : { code }) }) },
        })
        now.worked = true
      } finally { clearTimeout(late) }
    })()
    const mine: Running = {
      person: a.person, owner: ownSpace(a), stop, done,
      paste(address) {
        if (!opened || !belongs(address, opened)) throw new Refused("That address isn't from this sign-in. Copy the whole address from the newest sign-in page.")
        pasted.resolve(address)
      },
    }
    running.set(slot(a), mine)
    newest.set(a.person, now)
    done.catch((e: Error) => { now.problem = e instanceof Refused || e instanceof EngineError ? e.message : "Something went wrong on the server." }).finally(() => { if (running.get(slot(a)) === mine) running.delete(slot(a)) })
    // If it ends before there is an address, that is the answer.
    done.then(() => page.reject(cancelled()), page.reject)
    return { id: now.id, ...(await page.promise), done, finish: async (address) => { mine.paste(address); await done }, cancel: () => stop.abort(cancelled()) }
  }

  return {
    name, note, left, others, allowed,
    nowSignIn(a) { ownSpace(a); return newest.get(a.person) ?? null },
    allowOthers(a, on) {
      if (!ownSpace(a)) throw new Refused("Only the owner can change this.")
      server.changeSetting(setting, on ? "on" : "off")
      if (on) return
      for (const stop of asking) stop.abort(new EngineError("failed", off)) // not refused: it may have been sent, and then it counts
      for (const r of running.values()) if (!r.owner) r.stop.abort(turnedOff())
    },
    startSignIn,
    async finishSignIn(a, address) {
      engine(a)
      const mine = running.get(slot(a))
      if (mine?.person !== a.person) throw new Refused("No sign-in is running. Start again.")
      mine.paste(address)
      await mine.done
    },
    async signOut(a) {
      ownSpace(a)
      const mine = running.get(slot(a))
      if (mine?.person === a.person) await end(mine)
      newest.delete(a.person)
      return openPlanEngine(id, signInsOf(a)).signOut()
    },
    signedIn(a) {
      ownSpace(a)
      return typeof open(a, provider) === "string"
    },
    ask: async (a, r) => whileAllowed(a, r.signal, (pi, signal) => pi.ask({ ...r, signal })),
    models: (a, given) => whileAllowed(a, given, (pi, signal) => pi.models(signal)),
    check: (a, model, given) => whileAllowed(a, given, async (pi, signal) => {
      const word = randomBytes(4).toString("hex")
      const messages: Message[] = [{ from: "person", text: "Call the tool `word`, then answer with the word it gives you and nothing else." }]
      const tools = [{ name: "word", description: "Gives a word.", input: { type: "object", properties: {}, additionalProperties: false } }]
      const request = { model, system: "Do exactly what is asked.", messages, tools, signal, write() {}, heard() {} }
      const first = await pi.ask(request)
      if ("wait" in first) return first
      const call = first.calls[0]
      if (!call) return { text: first.text, usedTool: false }
      messages.push({ from: "model", kept: first.kept }, ...first.calls.map((c) => ({ from: "tool" as const, call: c.id, name: c.name, text: word })))
      const second = await pi.ask(request)
      return "wait" in second ? second : { text: second.text, usedTool: second.text.includes(word) }
    }),
    close() { for (const r of running.values()) r.stop.abort(cancelled()) },
  }
}
