// Signing in with a code (RFC 8628): the person agrees on the provider's page, on any device, and this asks until they did.
// The library has this too, but there a connection that breaks once ends the sign-in, though its code is still good.
import { passing } from "./providers.ts"
import { EngineError } from "./types.ts"

export type Device = { name: string; codeAt: string; tokenAt: string; client: string; scope: string }
export type Tokens = { access: string; refresh: string; expires: number }

/** An answer that came, or undefined if none did that says anything: no connection, one that stood still, or a server that is down or busy. */
async function post(at: string, fields: Record<string, string>, signal: AbortSignal, withinMs: number): Promise<{ status: number; body: any } | undefined> {
  try {
    const r = await fetch(at, { method: "POST", headers: { accept: "application/json" }, body: new URLSearchParams(fields), redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(withinMs)]) })
    const body = await r.json().catch((e) => { if (r.ok) throw e; return {} })
    return passing(r.status) ? undefined : { status: r.status, body: body ?? {} }
  } catch {
    signal.throwIfAborted()
    return undefined
  }
}
const pause = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  const stop = () => { clearTimeout(timer); reject(signal.reason) }, timer = setTimeout(() => { signal.removeEventListener("abort", stop); resolve() }, ms)
  if (signal.aborted) stop(); else signal.addEventListener("abort", stop, { once: true })
})
const ended = (why: string) => new EngineError("sign-in-failed", `The sign-in didn't work: ${why}. Start again.`)
const some = (x: unknown): string | undefined => (typeof x === "string" && x ? x : undefined)
const over = (x: unknown): number | undefined => (typeof x === "number" && Number.isFinite(x) && x > 0 ? x : undefined)

/** What the provider says can hold secrets, so only what is known to be safe goes on. `withinMs`: how long one request may stand still. */
export async function signInWithCode(d: Device, signal: AbortSignal, open: (url: string, code: string) => void, withinMs = 10_000): Promise<Tokens> {
  const strange = `${d.name} gave an unexpected answer`
  const given = await post(d.codeAt, { client_id: d.client, scope: d.scope }, signal, withinMs)
  // Nothing has happened then, so it is safe to start again, which the app does for as long as the person waits there.
  if (!given) throw new EngineError("sign-in-failed", `${d.name} doesn't answer right now.`, undefined, { passes: true })
  if (given.status !== 200) throw ended(`${d.name} answered with an error (${given.status})`)
  const device = some(given.body.device_code), code = some(given.body.user_code), url = some(given.body.verification_uri_complete) ?? some(given.body.verification_uri), lasts = over(given.body.expires_in)
  if (!device || !code || !lasts || URL.parse(url ?? "")?.protocol !== "https:") throw ended(strange)
  const end = Date.now() + lasts * 1000
  /** Whether an answer got lost that may have been the sign-in itself. Any that says it still waits shows that it wasn't. */
  let lost = false
  const unknown = () => new EngineError("sign-in-failed", `The connection to ${d.name} broke while it answered, so the sign-in may have worked there without Fenir hearing of it. Nothing is saved here. Start again, which is safe.`)
  const late = () => (lost ? unknown() : new EngineError("sign-in-failed", "The sign-in took too long. Start again."))
  let every = Math.max(1, over(given.body.interval) ?? 5) * 1000
  open(url!, code)
  for (;;) {
    await pause(Math.min(every, Math.max(0, end - Date.now())), signal)
    const left = end - Date.now()
    if (left <= 0) throw late()
    const r = await post(d.tokenAt, { grant_type: "urn:ietf:params:oauth:grant-type:device_code", client_id: d.client, device_code: device }, signal, Math.min(withinMs, left))
    if (!r) {
      // RFC 8628, 3.5, says to ask again after a connection that broke, only less often. A code works once, so that never makes a second sign-in.
      lost = true
      every = Math.max(every, Math.min(every * 2, 30_000))
      continue
    }
    if (r.status === 200) {
      const access = some(r.body.access_token), refresh = some(r.body.refresh_token)
      if (!access || !refresh) throw ended(strange)
      return { access, refresh, expires: Date.now() + (over(r.body.expires_in) ?? 3600) * 1000 - 5 * 60_000 } // it is renewed a little before its end, as the library does
    }
    const no = r.body.error
    if (no === "authorization_pending") lost = false
    else if (no === "slow_down") { lost = false; every = Math.max(every + 5000, (over(r.body.interval) ?? 0) * 1000) }
    else if (no === "access_denied" || no === "authorization_denied") throw ended(`it was refused on ${d.name}'s page`)
    // Nothing else says what became of an answer that got lost.
    else if (lost || no === "expired_token") throw late()
    else throw ended(`${d.name} answered with an error (${r.status})`)
  }
}
