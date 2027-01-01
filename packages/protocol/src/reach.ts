// What a phone scans to find a server and get in, as the web app shows it. All
// of it is behind the #, as in an invitation's link.
export type AppLink = {
  /** Who the server is, if it is reached without an address. */
  key: string | null
  relay: string | null
  /** Where it was reached straight when this was made. */
  at: string[]
  address: string | null
  /** An invitation's or the set-up's code. None when it only says where Fenir is. */
  code: string | null
}
const start = "fenir://open#"
const isKey = (x: string) => /^[0-9a-f]{64}$/.test(x), isPlace = (x: string) => /^(\d{1,3}(\.\d{1,3}){3}|\[[0-9a-f:.]+\]):\d{1,5}$/i.test(x)
const isUrl = (x: string, schemes: RegExp) => schemes.test(URL.parse(x)?.protocol ?? "")

export function appLink(x: AppLink): string {
  const all: [string, string][] = [...(x.key ? [["k", x.key]] as [string, string][] : []), ...(x.relay ? [["r", x.relay]] as [string, string][] : []), ...x.at.map((a): [string, string] => ["a", a]), ...(x.address ? [["u", x.address]] as [string, string][] : []), ...(x.code ? [["c", x.code]] as [string, string][] : [])]
  return start + new URLSearchParams(all).toString()
}
/** Nothing if it isn't one, or doesn't say where Fenir is. */
export function parseAppLink(link: string): AppLink | undefined {
  if (!link.startsWith(start)) return undefined
  const all = new URLSearchParams(link.slice(start.length)), [key, relay, address, code] = ["k", "r", "u", "c"].map((k) => all.get(k)) as (string | null)[], at = all.getAll("a")
  if (!(key || address) || (key && !isKey(key)) || (relay && !isUrl(relay, /^https?:$/)) || (address && !isUrl(address, /^https?:$/)) || !at.every(isPlace)) return undefined
  return { key: key ?? null, relay: relay ?? null, at, address: address ?? null, code: code ?? null }
}
