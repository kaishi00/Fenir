// The pictures that a bot took of its browser while it writes an answer, and what it
// listened to. They are kept in memory only, and are gone with that answer.
import type { Picture } from "@fenir/engine"

export type Look = { jpeg: string; width: number; height: number }
/** A stretch of a recording, `of`: which. Empty once there was too much of it. */
export type Listened = { mp3: string; seconds: number; of: string }
/** How many pictures go with a request. Each is paid for again in every one, so some of the oldest go at once and the requests after it begin the same. */
const most = 10, left = 5
/** How much sound one request can have, in seconds. OpenAI takes 64 MiB of it as plain sound, about 23 minutes, and refuses more. What a bot listened to has this much of it at most, and the recordings of the chat get the rest. */
export const soundMost = 1380, listenedMost = 1200

/** What a model that can't hear any more gets of what it listened to. */
export const notHeard = "You can't hear this sound: your model takes none. Go by the words of the recording."
/** And of what had to make room for what it listened to after that. */
export const madeRoom = (of: string) => `You don't have the sound of ${of} any more, since you listened to more after it than one request can have. If you still need it, listen to it again, and note what matters before you listen to more.`

export function openLooks() {
  const all = new Map<string, Map<number, Look | Listened>>()
  return {
    /** `nr`: the part of the message that it came with. */
    add(message: string, nr: number, look: Look | Listened): void {
      const its = all.getOrInsertComputed(message, () => new Map())
      its.set(nr, look)
      const pictures = [...its].filter(([, l]) => "jpeg" in l), sounds = [...its].flatMap(([nr, l]) => ("mp3" in l ? [{ nr, seconds: l.seconds, look: l }] : []))
      if (pictures.length > most) for (const [old] of pictures.slice(0, pictures.length - left)) its.delete(old)
      for (let sum = sounds.reduce((n, s) => n + s.seconds, 0); sum > listenedMost;) { const old = sounds.shift()!; its.set(old.nr, { ...old.look, mp3: "", seconds: 0 }); sum -= old.seconds }
    },
    of: (message: string, nr: number): Look | Listened | undefined => all.get(message)?.get(nr),
    drop(message: string): void { all.delete(message) },
  }
}
export type Looks = ReturnType<typeof openLooks>
export const pictureOf = ({ jpeg }: Look): Picture => ({ type: "image/jpeg", read: async () => jpeg })
