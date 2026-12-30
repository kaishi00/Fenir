// The models a person keeps at hand. A press shows at once, and the server's list follows.
import { parsePins, type Choice } from "@fenir/protocol"
import { NoAnswer } from "../server.ts"
import { models } from "./load.ts"
import { app, askMine, pressed, putPins, same } from "./state.ts"

let before: Promise<unknown> = Promise.resolve()
export async function pin(model: Choice, on: boolean): Promise<void> {
  const show = (on: boolean) => { const rest = (app.get().models?.pins ?? []).filter((p) => !same(p, model)); putPins(on ? [...rest, model] : rest) }
  show(on)
  pressed.pins++
  const mine = before.then(() => askMine("PUT", "/v1/models/pins", { model, on })).then(parsePins)
  before = mine.catch(() => {})
  try {
    const pins = await mine
    if (--pressed.pins === 0) putPins(pins)
  } catch (e) {
    pressed.pins--
    show(!on)
    void models(true)
    throw new Error(`${(e as Error).message} ${e instanceof NoAnswer ? "Whether that changed the pin isn’t known yet." : "The pin stays as it was."}`)
  }
}
