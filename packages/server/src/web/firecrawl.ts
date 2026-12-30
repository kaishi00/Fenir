// The owner's own Firecrawl, which opens a page in a browser and gives its text.
// It follows redirects by itself, so what it gives counts only with the address
// where it ended, which the caller checks.
import { Refused } from "../commands.ts"
import { asked } from "./search.ts"

export type Drawn = { address: string; title?: string; text: string; links: string[] }
const longestMs = 30_000, mostLinks = 2000
const fields = (x: unknown): Record<string, unknown> => (typeof x === "object" && x !== null ? x as Record<string, unknown> : {})

/** `server`: where Firecrawl is. https://docs.firecrawl.dev/api-reference/endpoint/scrape */
export async function drawn(server: string, address: string, signal: AbortSignal, ms = longestMs): Promise<Drawn> {
  const ask = (version: string) => asked("Firecrawl", `${server}/${version}/scrape`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url: address, formats: ["markdown"], timeout: ms - 2000 }) }, signal, ms, async (res) => {
    if (res.status === 404) return undefined // an older one
    if (!res.ok) throw new Refused(`Firecrawl answered with the error ${res.status}.`)
    return fields(await res.json().catch(() => undefined))
  })
  const got = await ask("v2") ?? await ask("v1"), data = fields(got?.data), about = fields(data.metadata), text = data.markdown
  if (typeof text !== "string") throw new Refused("Firecrawl gave an answer that can't be read. Check that the address is right.")
  if (typeof about.url !== "string") throw new Refused("Firecrawl didn't say which address it ended at, so what it gave isn't used.")
  if (typeof about.statusCode === "number" && about.statusCode > 299) throw new Refused(`The site answered with the error ${about.statusCode}.`)
  return { address: about.url, ...(typeof about.title === "string" ? { title: about.title } : {}), text, links: [...new Set([...text.matchAll(/\]\((https?:\/\/(?:[^\s()]|\([^\s()]*\))+)/g)].map((m) => m[1]!))].slice(0, mostLinks) }
}
