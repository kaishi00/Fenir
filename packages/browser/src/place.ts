/** What a person's browsers get from the household environment. */
export type Place = {
  /** The person's own folder. Everything that has to outlive a stop is in it. Their commands must not be able to write in its `browser`. */
  folder: string
  /** The socket of the filter that lets this person out, and refuses the home. It speaks HTTP, with CONNECT. Or that of each bot, by its ID, where how far it may go differs. */
  wayOut: string | ((bot: string) => string)
  /** Why this person's work can't be kept apart here, or nothing if it can. Asked before every start. */
  check(): Promise<string | undefined>
  /** Resolves when one more may run on this computer. `queued` is called if that takes a while. It counts as running until `over`, which also gives up on waiting. */
  turn?(queued: () => void, over: AbortSignal): Promise<void>
}
/** There is no browser, and why. It never runs with less. */
export class NoBrowser extends Error {}
