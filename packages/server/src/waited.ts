// Which command a call of `run` was about, and what is known of it. A wait can end while its command lives on, as when Fenir is
// restarted. What is said of the call then must never sound as if the command had failed, or a bot runs it a second time.
import type { Command, Cut, Outcome } from "@fenir/protocol"
import type { Db } from "./storage.ts"

/** `is`: what is known of it now. */
export type Known = { id: string; is: Cut; outcome: Outcome | undefined; text: string | null }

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
  const find = (id: string) => db.prepare("SELECT id, state, stop, away, outcome, command FROM commands WHERE id = ?").get(id) as { id: string; state: string; stop: number; away: string | null; outcome: string | null; command: string } | undefined
  let c = id === undefined ? undefined : find(id)
  // The person had one run again that nobody knew the end of. Then that is the one that counts.
  while (c && c.outcome !== null && (JSON.parse(c.outcome) as Outcome).kind === "unknown") {
    const newer = db.prepare("SELECT n.id FROM commands n JOIN commands c ON n.message = c.message AND n.part = c.part AND n.rowid > c.rowid WHERE c.id = ? ORDER BY n.rowid LIMIT 1").get(c.id)
    if (!newer) break
    c = find(newer.id as string)
  }
  if (!c) return undefined
  const end = c.outcome === null ? undefined : JSON.parse(c.outcome) as Outcome
  return {
    id: c.id, outcome: end, text: (JSON.parse(c.command) as Omit<Command, "command"> & { command: string | null }).command,
    is: end ? (end.kind === "unknown" || end.kind === "refused" ? end.kind : "over") : c.stop ? "stopping" : c.state === "running" && c.away !== "before" ? "goes-on" : "begins",
  }
}

/** What its bot hears of a wait that a restart ended. The computer may not have been heard from since, so this says no more than what is saved. */
export function cutSays(c: Known, code: string): string {
  const only = "Fenir was restarted. That ended only this wait, and not the command", goesOn = (how: string) => `${only}, which ${how}. Don't run it again. To go on waiting for the same one, call this with the code ${code}.`
  return {
    "goes-on": goesOn("goes on by itself"), begins: goesOn("begins by itself or runs already"), stopping: goesOn("was told to stop"),
    over: `${only}, which has ended by now. Don't run it again. To see how it went, call this with the code ${code}.`,
    refused: `Fenir was restarted, and the command didn't run. To see why, call this with the code ${code}.`,
    unknown: `Fenir was restarted, and nobody knows how the command ended. Don't run it again before you found out. To hear what is known, call this with the code ${code}.`,
  }[c.is]
}

/** The same in a few words, for a bot that looks at the steps of another. `open`: its answer still waits. */
export function stepSays(c: Known, { open, cut, failed, started }: { open: boolean; cut: boolean; failed: boolean; started: boolean }): string {
  if (failed && (!started || (c.is !== "refused" && c.is !== "unknown"))) return "failed" // the call itself was refused, or never had its turn
  const end = c.outcome, how = { "goes-on": "which goes on", begins: "which begins by itself or runs already", stopping: "which was told to stop", over: end?.kind === "ended" ? `which ended with exit ${end.exitCode}` : "which was stopped", refused: "which didn't run", unknown: "and nobody knows how that ended" }[c.is]
  return open ? `waits for its command, ${how}` : cut ? `a restart of Fenir ended only the wait for its command, ${how}` : `its command, ${how}`
}
