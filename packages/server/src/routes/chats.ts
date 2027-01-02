// Chats, their messages, and the connection that keeps an app current.
import { pipeline, Readable } from "node:stream"
import { bad, hows, id, list, object, oneOf, parseChoice, text, type How } from "@fenir/protocol"
import { parseZone } from "../days.ts"
import { onlyToSave, route, Stream, type Context } from "../http.ts"

/** All of it is the asking person's own. */
const account = (c: Context) => { const person = c.person(); return c.server.access(person, c.server.personalSpace(person)) }

route("updates", "GET", "/v1/updates", (c) => {
  const session = c.session()
  // A browser that reconnects by itself sends the newer place in the header.
  const after = c.lastEventId ?? c.query.get("after") ?? undefined
  return new Stream((res) => c.updates.connect(res, session, () => { try { return c.session().id === session.id } catch { return false } }, after))
})

route("chats", "GET", "/v1/chats", (c) => c.chats.list(account(c), c.query.get("before") ?? undefined))
route("chat-make", "POST", "/v1/chats", (c) => {
  const a = account(c), b = object(c.body, "body"), model = b.model === undefined || b.model === null ? undefined : parseChoice(b.model)
  let made = false
  const check = () => { if (model) c.models.check(a, model); made = true }
  const chat = c.chats.make(a, id(b.id), id(b.bot, "bot"), { ...(b.title === undefined ? {} : { title: text(b.title, "title") }), ...(model ? { model } : {}), check })
  if (made) { // not when it is asked for again
    c.pins.used(a, c.chats.modelOf(a, chat.id))
    c.reader.look(a, chat.id) // it should know what they said in the others
  }
  return { chat }
})
/** `memories`: how many its bot has from it. `files`: those that no other chat has, which go with it. `ran`: whether its commands can have left files on a computer. */
route("chat", "GET", "/v1/chats/:chat", (c) => { const a = account(c), chat = c.chats.get(a, c.params.chat!); return { chat, memories: c.memory.from(a, chat.id), files: c.kept.onlyIn(a, chat.id), ran: c.jobs.ran(a, chat.id) } })
route("chat-change", "PATCH", "/v1/chats/:chat", (c) => {
  const a = account(c), b = object(c.body, "body"), model = b.model === undefined ? undefined : b.model === null ? null : parseChoice(b.model), title = b.title === undefined ? {} : { title: text(b.title, "title") }
  const how = model === undefined ? {} : { model, ...c.answers.checkModel(a, c.params.chat!, model) }
  const chat = c.chats.change(a, c.params.chat!, { ...title, ...how })
  if (chat.next) c.reader.look(a, chat.id)
  c.answers.chose(a, chat.id)
  if (model !== undefined) c.pins.used(a, chat.next ? c.chats.wouldUse(a, chat.id, chat.next.model) : c.chats.modelOf(a, chat.id)) // which is its bot's again, if it has none of its own now
  return { chat }
})
/** `forget`: with what its bot remembers from it. `files=keep`: without its files, which go otherwise. `problem`: what the person should know, though the chat is gone. */
route("chat-remove", "DELETE", "/v1/chats/:chat", async (c) => {
  const a = account(c), chat = c.params.chat!, keep = c.query.get("files") === "keep", all = [chat, ...c.chats.tasksOf(a, chat)], gone = () => {
    for (const x of all) c.answers.drop(a, x)
    c.browser.gone(a)
    if (coded) c.work.gone(a)
    c.tasks.next(a) // it can be one that others waited for
  }, coded = all.some((x) => c.work.of(a, x))
  if (c.query.get("forget") === "true") {
    const problem = await c.memory.removeWith(a, chat, gone, keep)
    return problem === undefined ? undefined : { problem }
  }
  c.chats.remove(a, chat, { keep }) // or it is refused, and what is being written goes on
  gone()
})
route("chat-read", "PUT", "/v1/chats/:chat/read", (c) => ({ chat: c.chats.read(account(c), c.params.chat!, id(object(c.body, "body").message, "message")) }))
/** What the model gets in place of the older part. Null while it gets all of the chat, or its newest messages alone. */
route("chat-summary", "GET", "/v1/chats/:chat/summary", (c) => ({ summary: c.chats.summary(account(c), c.params.chat!) }))
route("messages", "GET", "/v1/chats/:chat/messages", (c) => c.chats.messages(account(c), c.params.chat!, c.query.get("before") ?? undefined))
/** Both name the message they are about, so that one that comes late, or twice, does no harm. */
route("chat-command-stop", "POST", "/v1/chats/:chat/commands/:id/stop", (c) => {
  const a = account(c)
  c.chats.get(a, c.params.chat!)
  // `wait`: false once the person doesn't wait any more for a machine that is away to say that it did.
  if ((c.body as { wait?: unknown } | undefined)?.wait === false) c.commands.giveUp(a, c.params.id!, c.params.chat!)
  else c.commands.requestStop(a, c.params.id!, c.params.chat!)
  return {}
})
/** What its commands made or changed in their own folder goes. The chat stays. */
route("chat-command-files", "DELETE", "/v1/chats/:chat/commands/files", async (c) => { const a = account(c), { id } = c.chats.get(a, c.params.chat!); await c.work.away(a, id, () => c.jobs.empty(a, id)) })
/** All that it printed, to save it. */
route("chat-command-output", "GET", "/v1/chats/:chat/commands/:id/output", (c) => {
  const text = c.long.printed(account(c), c.params.chat!, c.params.id!)
  return new Stream((res) => {
    res.writeHead(200, { ...onlyToSave, "content-type": "text/plain; charset=utf-8", "content-disposition": 'attachment; filename="output.txt"' })
    pipeline(Readable.from(text), res, () => {}) // whoever left doesn't get the rest
  })
})
/** A picture of a page that this chat read. `code`: the page's, as its bot has it. */
route("page-picture", "GET", "/v1/chats/:chat/pictures/:code/:nr", async (c) => {
  const nr = /^\d{1,6}$/.test(c.params.nr!) ? Number(c.params.nr) : bad("The number has to be a number"), { type, bytes } = await c.pages.picture(account(c), c.params.chat!, c.params.code!, nr)
  return new Stream((res) => { res.writeHead(200, { "content-type": type, "content-length": bytes.length, "content-disposition": "attachment", "cache-control": "no-store", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox", "cross-origin-resource-policy": "same-origin" }).end(bytes) })
})
route("chat-stop", "POST", "/v1/chats/:chat/stop", (c) => ({ message: c.answers.stop(account(c), c.params.chat!, id(object(c.body, "body").message, "message")) }))
route("chat-again", "POST", "/v1/chats/:chat/again", (c) => ({ message: c.answers.again(account(c), c.params.chat!, id(object(c.body, "body").message, "message")) }))
route("chat-now", "POST", "/v1/chats/:chat/now", (c) => ({ message: c.answers.goOnNow(account(c), c.params.chat!, id(object(c.body, "body").message, "message")) }))
/** `how`: what a message does while the bot is working. `answer`: the one that an interrupt means, so that one that comes late doesn't stop the next. */
function wayIn(b: Record<string, unknown>): [How, string | undefined] {
  const how = b.how === undefined ? "steer" : oneOf(b.how, "how", hows)
  return [how, how === "interrupt" ? id(b.answer, "answer") : undefined]
}
/** `zone`: where the person is, such as Europe/Berlin. The model hears what day and time it is there. `files`: the IDs of those that go with it. They can still be on their way. */
route("message-send", "POST", "/v1/chats/:chat/messages", (c) => {
  const a = account(c), b = object(c.body, "body"), zone = parseZone(b.zone), at = c.now(), [how, answer] = wayIn(b)
  const ids = (x: unknown, what: string, each: string) => (x === undefined ? [] : list(x, what, (y) => id(y, each)))
  const sent = c.answers.send(a, c.params.chat!, id(b.id), text(b.text, "text"), zone, { files: ids(b.files, "files", "file"), skills: ids(b.skills, "skills", "skill"), how, answer })
  if (typeof b.zone === "string" && sent.created >= at) c.schedules.seen(a, zone) // one that is sent again says nothing new
  return "from" in sent ? { message: sent } : { waiting: sent, chat: c.chats.get(a, c.params.chat!) }
})
/** How an answer came about, step by step. */
route("message-steps", "GET", "/v1/chats/:chat/messages/:message/steps", (c) => ({ steps: c.chats.steps(account(c), c.params.chat!, c.params.message!) }))
/** One that waits for the bot to be done. With "queue" it goes on waiting, or goes now if the bot is done. */
route("waiting-change", "PATCH", "/v1/chats/:chat/waiting/:message", (c) => ({ chat: c.answers.changeWaiting(account(c), c.params.chat!, c.params.message!, ...wayIn(object(c.body, "body"))) }))
/** `files=drop`: its files go with it. */
route("waiting-remove", "DELETE", "/v1/chats/:chat/waiting/:message", (c) => ({ chat: c.answers.takeBack(account(c), c.params.chat!, c.params.message!, c.query.get("files") === "drop") }))
