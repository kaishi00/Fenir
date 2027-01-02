// Which pages each chat had open, so that they are there again after a stop.
import fs from "node:fs"
import path from "node:path"

export type Turn = "bot" | "person"
/** `page` goes up whenever what a bot last read no longer counts. `open`: the addresses of its tabs, and `at` the one in front. */
/** `sessions`: what the site in each of these tabs keeps for that tab alone, only where a browser moved. */
export type KeptChat = { page: number; turn: Turn; open: string[]; at: number; moved?: Moved; sessions?: ([origin: string, items: Record<string, string>] | null)[] }
/** The person had the browser `from` an app that was gone when it went on here, so they may have given it back there. `still`: they did nothing with it since. */
export type Moved = { from: string; still: boolean }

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
    /** All of them at once, from where the browser was before. */
    replace(all: Record<string, KeptChat>): void { chats = Object.assign(Object.create(null), all); save() },
    all: (): Record<string, KeptChat> => ({ ...chats }),
    drop(chat: string): void { if (delete chats[chat]) save() },
  }
}
export type Kept = ReturnType<typeof openKept>
