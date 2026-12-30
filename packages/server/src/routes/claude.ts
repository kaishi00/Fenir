// Each person's own Claude plan. Signing in happens in Claude Code itself, on
// Fenir's computer (see main.ts), so there is no address for it here.
import { EngineError } from "@fenir/engine"
import { object } from "@fenir/protocol"
import { claudeNote } from "../claude.ts"
import { BadRequest, route, type Context } from "../http.ts"
import type { Access } from "../storage.ts"

const own = (c: Context): Access => c.server.access(c.person(), c.server.personalSpace(c.person()))
route("claude", "GET", "/v1/claude", async (c) => {
  const a = own(c), on = c.claude.on()
  let signedIn = c.claude.hasFolder(a), news = false
  if (on) {
    try { signedIn = await c.claude.signedIn(a, c.gone); news = c.claude.news(a, signedIn) } catch (e) {
      if (!(e instanceof EngineError)) throw e
      signedIn &&= c.models.has(a, "claude") // it couldn't say, so what was known stays
    }
  }
  // They come here after signing in, so the list is asked for again. Only once: telling the apps brings them back here.
  if (news && signedIn && !c.models.has(a, "claude")) { c.models.again(a, "claude"); c.updates.tell("models", a.person) }
  // Claude ended the sign-in itself, so what was saved goes.
  if (on && !signedIn && c.models.has(a, "claude")) { c.models.forget(a, "claude"); c.updates.tell("models", a.person) }
  return { on, signedIn, note: claudeNote, signInWith: `claude-sign-in ${a.person}` }
})
route("claude-plans", "PUT", "/v1/claude/plans", (c) => {
  const a = own(c), { on } = object(c.body, "body")
  if (typeof on !== "boolean") throw new BadRequest("on has to be true or false")
  c.claude.allow(a, on)
  c.models.again(undefined, "claude")
  c.updates.tell("models")
  return { on: c.claude.on(), note: claudeNote }
})
route("claude-sign-out", "DELETE", "/v1/claude", async (c) => {
  const a = own(c), signedOut = await c.claude.signOut(a)
  c.models.forget(a, "claude")
  c.updates.tell("models", a.person)
  return { signedOut, ...(signedOut ? {} : { note: "Fenir removed the sign-in, but Claude Code couldn't tell Anthropic. End it in Claude's settings too." }) }
})
