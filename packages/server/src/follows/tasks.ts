// What a task that isn't through leaves for its bot to come back to. No model has a part in it: how the task ended says it all.
import type { Step } from "@fenir/protocol"
import { titleFor } from "../chats.ts"
import { Refused } from "../commands.ts"
import { NotFound, type Db } from "../storage.ts"
import { followsUp, lookAfterFailure, resolveFollow, saveFollow } from "./store.ts"
import { isWake } from "./is.ts"

/** In the caller's transaction, once a task's state is saved. It has the task's ID, so there is one at a time, and one that the person dismissed stays so. */
export function followTask(db: Db, chat: string, by: Step["by"], now: number): void {
  const t = db.prepare("SELECT c.bot, c.title, t.state, t.why, (SELECT next FROM together WHERE id = t.together) AS wanted, t.asked FROM tasks t JOIN chats c ON c.id = t.chat WHERE t.chat = ?").get(chat) as { bot: string; title: string; state: string; why: string | null; wanted: string | null; asked: string }
  if (isWake(db, chat)) return
  const help = db.prepare("SELECT follow, wake FROM helps WHERE task = ?").get(chat) as { follow: string; wake: string } | undefined
  if (help) { // what it is about is there already
    const last = t.state === "failed" && help.wake ? db.prepare("SELECT w.state FROM wake_items i JOIN wakes w ON w.chat = i.wake WHERE i.follow = ? ORDER BY w.at DESC, w.rowid DESC LIMIT 1").get(help.follow)?.state : undefined
    // While the bot looks, the end of that says when the next look is. One that the person stopped has none.
    if (last !== undefined && last !== "open") lookAfterFailure(db, help.follow, now, last === "told" || last === "quiet")
    return
  }
  const was = db.prepare("SELECT state FROM follows WHERE id = ?").get(chat)?.state, asks = t.state === "waiting" && t.why === "person"
  // Where its bot wanted to do something once all have ended, it is asked for that, and what the person ended themselves is no news to them.
  const open = asks || (t.state === "partly" && !t.wanted && by !== "person")
  try {
    if (!open) { if (was === "open" || was === "told") resolveFollow(db, chat, now); return }
    if (!followsUp(db, t.bot) || was === "open" || was === "told" || was === "dismissed") return
    const message = (JSON.parse(t.asked) as string[]).findLast((id) => db.prepare("SELECT 1 FROM messages WHERE id = ? AND sender = 'person'").get(id)), last = db.prepare("SELECT id FROM messages WHERE chat = ? AND sender = 'model' ORDER BY created DESC LIMIT 1").get(chat)
    if (!message || !last || titleFor(db, chat, t.title) !== t.title) return
    db.prepare("DELETE FROM follows WHERE id = ?").run(chat) // it was settled, and is there again
    saveFollow(db, t.bot, {
      id: chat, what: t.title, why: asks ? "This task waits for an answer from the person." : "This task ended with something missing.", look: asks ? "Whether they answered it." : "What it says is missing, and whether that is still wanted.",
      message, made: last.id as string, outside: db.prepare("SELECT 1 FROM messages WHERE chat = ? AND outside > 0 LIMIT 1").get(chat) !== undefined, apart: true,
    }, now)
  } catch (e) { if (!(e instanceof Refused || e instanceof NotFound)) throw e }
}
