// Bots, chats, their messages, and the connection that keeps an app current.
import { id, object, parseChoice, text } from "@fenir/protocol"
import { route, Stream, type Context } from "../http.ts"

/** All of it is the asking person's own. */
const account = (c: Context) => { const person = c.person(); return c.server.access(person, c.server.personalSpace(person)) }

route("updates", "GET", "/v1/updates", (c) => {
  const session = c.session()
  // A browser that reconnects by itself sends the newer place in the header.
  const after = c.lastEventId ?? c.query.get("after") ?? undefined
  return new Stream((res) => c.updates.connect(res, session, () => { try { return c.session().id === session.id } catch { return false } }, after))
})

route("bots", "GET", "/v1/bots", (c) => ({ bots: c.chats.bots(account(c)) }))
route("bot-change", "PATCH", "/v1/bots/:bot", (c) => {
  const a = account(c), model = parseChoice(object(c.body, "body").model)
  c.models.check(a, model)
  const bot = c.chats.changeBot(a, c.params.bot!, { model })
  c.pins.used(a, model)
  return { bot }
})

route("chats", "GET", "/v1/chats", (c) => c.chats.list(account(c), c.query.get("before") ?? undefined))
route("chat-make", "POST", "/v1/chats", (c) => {
  const a = account(c), b = object(c.body, "body"), model = b.model === undefined || b.model === null ? undefined : parseChoice(b.model)
  let made = false
  const check = () => { if (model) c.models.check(a, model); made = true }
  const chat = c.chats.make(a, id(b.id), id(b.bot, "bot"), { ...(b.title === undefined ? {} : { title: text(b.title, "title") }), ...(model ? { model } : {}), check })
  if (made) c.pins.used(a, c.chats.modelOf(a, chat.id)) // not when it is asked for again
  return { chat }
})
route("chat", "GET", "/v1/chats/:chat", (c) => ({ chat: c.chats.get(account(c), c.params.chat!) }))
route("chat-change", "PATCH", "/v1/chats/:chat", (c) => {
  const a = account(c), b = object(c.body, "body"), model = b.model === undefined ? undefined : b.model === null ? null : parseChoice(b.model), title = b.title === undefined ? {} : { title: text(b.title, "title") }
  if (model !== undefined) c.answers.checkModel(a, c.params.chat!, model)
  const chat = c.chats.change(a, c.params.chat!, { ...title, ...(model === undefined ? {} : { model }) })
  if (model !== undefined) c.pins.used(a, c.chats.modelOf(a, chat.id)) // which is its bot's again, if it has none of its own now
  return { chat }
})
route("chat-remove", "DELETE", "/v1/chats/:chat", (c) => {
  const a = account(c), chat = c.params.chat!
  c.chats.remove(a, chat) // or it is refused, and what is being written goes on
  c.answers.drop(a, chat)
})
route("chat-read", "PUT", "/v1/chats/:chat/read", (c) => ({ chat: c.chats.read(account(c), c.params.chat!, id(object(c.body, "body").message, "message")) }))
route("messages", "GET", "/v1/chats/:chat/messages", (c) => c.chats.messages(account(c), c.params.chat!, c.query.get("before") ?? undefined))
/** Both name the message they are about, so that one that comes late, or twice, does no harm. */
route("chat-stop", "POST", "/v1/chats/:chat/stop", (c) => ({ message: c.answers.stop(account(c), c.params.chat!, id(object(c.body, "body").message, "message")) }))
route("chat-again", "POST", "/v1/chats/:chat/again", (c) => ({ message: c.answers.again(account(c), c.params.chat!, id(object(c.body, "body").message, "message")) }))
route("message-send", "POST", "/v1/chats/:chat/messages", (c) => {
  const a = account(c), b = object(c.body, "body")
  return { message: c.answers.send(a, c.params.chat!, id(b.id), text(b.text, "text")) }
})
