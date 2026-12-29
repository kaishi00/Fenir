// The owner's ChatGPT plan. OpenAI's terms tie a sign-in to the person who made
// it, so it stays in the owner's own space and answers only them.
import { randomUUID } from "node:crypto"
import { openChatGPTEngine, type Answer, type AskRequest, type Engine, type SignIns, type Wait } from "@fenir/engine"
import { Refused } from "./commands.ts"
import type { Access, Server } from "./storage.ts"

export interface ChatGPT {
  /** One at a time: a new one ends the person's earlier one. `done` also settles when their browser reaches this computer by itself. */
  startSignIn(a: Access): Promise<{ url: string; done: Promise<void>; finish(address: string): Promise<void>; cancel(): void }>
  /** Finishes the sign-in this person started. */
  finishSignIn(a: Access, address: string): Promise<void>
  signOut(a: Access): Promise<{ revoked: boolean }>
  signedIn(a: Access): boolean
  ask(a: Access, r: AskRequest): Promise<Answer | Wait>
  close(): void
}

type Running = { person: string; cancel(): void; paste(address: string): void; done: Promise<void> }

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

  function signInsOf(a: Access): SignIns {
    const about = (provider: string) => `sign-in/${a.space}/${provider}`
    function read(provider: string): string | undefined {
      const row = server.space(a).prepare("SELECT sealed FROM sign_ins WHERE provider = ?").get(provider)
      if (!row) return undefined
      // Without the key it was sealed with, it is as good as gone. They can sign in again.
      try { return server.secrets.unseal(row.sealed as string, about(provider)) } catch { return undefined }
    }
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
        const now = read(provider)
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
    const done = (async () => {
      if (earlier) await end(earlier)
      const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(giveUpAfterMs)])
      await pi.signIn({ host: server.setting("host", randomUUID), signal, open: url.resolve, pasted: pasted.promise })
    })()
    const mine: Running = { person: a.person, done, paste: pasted.resolve, cancel: () => stop.abort(new Refused("The sign-in was cancelled")) }
    running = mine
    done.catch(() => {}).finally(() => { if (running === mine) running = undefined })
    // If it ends before there is an address, that is the answer.
    done.then(() => url.reject(new Refused("The sign-in was cancelled")), url.reject)
    return { url: await url.promise, done, finish: (address) => { mine.paste(address); return done }, cancel: mine.cancel }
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
      return server.space(a).prepare("SELECT 1 FROM sign_ins WHERE provider = 'openai'").get() !== undefined
    },
    ask: async (a, r) => engine(a).ask(r),
    close: () => running?.cancel(),
  }
}
