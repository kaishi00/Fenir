// What bots know of their person, as plain texts to compare something with. No model gets it from here.
import type { Db } from "../storage.ts"

/** All that these bots remember, also as it was before it was corrected, since they can still have seen that. Of another memory only what it gave in these chats. */
export const knownTexts = (db: Db, bots: string[], chats: string[]): string[] => [
  ...db.prepare("SELECT text FROM memories WHERE bot IN (SELECT value FROM json_each(?))").all(JSON.stringify(bots)).map((m) => m.text as string),
  ...db.prepare("SELECT g.text FROM given g JOIN messages m ON m.id = g.message WHERE m.chat IN (SELECT value FROM json_each(?)) AND g.memory IS NOT NULL AND NOT EXISTS (SELECT 1 FROM memories WHERE id = g.memory)").all(JSON.stringify(chats))
    .map((g) => /^- \[[^\]]*\] ([^]*) \([^()]*\)/.exec(g.text as string)?.[1] ?? (g.text as string)),
]
