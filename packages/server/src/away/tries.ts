// Whether the owner's own address leads to this Fenir, asked from its own computer. Some routers don't let a computer
// at home reach the home's public address, so a no from here isn't always one for a phone outside.
type Tried = { works: true } | { works: false; why: string }

const whys: [RegExp, string][] = [
  [/^(ENOTFOUND|EAI_)/, "The name isn't known on the internet. Its DNS entry is missing, or is new and not known everywhere yet."],
  [/^(ECONNREFUSED|ECONNRESET|UND_ERR_SOCKET)$/, "Nothing answers at that address and port. What passes requests on to Fenir doesn't run there, or a port isn't passed on."],
  [/^(EHOSTUNREACH|ENETUNREACH|ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT)$/, "No answer came. A firewall or the router may be in the way, or that computer is off."],
  [/CERT|SELF_SIGNED|ALTNAME|UNABLE_TO|ERR_SSL|ERR_TLS/, "Its HTTPS certificate isn't valid for this name: it is missing, expired, or made for another one."],
]

export async function tries(address: string, key: string | null, signal: AbortSignal, ms = 10_000): Promise<Tried> {
  const no = (why: string): Tried => ({ works: false, why })
  try {
    const res = await fetch(new URL("/v1/house", address), { signal: AbortSignal.any([signal, AbortSignal.timeout(ms)]), redirect: "manual", headers: { connection: "close" } })
    if (res.status !== 200) { await res.body?.cancel(); return no(`Something answers there, but with ${res.status} instead of Fenir's page. What passes requests on may not reach Fenir.`) }
    const said = await res.json().catch((e: unknown) => { if (!(e instanceof SyntaxError)) throw e }) as { setUp?: unknown; key?: unknown } | null | undefined
    if (typeof said?.setUp !== "boolean") return no("What answers there isn't Fenir.")
    return said.key === key || key === null ? { works: true } : no("It leads to another Fenir than this one.")
  } catch (e) {
    signal.throwIfAborted()
    const { code = "", name } = ((e as Error).cause ?? e) as NodeJS.ErrnoException
    return no(name === "TimeoutError" ? whys[2]![1] : whys.find(([is]) => is.test(code))?.[1] ?? `It can't be reached${code ? ` (${code})` : ""}.`)
  }
}
