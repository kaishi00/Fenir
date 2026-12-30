// The models a person keeps at hand. A press shows at once, and the server's list follows.
import { parsePins, type Choice } from "@fenir/protocol"
import { NoAnswer } from "../server.ts"
import { models } from "./load.ts"
import { asMe, change, heard, Over, putPins, type Press } from "./state.ts"

let before: Promise<unknown> = Promise.resolve()
export async function pin(model: Choice, on: boolean): Promise<void> {
  const press: Press = { model, on }, ask = asMe()
  change((a) => ({ ...a, presses: [...a.presses, press] }))
  const mine = before.then(async () => {
    const { pins } = heard, all = parsePins(await ask("PUT", "/v1/models/pins", press))
    if (heard.pins === pins) putPins(all)
  })
  before = mine.catch(() => {})
  try { await mine } catch (e) {
    if (e instanceof Over) return
    void models(true)
    throw new Error(`${(e as Error).message} ${e instanceof NoAnswer ? "Whether that changed the pin isn’t known yet." : "The pin stays as it was."}`)
  } finally { change((a) => ({ ...a, presses: a.presses.filter((p) => p !== press) })) }
}
