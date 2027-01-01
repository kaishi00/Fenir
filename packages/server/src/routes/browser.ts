// A person and a bot's browser: watching it, taking it over and using it. The chat says whose it is.
import { id, integer, object, oneOf, parseBrowserInputs } from "@fenir/protocol"
import { route, Stream, type Context } from "../http.ts"

/** Theirs, or not found, before anything is asked of the browser. */
const mine = (c: Context) => { const person = c.person(), a = c.server.access(person, c.server.personalSpace(person)); return { a, chat: c.chats.get(a, c.params.chat!).id } }

route("browser-watch", "GET", "/v1/chats/:chat/browser", (c) => {
  const { a, chat } = mine(c), session = c.session()
  return new Stream((res) => c.views.open(res, a, chat, () => { try { return c.session().id === session.id } catch { return false } }))
})
/** What was drawn, so that the next can come. */
route("browser-seen", "POST", "/v1/chats/:chat/browser/seen", (c) => {
  const { a } = mine(c), b = object(c.body, "body")
  c.views.seen(a.person, id(b.view, "view"), integer(b.n, "n"))
})
/** Take it over, or give it back. Answered once that is so. */
route("browser-turn", "PUT", "/v1/chats/:chat/browser/turn", async (c) => {
  const { a, chat } = mine(c), turn = oneOf(object(c.body, "body").turn, "turn", ["bot", "person"])
  if (turn === "person") await c.browser.takeOver(a, chat)
  else {
    await c.browser.handBack(a, chat)
    c.tasks.gaveBack(a, chat)
  }
  return { turn }
})
/** What the person does, in order. `done`: false once one didn't count, because the bot has the browser or the page didn't take it. What came after that isn't done. */
route("browser-input", "POST", "/v1/chats/:chat/browser/input", async (c) => {
  const { a, chat } = mine(c)
  for (const input of parseBrowserInputs(object(c.body, "body").inputs)) {
    // They went away or signed out meanwhile. The app doesn't count on the rest either.
    if (c.gone.aborted || !await c.browser.input(a, chat, input)) return { done: false }
  }
  return { done: true }
})
