// Each person's own Claude plan. Signing in happens in Claude Code itself: on
// Fenir's computer (see main.ts), or through here, where its words go to the
// person as they are and what they type goes to it.
import { EngineError } from "@fenir/engine"
import { object, text } from "@fenir/protocol"
import { claudeNote } from "../claude.ts"
import { BadRequest, route, type Context } from "../http.ts"
import type { Access } from "../storage.ts"

const own = (c: Context): Access => c.server.access(c.person(), c.server.personalSpace(c.person()))
route("claude", "GET", "/v1/claude", async (c) => {
  const a = own(c), on = c.claude.on()
  let signedIn = c.claude.hasFolder(a), news = false
  if (on) {
    try { signedIn = await c.claude.signedIn(a, c.gone); news = c.claude.news(a, signedIn) } catch (e) {
      if (!(e instanceof EngineError) && !c.gone.aborted) throw e
      signedIn &&= c.models.has(a, "claude") // it couldn't say, so what was known stays
    }
  }
  // They come here after signing in, so the list is asked for again. Only once: telling the apps brings them back here.
  if (news && signedIn && !c.models.has(a, "claude")) { c.models.again(a, "claude"); c.updates.tell("models", a.person) }
  // Claude ended the sign-in itself, so what was saved goes.
  if (on && !signedIn && c.models.has(a, "claude")) { c.models.forget(a, "claude"); c.updates.tell("models", a.person) }
  return { on, signedIn, note: claudeNote }
})
route("claude-plans", "PUT", "/v1/claude/plans", (c) => {
  const a = own(c), { on } = object(c.body, "body")
  if (typeof on !== "boolean") throw new BadRequest("on has to be true or false")
  c.claude.allow(a, on)
  c.models.again(undefined, "claude")
  c.updates.tell("models")
  return { on: c.claude.on(), note: claudeNote }
})
route("claude-sign-in", "POST", "/v1/claude/sign-in", async (c) => {
  const a = own(c), { done, ...now } = await c.claude.startSignIn(a)
  // It can end after they left the page.
  void done.then((yes) => { if (yes) { c.claude.news(a, true); c.models.again(a, "claude"); c.updates.tell("models", a.person) } }, () => {})
  return now
})
route("claude-sign-in-now", "GET", "/v1/claude/sign-in", (c) => c.claude.nowSignIn(own(c)))
route("claude-type", "POST", "/v1/claude/sign-in/type", (c) => {
  const a = own(c), body = object(c.body, "body"), id = text(body.id, "id"), line = text(body.text, "text")
  if (line.length > 5000 || /\p{Cc}/u.test(line)) throw new BadRequest("text has to be one line")
  return c.claude.typeSignIn(a, id, line)
})
route("claude-sign-out", "DELETE", "/v1/claude", async (c) => {
  const a = own(c), signedOut = await c.claude.signOut(a)
  c.models.forget(a, "claude")
  c.updates.tell("models", a.person)
  return { signedOut, ...(signedOut ? {} : { note: "Fenir removed the sign-in, but Claude Code couldn't tell Anthropic. End it in Claude's settings too." }) }
})
