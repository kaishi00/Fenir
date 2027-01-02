// Which model a person means by what they call it, such as "Sonnet" or "GPT-5.4 on my ChatGPT plan".
import type { Choice, Offered } from "@fenir/protocol"
import { Refused } from "../commands.ts"

const small = new Set(["a", "an", "the", "my", "our", "on", "from", "via", "with", "through", "using", "use", "of", "in", "at", "model", "provider", "account"])
const parts = (x: string): string[] => x.normalize("NFKC").toLowerCase().match(/\p{L}+|\d+(?:\.\d+)*/gu) ?? []
const shownMost = 12
const called = (m: Offered): string => `${m.name} (${m.accountName}${m.from === null ? "" : `, from ${m.from}`})`

/** The one that is meant. Where several fit it is the one whose whole name was said, and if that isn't one alone, or none fits, this says which there are, so that nobody guesses. */
export function namedModel(models: Offered[], said: string): Choice {
  const all = parts(said), words = all.filter((w) => !small.has(w))
  const fit = !words.length ? [] : models.filter((m) => { const its = new Set(parts(`${m.name} ${m.ref.model} ${m.ref.account} ${m.accountName} ${m.from ?? ""}`)); return words.every((w) => its.has(w)) })
  const whole = fit.filter((m) => [m.name, m.ref.model].some((n) => parts(n).every((w) => all.includes(w)))), one = fit.length === 1 ? fit : whole
  if (one.length === 1) return { account: one[0]!.ref.account, model: one[0]!.ref.model }
  const some = whole.length ? whole : fit.length ? fit : models
  throw new Refused(`Not done: ${fit.length ? `more than one model is called "${said}"` : `there is no model "${said}"`}. ${some.length ? `${fit.length ? "Ask which one they mean" : "They can use"}: ${some.slice(0, shownMost).map(called).join(", ")}${some.length > shownMost ? ` and ${some.length - shownMost} more, which the model menu shows` : ""}.` : "No model is set up."}`)
}
