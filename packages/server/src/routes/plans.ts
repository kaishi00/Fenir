// Each person's own ChatGPT or Grok plan.
import { EngineError, type PlanId } from "@fenir/engine"
import { object, planAccounts, text } from "@fenir/protocol"
import { BadRequest, route, type Context } from "../http.ts"
import type { Access } from "../storage.ts"

// A sign-in belongs to one person, so these work on whoever asks and name nobody.
const own = (c: Context): Access => c.server.access(c.person(), c.server.personalSpace(c.person()))
/** Starts one, and tells the person's apps once it worked, which can be after they left the page. */
async function start(c: Context, id: PlanId) {
  const a = own(c), { done, finish: _, cancel: __, ...now } = await c.plans[id].startSignIn(a)
  done.then(() => { c.models.again(a, planAccounts[id]); c.updates.tell("models", a.person) }, () => {})
  return now
}

for (const id of ["chatgpt", "grok"] as const) {
  route(id, "GET", `/v1/${id}`, (c) => {
    const a = own(c), plan = c.plans[id]
    return { allowed: plan.allowed(a), signedIn: plan.signedIn(a), others: plan.others(), note: plan.note }
  })
  route(`${id}-others`, "PUT", `/v1/${id}/others`, (c) => {
    const a = own(c), { on } = object(c.body, "body"), plan = c.plans[id]
    if (typeof on !== "boolean") throw new BadRequest("on has to be true or false")
    plan.allowOthers(a, on)
    c.models.again(undefined, planAccounts[id])
    c.updates.tell("models")
    return { others: plan.others(), note: plan.note }
  })
  route(`${id}-models`, "GET", `/v1/${id}/models`, async (c) => ({ models: await c.plans[id].models(own(c), c.gone) }))
  route(`${id}-check`, "POST", `/v1/${id}/check`, (c) => c.plans[id].check(own(c), text(object(c.body, "body").model, "model"), c.gone))
  route(`${id}-sign-out`, "DELETE", `/v1/${id}`, async (c) => {
    const a = own(c), { revoked } = await c.plans[id].signOut(a)
    c.models.forget(a, planAccounts[id])
    c.updates.tell("models", a.person)
    return { revoked, ...(revoked ? {} : { note: c.plans[id].left }) }
  })
}
// OpenAI's page ends at an address that the person brings back, unless their browser reaches this computer by itself.
route("chatgpt-sign-in", "POST", "/v1/chatgpt/sign-in", async (c) => ({ url: (await start(c, "chatgpt")).url }))
route("chatgpt-finish", "POST", "/v1/chatgpt/sign-in/finish", (c) => c.plans.chatgpt.finishSignIn(own(c), text(object(c.body, "body").address, "address")))
// xAI's page shows a code, and Fenir hears from xAI once the person agreed there.
// `later`: xAI doesn't answer right now. Nothing has begun, so the app asks again for as long as the person waits for it.
route("grok-sign-in", "POST", "/v1/grok/sign-in", async (c) => {
  try { return await start(c, "grok") } catch (e) {
    if (e instanceof EngineError && e.passes) return { later: e.message }
    throw e
  }
})
route("grok-sign-in-now", "GET", "/v1/grok/sign-in", (c) => {
  const a = own(c)
  return { signedIn: c.plans.grok.allowed(a) && c.plans.grok.signedIn(a), now: c.plans.grok.nowSignIn(a) }
})
