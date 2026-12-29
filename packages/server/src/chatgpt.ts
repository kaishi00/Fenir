// The owner's ChatGPT plan. OpenAI's terms tie a sign-in to the person who made
// it, so it stays in the owner's own space and answers only them.
import { randomBytes, randomUUID } from "node:crypto"
import { openChatGPTEngine, type Answer, type AskRequest, type Engine, type Message, type SignIns, type Wait } from "@fenir/engine"
import { Refused } from "./commands.ts"
import type { Access, Server } from "./storage.ts"

export interface ChatGPT {
  /** One at a time: a new one ends the person's earlier one. `done` also settles when their browser reaches this computer by itself. */
  startSignIn(a: Access): Promise<{ url: string; done: Promise<void>; finish(address: string): Promise<void>; cancel(): void }>
  /** Finishes the sign-in this person started. An address from another one is refused, and the sign-in goes on. */
  finishSignIn(a: Access, address: string): Promise<void>
  signOut(a: Access): Promise<{ revoked: boolean }>
  signedIn(a: Access): boolean
  ask(a: Access, r: AskRequest): Promise<Answer | Wait>
  models(a: Access): string[]
  /** One small question that needs a tool, to see that the plan answers and can call one. */
  check(a: Access, model: string, signal: AbortSignal): Promise<{ text: string; usedTool: boolean } | Wait>
  close(): void
}

type Running = { person: string; cancel(): void; paste(address: string): void; done: Promise<void> }

/** Whether this is where the sign-in at `opened` ends, and not an earlier one. */
function belongs(address: string, opened: string): boolean {
  const at = URL.parse(address.trim()), want = new URL(opened).searchParams, end = URL.parse(want.get("redirect_uri") ?? "")
  return !!at && !!end && at.origin === end.origin && at.pathname === end.pathname && at.searchParams.get("state") === want.get("state")
}

export function openChatGPT(server: Server, o: { giveUpAfterMs?: number } = {}): ChatGPT {
  const giveUpAfterMs = o.giveUpAfterMs ?? 10 * 60_000
  let running: Running | undefined
  /** What each saved sign-in waits for, across all requests. */
  const queues = new Map<string, Promise<unknown>>()

  function engine(a: Access): Engine {
    const p = server.db.prepare("SELECT role, space FROM people WHERE id = ?").get(a.person)
    server.space(a)
    if (p?.role !== "owner" || p.space !== a.space) throw new Refused("owner-only")
    return openChatGPTEngine(signInsOf(a))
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
    r.cancel()
    await r.done.catch(() => {})
    await new Promise(setImmediate) // Pi lets go of its port just after
  }

  async function startSignIn(a: Access): ReturnType<ChatGPT["startSignIn"]> {
    const pi = engine(a)
    if (running && running.person !== a.person) throw new Refused("Someone else is signing in. Try again in a few minutes.")
    const stop = new AbortController(), url = Promise.withResolvers<string>(), pasted = Promise.withResolvers<string>()
    const earlier = running
    let opened: string | undefined
    const done = (async () => {
      if (earlier) await end(earlier)
      const late = setTimeout(() => stop.abort(new Refused("The sign-in took too long. Start again.")), giveUpAfterMs)
      try {
        await pi.signIn({
          host: server.setting("host", randomUUID), signal: stop.signal, pasted: pasted.promise,
          open: (u) => { opened = u; url.resolve(u) },
        })
      } finally { clearTimeout(late) }
    })()
    const mine: Running = {
      person: a.person, done, cancel: () => stop.abort(new Refused("The sign-in was cancelled")),
      paste(address) {
        if (!opened || !belongs(address, opened)) throw new Refused("That address isn't from this sign-in. Copy the whole address from the newest sign-in page.")
        pasted.resolve(address)
      },
    }
    running = mine
    done.catch(() => {}).finally(() => { if (running === mine) running = undefined })
    // If it ends before there is an address, that is the answer.
    done.then(() => url.reject(new Refused("The sign-in was cancelled")), url.reject)
    return { url: await url.promise, done, finish: async (address) => { mine.paste(address); await done }, cancel: mine.cancel }
  }

  return {
    startSignIn,
    async finishSignIn(a, address) {
      engine(a)
      if (running?.person !== a.person) throw new Refused("No sign-in is running. Start again.")
      running.paste(address)
      await running.done
    },
    async signOut(a) {
      const pi = engine(a)
      if (running?.person === a.person) await end(running)
      return pi.signOut()
    },
    signedIn(a) {
      engine(a)
      return typeof open(a, "openai") === "string"
    },
    ask: async (a, r) => engine(a).ask(r),
    models: (a) => engine(a).models(),
    async check(a, model, signal) {
      const pi = engine(a), word = randomBytes(4).toString("hex")
      const messages: Message[] = [{ from: "person", text: "Call the tool `word`, then answer with the word it gives you and nothing else." }]
      const tools = [{ name: "word", description: "Gives a word.", input: { type: "object", properties: {}, additionalProperties: false } }]
      const request = { model, system: "Do exactly what is asked.", messages, tools, signal }
      const first = await pi.ask(request)
      if ("wait" in first) return first
      const call = first.calls[0]
      if (!call) return { text: first.text, usedTool: false }
      messages.push({ from: "model", kept: first.kept }, ...first.calls.map((c) => ({ from: "tool" as const, call: c.id, name: c.name, text: word })))
      const second = await pi.ask(request)
      return "wait" in second ? second : { text: second.text, usedTool: second.text.includes(word) }
    },
    close: () => running?.cancel(),
  }
}
