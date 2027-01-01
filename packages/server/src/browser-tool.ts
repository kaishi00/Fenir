// The tool with which a bot uses its browser. It reads a page as text, acts on
// what it read by references, and each time gets what changed.
import { largestFile } from "@fenir/protocol"
import type { Act, BrowserOf, Done } from "./browser.ts"
import type { Tool } from "./answers.ts"
import type { AskPerson } from "./approvals.ts"
import { addDid, type Chats } from "./chats.ts"
import type { Kept } from "./kept/store.ts"
import { Refused } from "./commands.ts"
import { bothMay, useOf, whoseRights } from "./handing.ts"
import { codeOf, short } from "./long/store.ts"
import { OutcomeUnknown } from "./runner-asks.ts"
import { transaction, type Access, type Db } from "./storage.ts"
import { writingIn } from "./web/pages.ts"

const does = ["open", "read", "find", "click", "type", "choose", "key", "scroll", "back", "tab", "close", "attach", "look"] as const
const longest = 10_000, off = "This bot may not use a browser. The person can change that in the bot's settings."

export const mayBrowse = (db: Db, chat: string): boolean => bothMay(db, chat, "browser")

/** What a model asked for, or a refusal that says how to ask. Nothing is guessed: a click that lands somewhere else can't be taken back. */
export function actOf(input: Record<string, unknown>): Act {
  const words = (k: string): string => {
    const v = input[k]
    if (typeof v !== "string" || !v || v.length > longest) throw new Refused(`\`${input.do}\` needs \`${k}\`, a text.`)
    return v
  }
  const number = (k: string): number => {
    const v = typeof input[k] === "string" && /^\d{1,9}$/.test(input[k]) ? Number(input[k]) : input[k]
    if (!Number.isSafeInteger(v) || (v as number) < 0) throw new Refused(`\`${input.do}\` needs \`${k}\`, a number.`)
    return v as number
  }
  const given = (k: string) => input[k] !== undefined && input[k] !== null && input[k] !== ""
  const page = given("page") ? { page: number("page") } : {}
  switch (input.do) {
    case "open": return { ...page, do: "open", address: words("address"), ...(input.new_tab === true ? { tab: "new" } : {}) }
    case "read": return { do: "read", ...(given("from") ? { from: number("from") } : {}) }
    case "find": return { do: "find", words: words("text") }
    case "click": return { ...page, do: "click", ref: words("ref") }
    case "type": {
      const { text } = input
      if (typeof text !== "string" || text.length > longest) throw new Refused("`type` needs `text`. An empty one clears the field.")
      return { ...page, do: "type", ref: words("ref"), text, ...(input.enter === true ? { enter: true } : {}) }
    }
    case "choose": return { ...page, do: "choose", ref: words("ref"), option: words("text") }
    case "attach": return { ...page, do: "attach", ref: words("ref"), file: words("text") }
    case "key": return { ...page, do: "key", key: words("text") }
    case "scroll":
      if (given("text") && input.text !== "up" && input.text !== "down") throw new Refused("`text` is up or down for `scroll`.")
      return { ...page, do: "scroll", to: input.text === "up" ? "up" : "down" }
    case "look": return { do: "look" }
    case "back": return { ...page, do: "back" }
    case "tab": case "close": return { ...page, do: input.do, tab: number("tab") }
    default: throw new Refused(`\`do\` is one of ${does.join(", ")}.`)
  }
}

/** What each reads of its input. The rest says nothing about what is asked for, nor does `page`, which only guards against an old look. */
const uses: Record<Act["do"], string[]> = { open: ["address", "new_tab"], read: ["from"], find: ["text"], click: ["ref"], type: ["ref", "text", "enter"], choose: ["ref", "text"], key: ["text"], scroll: ["text"], back: [], look: [], attach: ["ref", "text"], tab: ["tab"], close: ["tab"] }
const looks = (what: unknown) => what === "open" || what === "read" || what === "find" || what === "look"

function said(d: Done, files: string[] = []): { text: string; failed?: true } {
  const why = d.waits ? `${d.why ?? ""} Stop using the browser, and tell the person that you go on by yourself once they give it back.`.trim() : d.why
  const picture = d.picture && "The picture shows what is on the screen now. What is black in it may be hidden from you. You have it only for a while, so note what matters."
  return { text: [why, ...files, picture, d.page?.text].filter(Boolean).join("\n\n") || "Done.", ...(d.done === "yes" ? {} : { failed: true }) }
}

/** Before a bot works for another one in its own browser, where it is signed in and the other isn't, the person is asked, once for the two. Gives whether it may. */
async function askPair(chats: Chats, ask: AskPerson, a: Access, chat: string, signal: AbortSignal): Promise<boolean> {
  const db = chats.open(a), [own, giver] = whoseRights(db, chat, "browser")
  if (!own || !giver) return true
  const { name } = chats.bot(a, own), other = chats.bot(a, giver).name
  const may = async () => ["always", "once"].includes(await ask(a, chat, writingIn(db, chat), { of: "browser", value: giver, title: `${name} wants to use its own browser for work that ${other} gave it. ${name} may be signed in to sites there that ${other} isn’t.`, may: ["always"] }, signal))
  return await may() && await may() // it can have waited for its turn since, and the person can have taken their yes back
}

/** `kept`: comes later, since that needs what needs the tools. */
export function browserTool(chats: Chats, browser: Pick<BrowserOf, "act" | "take" | "give" | "hold" | "there">, kept: () => Pick<Kept, "got" | "forPage">, ask: AskPerson): Tool {
  /** The answers that wait for a browser, because as many run already as may. */
  const queued = new Set<string>()
  chats.showsDid("browsed", (_, message) => ({ kind: "browsed", ...(queued.has(message) ? { queued: true } : {}) }))
  /** Puts what the page offered below the answer, and says of each what became of it. */
  async function keep(a: Access, chat: string, files: NonNullable<Done["files"]>, signal: AbortSignal): Promise<string[]> {
    const all: string[] = []
    for (const f of files) {
      try {
        const { data, secrets } = await browser.take(a, chat, f.id, signal)
        all.push(await kept().got(a, chat, { name: f.name, from: "page", bring: (put) => put(data), secrets }, signal))
      } catch (e) {
        if (signal.aborted) break
        all.push(`${JSON.stringify(f.name)} couldn't be kept. ${e instanceof Refused ? e.message : "It didn't arrive."}`)
      }
    }
    return all
  }
  /** Has the file where the browser is, or says why not. A file that the person didn't send or name themselves goes only with their yes, whatever a page or the bot says. */
  async function bring(a: Access, chat: string, message: string, act: Extract<Act, { do: "attach" }>, signal: AbortSignal, waits: (is: boolean) => void): Promise<Done | undefined> {
    const { file: what, ...where } = act, f = kept().forPage(a, chat, what!)
    // The browser holds it in memory, and its program takes at most 50 MB that way. So nobody is asked for what can't be done.
    if (f.size > largestFile) return { done: "no", why: `This file has ${Math.round(f.size / 1e6)} MB, and a page can get one of up to ${largestFile / 2 ** 20} MB from you. The person can give it to the page themselves.` }
    const first = await browser.act(a, chat, where, signal, waits), { site } = first
    if (!site) return first
    /** Whether they let it have the file, or why not. */
    const may = async (): Promise<Done | "once" | "chat"> => {
      const bot = chats.bot(a, chats.get(a, chat).bot)
      const answered = new AbortController()
      browser.hold(a, chat, AbortSignal.any([signal, answered.signal])) // else what was filled in could be gone by then
      const said = await ask(a, chat, message, { of: "file", value: `${site} ${f.id} ${f.name}`, title: `${bot.name} wants to give ${site} the file “${short(f.name, 200)}”.`, may: ["chat"] }, signal).finally(() => answered.abort())
      if (said === "declined" || said === "withdrawn") return { done: "no", why: said === "declined" ? "The person said no, so the page didn't get this file. Don't try to give it in another way." : "Nobody allowed this, so the page didn't get the file." }
      return said === "chat" ? said : "once"
    }
    let said = f.named ? "once" : await may()
    if (typeof said === "object") return said
    const { id, name, type, data } = kept().forPage(a, chat, codeOf(f.id)) // it can be gone since
    await browser.give(a, chat, { id, name, type, data: await data() }, signal)
    // Bringing it takes a while, and they can have taken their yes back in it. Then they are asked again.
    if (said === "chat") said = await may()
    if (typeof said === "object") return said
    if (!mayBrowse(chats.open(a), chat)) throw new Refused(off)
    act.file = id
    act.site = site
    return undefined
  }
  return {
    name: "browser", outside: true, work: true, reads: false, aside: (input) => Object.keys(input).filter((k) => k !== "do" && !(does.includes(input.do as Act["do"]) && uses[input.do as Act["do"]].includes(k))), watches: ({ do: what }) => looks(what), acts: ({ do: what }) => (looks(what) ? false : "again"), // a page can change by itself
    description: "A web browser of your own, for pages that need clicks or typing. It keeps sign-ins. To only read a page, use `read` or `search_web` if you have them. Pages come as numbered lines with references like [e12]. Give the page number that you read last with everything that changes something. The person can take over: ask them to when a page wants a password, a code or card details that you don't have.",
    input: {
      type: "object", required: ["do"],
      properties: {
        do: { type: "string", enum: does.filter((d) => d !== "look") },
        page: { type: "integer", description: "The page number you read last" },
        ref: { type: "string", description: "For click, type, choose and attach" },
        text: { type: "string", description: "What to type, find or choose, a key like Enter, up or down for scroll, or the code or name of a file that attach gives to the page" },
        enter: { type: "boolean", description: "Press Enter after typing" },
        address: { type: "string" },
        new_tab: { type: "boolean" },
        tab: { type: "integer" },
        from: { type: "integer", description: "The line to read on from" },
      },
    },
    /** Only a model that can see is told of pictures. */
    as(_, __, sees) {
      if (!sees) return {}
      const { description, input } = this as Tool & { input: { properties: { do: object } } }
      return { description: `${description} \`look\` gives you a picture of what is on the screen. Use it only where the text isn't enough, such as for a map or a drawing.`, input: { ...input, properties: { ...input.properties, do: { type: "string", enum: [...does] } } } }
    },
    there: (a, chat) => mayBrowse(chats.open(a), chat) && browser.there(a),
    async run(a, chat, input, signal, _news, sees) {
      const db = chats.open(a)
      if (!mayBrowse(db, chat)) throw new Refused(off)
      if (!browser.there(a)) throw new Refused("There is no browser for this person here now. On a computer with Windows or a Mac, Fenir uses the one in its app, which has to be open.")
      const act = actOf(input)
      if (act.do === "look" && !sees) throw new Refused("You can't see pictures. `read` gives you the page's text.")
      const may = await askPair(chats, ask, a, chat, signal)
      if (!mayBrowse(db, chat)) throw new Refused("This bot may not use a browser any more.")
      if (!may) return { text: "The person doesn't want this browser used for that bot's work. Go on without it, and say what is missing because of that.", failed: true }
      useOf(db, chat, "browser")
      const unsure = looks(act.do) ? {} : { unknown: true as const }
      const message = writingIn(db, chat), did = { kind: "browsed" as const, id: message }
      const waits = (is: boolean) => {
        if (is === queued.has(message) || !db.isOpen) return
        if (is) queued.add(message)
        else queued.delete(message)
        transaction(db, () => addDid(db, message, did))
        chats.saved(a.space)
      }
      try {
        const done = (act.do === "attach" && await bring(a, chat, message, act, signal, waits)) || await browser.act(a, chat, act, signal, waits)
        if (!signal.aborted) db.prepare("UPDATE chats SET waits = ?1 WHERE id = ?2 AND waits <> ?1").run(Number(done.waits === true), chat)
        const files = await keep(a, chat, done.files ?? [], signal)
        return { ...said(done, files), ...(done.done === "unknown" ? unsure : {}), did, ...(done.picture ? { picture: done.picture } : {}) }
      } catch (e) {
        if (!(e instanceof OutcomeUnknown)) throw e
        return { text: "It isn't known whether this happened. Read the page again before you do anything else.", failed: true, ...unsure, did }
      } finally { waits(false) }
    },
  }
}
