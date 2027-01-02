// Which command a call of `run` was about, and what is known of it. A wait can end while its command lives on, as when Fenir is
// restarted. What is said of the call then must never sound as if the command had failed, or a bot runs it a second time.
import type { Command, Outcome } from "@fenir/protocol"
import type { Db } from "./storage.ts"

export type Known = { id: string; state: string; stop: number; outcome: Outcome | undefined; text: string | null }

/** Those of a chat with this code, at most two. None if it isn't one. */
export function withCode(db: Db, chat: string, code: string): string[] {
  const start = /^\[?f-([A-Za-z0-9][A-Za-z0-9-]{7})\]?$/.exec(code.trim())?.[1]
  return start === undefined ? [] : db.prepare("SELECT id FROM commands WHERE chat = ? AND id >= ? AND id < ? || '~' LIMIT 2").all(chat, start, start).map((c) => c.id as string)
}

/** The command that a call started, or else the one that it waited for. */
export function commandOf(db: Db, message: string, nr: number, input: string): Known | undefined {
  let id = db.prepare("SELECT id FROM commands WHERE message = ? AND part = ? ORDER BY created DESC, rowid DESC LIMIT 1").get(message, nr)?.id as string | undefined
  if (id === undefined) {
    const code = (JSON.parse(input) as { code?: unknown } | null)?.code, all = typeof code === "string" ? withCode(db, db.prepare("SELECT chat FROM messages WHERE id = ?").get(message)!.chat as string, code) : []
    if (all.length === 1) id = all[0]
  }
  const c = id === undefined ? undefined : db.prepare("SELECT id, state, stop, outcome, command FROM commands WHERE id = ?").get(id) as { id: string; state: string; stop: number; outcome: string | null; command: string } | undefined
  return c && { id: c.id, state: c.state, stop: c.stop, outcome: c.outcome === null ? undefined : JSON.parse(c.outcome) as Outcome, text: (JSON.parse(c.command) as Omit<Command, "command"> & { command: string | null }).command }
}

/** What its bot hears of a wait that a restart ended. The computer may not have been heard from since, so this says no more than what is saved. */
export function cutSays(c: Known, code: string): string {
  const only = "Fenir was restarted. That ended only this wait, and not the command", end = c.outcome
  if (!end) return `${only}, which ${c.stop ? "was told to stop" : c.state === "queued" ? "hasn't begun yet and begins by itself" : "goes on by itself"}. Don't run it again. To go on waiting for the same one, call this with the code ${code}.`
  if (end.kind === "refused") return `Fenir was restarted, and the command didn't run. To see why, call this with the code ${code}.`
  if (end.kind === "unknown") return `Fenir was restarted, and nobody knows how the command ended. Don't run it again before you found out. To hear what is known, call this with the code ${code}.`
  return `${only}, which has ended by now. Don't run it again. To see how it went, call this with the code ${code}.`
}

/** The same in a few words, for a bot that looks at the steps of another. `open`: the call hasn't ended. */
export function stepSays(c: Known, { open, cut, failed }: { open: boolean; cut: boolean; failed: boolean }): string {
  const end = c.outcome, how = !end ? (c.stop ? "which was told to stop" : c.state === "queued" ? "which hasn't begun yet" : "which goes on") : end.kind === "ended" ? `which ended with exit ${end.exitCode}` : end.kind === "stopped" ? "which was stopped" : end.kind === "refused" ? "which didn't run" : "and nobody knows how that ended"
  return open ? `waits for its command, ${how}` : cut ? `a restart of Fenir ended only the wait for its command, ${how}` : failed && !end ? "failed" : `its command, ${how}`
}
