// The model that the jobs are tried with: one from an account in a data folder of Fenir. The folder is only read, so its
// server can go on, and the key stays in memory. Each request is noted with what it took and how long it had to wait.
import fs from "node:fs"
import path from "node:path"
import { openEndpoint } from "../../../packages/engine/src/pi.ts"
import { providers, type Provider, type Style } from "../../../packages/engine/src/providers.ts"
import { EngineError, type Answer, type Asker, type AskRequest, type Model } from "../../../packages/engine/src/types.ts"
import { openSecrets } from "../../../packages/server/src/secrets.ts"
import { openToRead } from "../../../packages/server/src/storage.ts"

export type Asked = { model: string; run: string; at: number; /** Milliseconds: until it could be sent, and then until the answer. */ waited: number; took: number; input: number; output: number; cached: number; /** Nobody said what it took, so `input` and `output` are our guess, and this is the most it can have been. That counts for the limit. */ atMost?: number; end: string }
export type Account = { models: Model[]; asker(run: string): Asker; spent(): number; asked: Asked[] }

/** The first account whose name has `name` in it. */
export function accountIn(dir: string, name: string): Asker {
  const secrets = openSecrets(dir), house = openToRead(path.join(dir, "server.db"))
  try {
    for (const { space } of house.prepare("SELECT space FROM people").all() as { space: string }[]) {
      const file = path.join(dir, "spaces", space, "space.db")
      if (!fs.existsSync(file)) continue
      const db = openToRead(file)
      try {
        const row = (db.prepare("SELECT id, kind, provider, name, address, sealed FROM accounts WHERE sealed IS NOT NULL").all() as { id: string; kind: string; provider: string; name: string; address: string; sealed: string }[]).find((r) => r.name.toLowerCase().includes(name.toLowerCase()))
        if (!row) continue
        const to = { id: row.id, name: row.name, key: secrets.unseal(row.sealed, `account/${space}/${row.id}`) }
        return openEndpoint(row.kind === "key" ? { ...to, provider: row.provider as Provider, address: providers[row.provider as Provider].address } : { ...to, style: row.provider as Style, address: row.address })
      } finally { db.close() }
    }
  } finally { house.close() }
  throw new Error(`No account there has "${name}" in its name and a key.`)
}

/** The longest answer that a model can give, thinking and calls too, as its provider says. Only these can be tried, since the limit holds only with that. */
const longest: Record<string, number> = { "glm-5.4": 131_072, dry: 0 }
/** The most that a request can hold. A token is a byte or more, and what stands between the messages takes a few. */
const sizeOf = (r: AskRequest) => Buffer.byteLength(JSON.stringify([r.system, r.messages, r.tools])) + 1000 + 50 * (r.messages.length + r.tools.length)
export function longestOf(model: string): number {
  const n = longest[model]
  if (n === undefined) throw new Error(`Say in account.ts how long an answer of ${model} can get, or the limit wouldn't hold.`)
  return n
}
/** `most`: tokens in all, those of earlier runs in `log` too. What each request on its way can take at most is kept free, so the limit holds whatever comes. `atOnce`: requests. Nothing was read when a provider says "too often", so that one is sent again. */
export async function counted(from: Asker, o: { log: string; most: number; atOnce: number; pauses?: number[] }): Promise<Account> {
  const asked: Asked[] = fs.existsSync(o.log) ? fs.readFileSync(o.log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []
  const spent = () => asked.reduce((n, r) => n + (r.atMost ?? r.input + r.output), 0), pauses = o.pauses ?? [10_000, 20_000, 40_000, 60_000, 90_000, 120_000]
  let free = o.atOnce, held = 0
  const queue: (() => void)[] = []
  const enter = (signal: AbortSignal) => new Promise<void>((ok, no) => {
    if (free > 0) { free--; return ok() }
    const mine = () => { signal.removeEventListener("abort", gone); ok() }, gone = () => { queue.splice(queue.indexOf(mine), 1); no(signal.reason) }
    queue.push(mine)
    signal.addEventListener("abort", gone, { once: true })
  })
  const leave = () => { const next = queue.shift(); if (next) next(); else free++ }
  const models = await from.models(AbortSignal.timeout(60_000))
  return {
    models, spent, asked,
    asker: (run) => ({
      models: async () => models,
      async ask(r: AskRequest) {
        const at = Date.now()
        let sent = at, a: Answer | undefined, end = "done", holds = 0
        const size = sizeOf(r), most = size + longestOf(r.model)
        await enter(r.signal)
        try {
          for (let tries = 0; ; tries++) {
            if (!holds) {
              if (spent() + held + most > o.most) throw new Error("The tokens for this are used up.")
              held += holds = most
            }
            sent = Date.now()
            try {
              const got = await from.ask(r)
              if (!("wait" in got)) a = got
              return got
            } catch (e) {
              if (!(e instanceof EngineError && e.status === 429) || tries >= pauses.length) throw e
              await new Promise<void>((ok, no) => { const t = setTimeout(ok, pauses[tries]); r.signal.addEventListener("abort", () => { clearTimeout(t); no(r.signal.reason) }, { once: true }) })
            }
          }
        } catch (e) { end = r.signal.aborted ? "stopped" : (e as Error).message.slice(0, 200); throw e } finally {
          leave()
          held -= holds
          const known = a?.tokens, unsure = !known && holds > 0
          const one: Asked = { model: r.model, run, at, waited: sent - at, took: Date.now() - sent, input: known?.input ?? (unsure ? Math.ceil(size / 4) : 0), output: known?.output ?? 0, cached: known?.cached ?? 0, ...(unsure ? { atMost: holds } : {}), end }
          asked.push(one)
          fs.appendFileSync(o.log, `${JSON.stringify(one)}\n`)
        }
      },
    }),
  }
}
