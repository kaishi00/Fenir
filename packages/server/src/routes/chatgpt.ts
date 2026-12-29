// Each person's own ChatGPT plan.
import { object, text } from "@fenir/protocol"
import { termsNote } from "../chatgpt.ts"
import { BadRequest, route, type Context } from "../http.ts"
import type { Access } from "../storage.ts"

// A sign-in belongs to one person, so these work on whoever asks and name nobody.
const own = (c: Context): Access => c.server.access(c.person(), c.server.personalSpace(c.person()))
route("chatgpt", "GET", "/v1/chatgpt", (c) => {
  const a = own(c), allowed = c.chatgpt.allowed(a)
  return { allowed, signedIn: c.chatgpt.signedIn(a), others: c.chatgpt.others(), note: termsNote }
})
route("chatgpt-others", "PUT", "/v1/chatgpt/others", (c) => {
  const a = own(c), { on } = object(c.body, "body")
  if (typeof on !== "boolean") throw new BadRequest("on has to be true or false")
  c.chatgpt.allowOthers(a, on)
  c.models.again(undefined, "chatgpt")
  c.updates.tell("models")
  return { others: c.chatgpt.others(), note: termsNote }
})
route("chatgpt-models", "GET", "/v1/chatgpt/models", async (c) => ({ models: await c.chatgpt.models(own(c), c.gone) }))
route("chatgpt-check", "POST", "/v1/chatgpt/check", (c) => c.chatgpt.check(own(c), text(object(c.body, "body").model, "model"), c.gone))
route("chatgpt-sign-in", "POST", "/v1/chatgpt/sign-in", async (c) => {
  const a = own(c), { url, done } = await c.chatgpt.startSignIn(a)
  // Their browser can also finish it without them pasting anything.
  done.then(() => { c.models.again(a, "chatgpt"); c.updates.tell("models", a.person) }, () => {})
  return { url }
})
route("chatgpt-finish", "POST", "/v1/chatgpt/sign-in/finish", (c) => c.chatgpt.finishSignIn(own(c), text(object(c.body, "body").address, "address")))
route("chatgpt-sign-out", "DELETE", "/v1/chatgpt", async (c) => {
  const a = own(c), { revoked } = await c.chatgpt.signOut(a)
  c.models.forget(a, "chatgpt")
  c.updates.tell("models", a.person)
  return { revoked, ...(revoked ? {} : { note: "Fenir forgot the sign-in but couldn't tell ChatGPT. Remove Fenir in ChatGPT's settings too." }) }
})
