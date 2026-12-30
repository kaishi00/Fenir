// What a person's bots remember: the memory page, and the button on a message.
import { id, integer, list, object, oneOf, text, type Memory } from "@fenir/protocol"
import { dayIn, parseZone } from "../days.ts"
import { BadRequest, route, type Context } from "../http.ts"
import { NotFound } from "../storage.ts"

/** All of it is the asking person's own. */
const account = (c: Context) => { const person = c.person(); return c.server.access(person, c.server.personalSpace(person)) }

route("memories", "GET", "/v1/bots/:bot/memory", (c) => c.memory.list(account(c), c.params.bot!, { words: c.query.get("words") || undefined, before: c.query.get("before") ?? undefined }))
/** `message`: the one it comes from. The app makes the ID, so that asking again saves nothing twice. */
route("memory-add", "POST", "/v1/bots/:bot/memory", async (c) => {
  const a = account(c), bot = c.params.bot!, b = object(c.body, "body"), message = b.message === undefined ? undefined : id(b.message, "message")
  const source = message === undefined ? {} : { message, chat: c.chats.chatOf(a, message) }
  const { memory } = await c.memory.add(a, bot, { id: id(b.id), text: text(b.text, "text"), basis: "said", ...source })
  return { memory: await c.memory.one(a, bot, memory.id) }
})
route("memory-correct", "PATCH", "/v1/bots/:bot/memory/:memory", async (c) => {
  const a = account(c), bot = c.params.bot!, b = object(c.body, "body"), now = text(b.text, "text"), fresh = { id: id(b.id), text: now, basis: "said" as const }
  const old = await c.memory.one(a, bot, c.params.memory!).catch(async (e: unknown) => { if (e instanceof NotFound) { const memory = await c.memory.corrected(a, bot, fresh); if (memory) return { memory } } throw e })
  if ("memory" in old) return old
  const { id: made } = await c.memory.replace(a, bot, [old.id], { ...fresh, ...(old.applies === null ? {} : { applies: old.applies }) }, now)
  return { memory: await c.memory.one(a, bot, made) }
})
route("memory-undo", "POST", "/v1/bots/:bot/memory/:memory/undo", async (c) => { await c.memory.undo(account(c), c.params.bot!, c.params.memory!) })

/** What forgetting it would hide besides the words it is from. */
route("memory-places", "GET", "/v1/bots/:bot/memory/:memory/places", (c) => c.memory.places(account(c), c.params.bot!, c.params.memory!))
/** `keep`: places that aren't about it. `until`: how long it can be taken back, null once it can't. */
route("memory-forget", "DELETE", "/v1/bots/:bot/memory/:memory", (c) => {
  const keep = c.body === undefined ? undefined : object(c.body, "body").keep
  return c.memory.forget(account(c), c.params.bot!, [c.params.memory!], { keep: keep === undefined ? undefined : list(keep, "keep", (x) => { const p = object(x, "place"); return { message: id(p.message, "message"), start: integer(p.start, "start"), length: integer(p.length, "length") } }) })
})
route("memory-forget-undo", "POST", "/v1/bots/:bot/forgets/:forget/undo", async (c) => { await c.memory.undoForget(account(c), c.params.bot!, c.params.forget!) })

/** The person's answer to what a bot may not save or forget by itself. */
route("ask", "POST", "/v1/asks/:ask", async (c) => ({ ask: await c.asks.answer(account(c), c.params.ask!, oneOf(object(c.body, "body").answer, "answer", ["done", "declined"])) }))

/** Everything, to keep or to take elsewhere. `zone`: whose days it is written in, such as Europe/Berlin. */
route("memory-download", "GET", "/v1/memory/download", async (c) => {
  const a = account(c), as = oneOf(c.query.get("as") ?? "json", "as", ["json", "markdown"]), zone = parseZone(c.query.get("zone"))
  const bots = await Promise.all(c.chats.bots(a).map(async (bot) => {
    const memories: Memory[] = []
    for (let before: string | undefined; ;) {
      const { memories: some, next } = await c.memory.list(a, bot.id, { before })
      memories.push(...some)
      if (next === null) return { id: bot.id, name: bot.name, memories }
      before = next
    }
  }))
  if (as === "json") return { bots }
  const line = (m: { text: string; created: number }) => `${m.text} (${dayIn(zone, m.created)})`
  return { markdown: `# What Fenir's bots remember\n${bots.map((b) => `\n## ${b.name}\n\n${b.memories.map((m) => `- ${line(m)}\n${m.applies === null ? "" : `  - Only for: ${m.applies}\n`}${m.history.map((h) => `  - Before: ${line(h)}\n`).join("")}`).join("") || "Nothing yet.\n"}`).join("")}` }
})

/** Whether Fenir also finds what says the same in other words, and how far its download is. */
route("meaning", "GET", "/v1/meaning", (c) => { c.person(); return c.meaning.state() })
route("meaning-allow", "PUT", "/v1/meaning", async (c) => {
  const person = c.person(), { on } = object(c.body, "body")
  if (typeof on !== "boolean") throw new BadRequest("on has to be true or false")
  await c.meaning.allow(person, on)
  return c.meaning.state()
})
