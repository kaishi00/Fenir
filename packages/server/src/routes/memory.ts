// What a person's bots remember: the memory page, and the button on a message.
import { id, object, oneOf, text, type Memory } from "@fenir/protocol"
import { dayIn, parseZone } from "../days.ts"
import { route, type Context } from "../http.ts"

/** All of it is the asking person's own. */
const account = (c: Context) => { const person = c.person(); return c.server.access(person, c.server.personalSpace(person)) }

route("memories", "GET", "/v1/bots/:bot/memory", (c) => c.memory.list(account(c), c.params.bot!, { words: c.query.get("words") || undefined, before: c.query.get("before") ?? undefined }))
/** `message`: the one it comes from. The app makes the ID, so that asking again saves nothing twice. */
route("memory-add", "POST", "/v1/bots/:bot/memory", (c) => {
  const a = account(c), bot = c.params.bot!, b = object(c.body, "body"), message = b.message === undefined ? undefined : id(b.message, "message")
  const source = message === undefined ? {} : { message, chat: c.chats.chatOf(a, message) }
  const { memory } = c.memory.add(a, bot, { id: id(b.id), text: text(b.text, "text"), basis: "said", ...source })
  return { memory: c.memory.one(a, bot, memory.id) }
})
route("memory-correct", "PATCH", "/v1/bots/:bot/memory/:memory", (c) => {
  const a = account(c), bot = c.params.bot!, b = object(c.body, "body"), old = c.memory.one(a, bot, c.params.memory!), now = text(b.text, "text")
  const { id: made } = c.memory.replace(a, bot, [old.id], { id: id(b.id), text: now, basis: "said", ...(old.applies === null ? {} : { applies: old.applies }) }, now)
  return { memory: c.memory.one(a, bot, made) }
})
route("memory-undo", "POST", "/v1/bots/:bot/memory/:memory/undo", (c) => { c.memory.undo(account(c), c.params.bot!, c.params.memory!) })

/** Everything, to keep or to take elsewhere. `zone`: whose days it is written in, such as Europe/Berlin. */
route("memory-download", "GET", "/v1/memory/download", (c) => {
  const a = account(c), as = oneOf(c.query.get("as") ?? "json", "as", ["json", "markdown"]), zone = parseZone(c.query.get("zone"))
  const bots = c.chats.bots(a).map((bot) => {
    const memories: Memory[] = []
    for (let before: string | undefined; ;) {
      const { memories: some, next } = c.memory.list(a, bot.id, { before })
      memories.push(...some)
      if (next === null) return { id: bot.id, name: bot.name, memories }
      before = next
    }
  })
  if (as === "json") return { bots }
  const line = (m: { text: string; created: number }) => `${m.text} (${dayIn(zone, m.created)})`
  return { markdown: `# What Fenir's bots remember\n${bots.map((b) => `\n## ${b.name}\n\n${b.memories.map((m) => `- ${line(m)}\n${m.applies === null ? "" : `  - Only for: ${m.applies}\n`}${m.history.map((h) => `  - Before: ${line(h)}\n`).join("")}`).join("") || "Nothing yet.\n"}`).join("")}` }
})
