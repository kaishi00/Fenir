// Finding someone's Fenir from what they typed, and telling its pages from everyone else's.

/** Where to look, in order. Whoever types no http:// gets the encrypted one if there is one. */
export function places(typed: string): string[] {
  const s = typed.trim(), named = /^https?:\/\//i.test(s)
  if (!s || (!named && /^[a-z][a-z0-9+.-]*:(?!\d+(\/|$))/i.test(s))) return []
  return (named ? [s] : [`https://${s}`, `http://${s}`]).flatMap((a) => { const u = URL.parse(a); return u?.hostname && !u.username ? [u.origin] : [] })
}

/** It answers encrypted, but nobody vouches for it. Trying without encryption would hide that. */
export class Untrusted extends Error {}

/** The first of them where a Fenir with its pages answers. It says so itself, so a router's page or another program isn't taken for one. */
export async function find(typed: string, ask: typeof fetch = fetch, ms = 8000): Promise<string | undefined> {
  for (const at of places(typed)) {
    try {
      const res = await ask(`${at}/v1/house`, { signal: AbortSignal.timeout(ms), redirect: "error" }), house = await res.json() as { setUp?: unknown } | null
      if (!res.ok || typeof house?.setUp !== "boolean") continue
      const first = await ask(`${at}/`, { signal: AbortSignal.timeout(ms), redirect: "error" })
      await first.body?.cancel()
      if (first.ok) return at
    } catch (e) {
      const { message, cause } = e as Error & { cause?: { code?: string } }
      if (/CERT|VERIFY|SELF_SIGNED/.test(`${message} ${cause?.code ?? ""}`)) throw new Untrusted()
    }
  }
}

/** Where to begin at `at`: an invitation or another link to a page of it that was pasted opens that page. */
export function startOf(typed: string, at: string): string {
  const s = typed.trim(), u = URL.parse(/^https?:\/\//i.test(s) ? s : `${new URL(at).protocol}//${s}`)
  return u?.origin === at ? u.href : at
}

/** What a link leads to: Fenir itself, something for the computer's own browser or mail program, or nothing that may be opened. */
export function leads(to: string, fenir: string | undefined): "fenir" | "outside" | "nowhere" {
  const u = URL.parse(to)
  if (u && fenir && u.origin === fenir) return "fenir"
  return u && ["http:", "https:", "mailto:"].includes(u.protocol) ? "outside" : "nowhere"
}
