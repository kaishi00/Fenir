// The pictures that a bot took of its browser while it writes an answer. They
// are kept in memory only, and are gone with that answer.
import type { Picture } from "@fenir/engine"

export type Look = { jpeg: string; width: number; height: number }
/** How many go with a request. Each is paid for again in every one, so some of the oldest go at once and the requests after it begin the same. */
const most = 10, left = 5

export function openLooks() {
  const all = new Map<string, Map<number, Look>>()
  return {
    /** `nr`: the part of the message that it came with. */
    add(message: string, nr: number, look: Look): void {
      const its = all.getOrInsertComputed(message, () => new Map())
      its.set(nr, look)
      if (its.size > most) for (const old of [...its.keys()].slice(0, its.size - left)) its.delete(old)
    },
    of: (message: string, nr: number): Look | undefined => all.get(message)?.get(nr),
    drop(message: string): void { all.delete(message) },
  }
}
export type Looks = ReturnType<typeof openLooks>
export const pictureOf = ({ jpeg }: Look): Picture => ({ type: "image/jpeg", read: async () => jpeg })
