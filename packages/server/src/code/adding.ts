// A bot that is to work in a repository which Fenir doesn't know yet adds it. If the person wrote
// its address or folder themselves, it just does. One that it has from elsewhere, such as a page or
// a file, needs their yes first, unless they let the bot do everything without asking.
import { randomUUID } from "node:crypto"
import type { Repository } from "@fenir/protocol"
import type { AskPerson } from "../approvals.ts"
import type { Chats } from "../chats.ts"
import type { Level } from "../command-tool.ts"
import { Refused } from "../commands.ts"
import { readable } from "../memory/readable.ts"
import type { Access } from "../storage.ts"
import { InStorage, type Work } from "./work.ts"

const exact = (x: string) => x.replace(/[\\.*+?^${}()|[\]/]/g, "\\$&")
const isFolder = (x: string) => /^(?:~?[/\\]|[A-Za-z]:[/\\])/.test(x), noEnd = (x: string) => x.replace(/[/\\]+$/, "")
/** An address without how it is reached, so that all ways to write it are one: "github.com/ana/kitchen". */
const plain = (x: string): { host: string; path: string } | undefined => {
  const m = /^(?:(?:https|ssh):\/\/)?(?:[^/@\s]+@)?([\w.-]+(?::\d+(?=\/))?)[:/]+([^\s]+?)(?:\.git)?\/*$/i.exec(x)
  return m ? { host: m[1]!.toLowerCase(), path: m[2]! } : undefined
}
const same = (x: string, other: string | null): boolean => {
  if (other === null) return false
  if (isFolder(x) || isFolder(other)) return noEnd(x) === noEnd(other)
  const a = plain(x), b = plain(other)
  return !!a && !!b && a.host === b.host && a.path.toLowerCase() === b.path.toLowerCase()
}

/** Whether a text has this folder or address in it, whole. One that only begins like it is another one. */
export function namesPlace(text: string, place: string): boolean {
  const said = text.normalize("NFC"), x = place.normalize("NFC"), before = "(?<![\\p{L}\\p{N}\\p{M}_.~@:/\\\\-])"
  if (isFolder(x)) {
    const folder = noEnd(x)
    return /[/\\][^/\\]+$/.test(folder) && new RegExp(`${before}${exact(folder)}(?:[/\\\\](?![\\p{L}\\p{N}_.])|(?![\\p{L}\\p{N}\\p{M}_/\\\\-]|\\.[\\p{L}\\p{N}_]))`, "u").test(said)
  }
  const a = plain(x)
  if (!a) return false
  // On GitHub everything after the name is a page of that repository. Elsewhere it can be another one.
  const more = a.host === "github.com" && /^[^/]+\/[^/]+$/.test(a.path) ? "" : "|\\/[\\p{L}\\p{N}_.-]"
  return new RegExp(`${before}(?:(?:https?|ssh):\\/\\/)?(?:[\\w.-]+@)?${exact(a.host)}[:/]${exact(a.path)}(?:\\.git)?(?![\\p{L}\\p{N}\\p{M}_-]|\\.[\\p{L}\\p{N}_]${more})`, "iu").test(said)
}

/** No yes of the person's changes this. */
class NoTask extends Refused {}

export type Places = {
  /** Those that there are. Undefined: its bot runs no commands, so it can't work in any. */
  /** `doer`: for work that this chat's bot hands to that one. */
  all(a: Access, chat: string, doer?: string): Repository[] | undefined
  /** By its name, folder or address. One that isn't there yet is added, and the person asked if they have to be. */
  get(a: Access, chat: string, message: string, what: string, signal: AbortSignal, doer?: string): Promise<Repository>
  /** The one that is there by that name, folder or address. Nothing is added. */
  known(a: Access, what: string): Repository | undefined
  /** What tasks have changed in theirs, for a new one to begin with. Whether they are this bot's is the caller's to check. `later`: those that it waits for, which hand on what they have by then. */
  changes(a: Access, chat: string, all: string[], later: string[], signal: AbortSignal, doer?: string): ReturnType<Work["given"]>
}
export function openPlaces(chats: Chats, work: Pick<Work, "list" | "look" | "add" | "ownsFolders" | "given">, levelOf: (a: Access, chat: string, doer?: string) => Level, ask: AskPerson): Places {
  const all: Places["all"] = (a, chat, doer) => (levelOf(a, chat, doer) === "off" ? undefined : work.list(a))
  /** What the person wrote in this chat, as far as it isn't forgotten. */
  function named(a: Access, chat: string, place: string): boolean {
    const db = chats.open(a), read = readable(db)
    return db.prepare("SELECT id, text FROM messages WHERE chat = ? AND sender = 'person'").all(chat).some((m) => namesPlace(read(m.id as string, m.text as string), place))
  }
  const refusal = (a: Access, doer?: string) => (doer === undefined ? "You can't work in repositories." : `${chats.bot(a, doer).name} can't work in repositories for you: that takes commands, and it may do only what both of you may.`)
  const known: Places["known"] = (a, what) => work.list(a).find((r) => r.name === what) ?? work.list(a).find((r) => r.name.toLowerCase() === what.toLowerCase() || same(what, r.folder) || same(what, r.address) || same(what, r.remote))
  return {
    all, known,
    async changes(a, chat, them, later, signal, doer) {
      if (!all(a, chat, doer)) throw new Refused(refusal(a, doer))
      return work.given(a, them, later, signal)
    },
    async get(a, chat, message, what, signal, doer) {
      const no = refusal(a, doer), there = all(a, chat, doer)
      if (!there) throw new Refused(no)
      const has = known(a, what)
      if (has) return has
      const folder = isFolder(what)
      if (!folder && !/^(?:https|ssh):\/\/[^\s]+$|^[\w.-]+@[\w.-]+:[^\s]+$/i.test(what)) throw new Refused(`There is no repository "${what}". Give its folder, such as ~/code/kitchen, or its address, which starts with https:// or looks like git@github.com:someone/something.git. Ask the person if you don't know it.`)
      // A bot can have made one in its chat, and has to hear what it can do with that.
      const instead = (folders: boolean) => `Nothing was started. What you made in this chat you can work on here, with your own commands. For a task, give ${there.length ? `one of ${there.map((r) => r.name).join(", ")}, or ` : ""}the address of a repository that has all of it${folders ? ", or a folder of the person's outside of that storage" : ""}. A task begins from what is committed there.`
      if (folder && !work.ownsFolders(a)) throw new Refused(`Only Fenir's owner can add a folder of this computer. ${instead(false)}`)
      // Another way to write one that is there, such as ~, a link or a folder in it.
      const looks = async () => { const at = await work.look(a, folder ? { folder: what } : { address: what }).catch((e) => { throw e instanceof InStorage ? new NoTask(`That folder is in Fenir's own storage, as all that is made in a chat or a task is, so no other task can work in it. ${instead(true)}`) : e }); return { at, had: work.list(a).find((r) => (at.folder ? r.folder === at.folder : same(at.address!, r.address))) } }
      if (levelOf(a, chat, doer) !== "trusted" && !named(a, chat, what)) {
        // For a folder that shows without asking, and what is wrong with any other one is only said after a yes. One in Fenir's own storage can't be added whatever they say.
        const had = folder ? (await looks().catch((e) => { if (e instanceof NoTask) throw e }))?.had : undefined
        signal.throwIfAborted()
        if (had) return had
        const said = await ask(a, chat, message, { of: "repository", value: what, title: `${chats.bot(a, chats.get(a, chat).bot).name} wants to add a repository and ${doer === undefined ? "work" : `have ${chats.bot(a, doer).name} work`} in it.`, may: ["once"] }, signal)
        if (said === "declined") throw new Refused("The person said no, so this repository wasn't added. Don't get at it in another way.")
        if (said === "withdrawn") throw new Refused("Nobody allowed this, so the repository wasn't added.")
        if (!all(a, chat, doer)) throw new Refused(no) // turned off meanwhile
      }
      const { at, had } = await looks()
      signal.throwIfAborted()
      if (had) return had
      const names = new Set(work.list(a).map((r) => r.name.toLowerCase()))
      let name = at.name
      for (let n = 2; names.has(name.toLowerCase()); n++) name = `${at.name} ${n}`
      return work.add(a, randomUUID(), { ...(at.folder ? { folder: at.folder } : { address: at.address! }), base: at.base, name })
    },
  }
}
