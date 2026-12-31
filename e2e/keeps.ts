// What a provider still has of the requests it has read, and so charges less for. Each finds it in its own way, and one that
// isn't told what it needs finds nothing, though the request begins the same. That fault shows in no answer, only in the count.
import type { Asked } from "./provider.ts"

/** `chat`: it looks only among the requests that name the same chat, OpenAI in the body and OpenRouter in a header. `marks`: it keeps and finds only what ends at a mark. */
export type Finds = { chat?: "key" | "session"; marks?: true }
export type Read = { input: number; cached: number }
type Block = { text: string; marked: boolean }

/** It keeps nothing shorter than this. */
const least = 1024
/** How far before a mark it looks for what it kept. */
const back = 20

function block(x: unknown): Block {
  let marked = false
  return { text: JSON.stringify(x, (k, v) => { if (k !== "cache_control") return v; marked = true }), marked }
}
/** A request in the order a provider reads it. A text alone is the same as one block of it. */
function blocksOf(body: any): Block[] {
  const { messages, input, contents, tools = [], system = [], prompt_cache_key: _, ...rest } = body
  const turns = (messages ?? input ?? contents).flatMap(({ content, parts, ...m }: any) => {
    const all = content ?? parts ?? []
    return all.length ? (typeof all === "string" ? [{ type: "text", text: all }] : all).map((part: unknown) => block({ ...m, part })) : [block(m)]
  })
  return [block(rest), ...tools.map(block), ...[system].flat().map(block), ...turns]
}

/** A provider's memory, empty at first. Gives what each request takes, and how much of that it had read before. */
export function keeps(finds: Finds = {}): (r: Pick<Asked, "body" | "session">) => Read {
  const kept = new Map<string, string[][]>()
  return ({ body, session }) => {
    const all = blocksOf(body), texts = all.map((b) => b.text), size = (n: number) => Math.ceil(texts.slice(0, n).join("").length / 4)
    const chat = finds.chat ? (finds.chat === "key" ? body.prompt_cache_key : session) : "all"
    if (chat === undefined) return { input: size(all.length), cached: 0 }
    const ends = finds.marks ? all.flatMap((b, i) => (b.marked ? [i + 1] : [])) : [all.length], before = kept.get(chat) ?? []
    let same = 0
    for (const old of before) {
      const differs = old.findIndex((x, i) => x !== texts[i]), n = differs < 0 ? old.length : differs
      if (!finds.marks || (n === old.length && ends.some((end) => n <= end && end - n <= back))) same = Math.max(same, n)
    }
    kept.set(chat, [...before, ...ends.map((end) => texts.slice(0, end))])
    return { input: size(all.length), cached: size(same) < least ? 0 : size(same) }
  }
}
