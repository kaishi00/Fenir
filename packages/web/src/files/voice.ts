// Records what a person says, until they are done.
import { begin as count, recording } from "../busy.ts"
import { say } from "../words.ts"

export type Recording = {
  /** When it began. */
  since: number
  /** How loud it is now, 0 to 1. */
  loud(): number
  /** Gives what was said. */
  end(): Promise<File>
  /** Forgets it. */
  drop(): void
}
export const canRecord = (): boolean => !!navigator.mediaDevices?.getUserMedia && "MediaRecorder" in window
/** The first is played by every browser that is still in use. */
const kinds = ["audio/mp4;codecs=mp4a.40.2", "audio/webm;codecs=opus", "audio/mp4", "audio/webm"]
const why: Record<string, () => string> = {
  NotAllowedError: () => say("Your browser doesn’t let Fenir use the microphone. Allow it in the browser’s settings for this page."),
  NotFoundError: () => say("No microphone was found."),
  NotReadableError: () => say("The microphone can’t be used right now. Another app may have it."),
}

/** `cut`: something else ended it, such as a call. What was said until then is there, and only a press sends it. */
export async function record(cut: () => void): Promise<Recording> {
  const over = count(recording)
  try { return await start(cut, over) } catch (e) { over(); throw e }
}
/** `gone`: it is in the message box, or dropped. */
async function start(cut: () => void, gone: () => void): Promise<Recording> {
  let sound: MediaStream
  try { sound = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } }) } catch (e) { throw new Error(why[(e as Error).name]?.() ?? say("The microphone couldn’t be used.")) }
  let hears: AudioContext | undefined
  const close = () => { for (const t of sound.getTracks()) t.stop(); void hears?.close().catch(() => {}) }
  try { return begin(sound, hears = new AudioContext(), close, cut, gone) } catch { close(); throw new Error(say("The microphone couldn’t be used.")) }
}
function begin(sound: MediaStream, hears: AudioContext, close: () => void, cut: () => void, gone: () => void): Recording {
  const type = kinds.find((k) => MediaRecorder.isTypeSupported(k)), r = new MediaRecorder(sound, type ? { mimeType: type, audioBitsPerSecond: 48_000 } : {}), parts: Blob[] = [], done = Promise.withResolvers<void>()
  const now = hears.createAnalyser(), wave = new Uint8Array(now.fftSize = 512)
  void hears.resume().catch(() => {})
  hears.createMediaStreamSource(sound).connect(now)
  let over = false
  r.ondataavailable = (e) => { if (e.data.size) parts.push(e.data) }
  r.onstop = () => { close(); done.resolve(); if (!over) { over = true; cut() } }
  // A call takes the microphone without ending it, and what follows would be silence.
  for (const t of sound.getTracks()) t.onmute = () => { if (r.state !== "inactive") r.stop() }
  r.start(1000)
  return {
    since: Date.now(),
    loud() { now.getByteTimeDomainData(wave); return Math.min(1, Math.max(...wave.map((x) => Math.abs(x - 128))) / 90) },
    async end() {
      over = true
      if (r.state !== "inactive") r.stop()
      await done.promise
      setTimeout(gone) // once whoever asked for it has it
      const type = r.mimeType.split(";")[0]!
      return new File(parts, [say("Voice message"), type.endsWith("mp4") ? "m4a" : "webm"].join("."), { type })
    },
    drop() { over = true; if (r.state !== "inactive") r.stop(); close(); gone() },
  }
}
