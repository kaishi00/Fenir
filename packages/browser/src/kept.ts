// Which pages each chat had open, so that they are there again after a stop.
import fs from "node:fs"
import path from "node:path"

export type Turn = "bot" | "person"
/** `page` goes up whenever what a bot last read no longer counts. `open`: the addresses of its tabs, and `at` the one in front. */
export type KeptChat = { page: number; turn: Turn; open: string[]; at: number; moved?: Moved }
/** The person had the browser somewhere else, and has it here since that move. `still`: they did nothing here since. */
export type Moved = { move: string; still: boolean }

export function openKept(own: string) {
  const file = path.join(own, "tabs.json")
  let chats: Record<string, KeptChat> = Object.create(null)
  try { Object.assign(chats, JSON.parse(fs.readFileSync(file, "utf8"))) } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT" && !(e instanceof SyntaxError)) throw e
  }
  const save = () => {
    fs.mkdirSync(own, { recursive: true, mode: 0o700 })
    fs.writeFileSync(`${file}.new`, JSON.stringify(chats), { mode: 0o600 })
    fs.renameSync(`${file}.new`, file)
  }
  return {
    chats: () => Object.keys(chats),
    get: (chat: string): KeptChat | undefined => chats[chat],
    set(chat: string, c: KeptChat): void { chats[chat] = c; save() },
    drop(chat: string): void { if (delete chats[chat]) save() },
  }
}
export type Kept = ReturnType<typeof openKept>
