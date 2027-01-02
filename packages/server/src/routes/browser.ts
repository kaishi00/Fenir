// A person and a bot's browser: watching it, taking it over and using it. The chat says whose it is.
import { id, integer, object, oneOf, parseAskAnswer, parseBrowserInputs, parseBrowserSize } from "@fenir/protocol"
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
/** How large the person shows it, so that the page fits into that and is as sharp as their screen. */
route("browser-size", "PUT", "/v1/chats/:chat/browser/size", async (c) => { const { a, chat } = mine(c); await c.browser.size(a, chat, parseBrowserSize(c.body)) })
/** Take it over, or give it back. Answered once that is so. `given`: it was given back in Fenir's app, which only tells it here, so the person keeps it if they have it again. */
route("browser-turn", "PUT", "/v1/chats/:chat/browser/turn", async (c) => {
  const { a, chat } = mine(c), b = object(c.body, "body"), turn = oneOf(b.turn, "turn", ["bot", "person"])
  if (turn === "person") { await c.browser.takeOver(a, chat); return { turn } }
  const waited = c.browser.waited(a, chat)
  if (b.given !== true) await c.browser.handBack(a, chat)
  else if (await c.browser.given(a, chat, c.session().id) === "person") return { turn: "person" }
  // What waits for it goes on by itself. Otherwise its bot may have stopped for that.
  if (!c.approvals.did(a, chat)) c.tasks.gaveBack(a, chat, () => waited)
  return { turn }
})
/** The bot goes on without its browser, which the person keeps. `went`: false if it didn't wait for that. */
route("browser-without", "POST", "/v1/chats/:chat/browser/without", (c) => { const { a, chat } = mine(c); return { went: c.browser.without(a, chat) || c.tasks.withoutBrowser(a, chat) } })
/** What the person does, in order. `done`: false once one didn't count, because the bot has the browser or the page didn't take it. What came after that isn't done. */
route("browser-input", "POST", "/v1/chats/:chat/browser/input", async (c) => {
  const { a, chat } = mine(c)
  for (const input of parseBrowserInputs(object(c.body, "body").inputs)) {
    // They went away or signed out meanwhile. The app doesn't count on the rest either.
    if (c.gone.aborted || !await c.browser.input(a, chat, input)) return { done: false }
  }
  return { done: true }
})
/** Fenir's app on a person's computer holds this, and is asked over it about their own bots' browsers, nothing else. It ends with their session. */
route("app-asks", "GET", "/v1/app/asks", (c) => {
  const { id } = c.session()
  return new Stream((res) => {
    c.gone.addEventListener("abort", () => res.destroy(), { once: true })
    try { c.session() } catch { return void res.destroy() } // so that its end is told here at once, not at the next look
    c.appAsks.connect(res, id, () => { try { return c.session().id === id } catch { return false } })
  })
})
route("app-answers", "POST", "/v1/app/answers", (c) => c.appAsks.answered(c.session().id, parseAskAnswer(c.body), Buffer.byteLength(JSON.stringify(c.body))), 8 << 20) // it can bring a picture
/** Brings a bot's browser into this app. `here`: false while the bot is in the middle of something. */
route("browser-here", "PUT", "/v1/bots/:bot/browser/here", async (c) => {
  const s = c.session(), a = c.server.access(s.person, c.server.personalSpace(s.person))
  return { here: await c.browser.into(a, c.params.bot!, s.id) }
})
