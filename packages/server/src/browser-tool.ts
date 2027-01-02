// The tool with which a bot uses its browser. It reads a page as text, acts on
// what it read by references, and each time gets what changed.
import { largestFile, type Act, type BrowserOf, type Done, type Waits } from "./browser.ts"
import type { Tool } from "./answers.ts"
import type { AskPerson } from "./approvals.ts"
import { addDid, type Chats } from "./chats.ts"
import type { Kept } from "./kept/store.ts"
import { Refused } from "./commands.ts"
import { bothMay, useOf, whoseRights } from "./handing.ts"
import { waitsForBrowser } from "./handback.ts"
import { codeOf, short } from "./long/store.ts"
import { OutcomeUnknown } from "./runner-asks.ts"
import { transaction, type Access, type Db } from "./storage.ts"
import type { Tasks } from "./tasks.ts"
import { writingIn } from "./web/pages.ts"

const does = ["open", "read", "find", "click", "type", "choose", "key", "scroll", "back", "tab", "close", "attach", "ask", "look"] as const
/** What one step can type. More at once would be more than the connection to the browser takes. */
const longest = 10_000, longestTyped = 200_000, off = "This bot may not use a browser. The person can change that in the bot's settings."

/** It may unless its person said no. */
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
    if (!Number.isSafeInteger(v) || (v as number) < 0) throw new Refused(k === "tab" ? `\`${input.do}\` needs \`tab\`: 1 for the first, and so on, as the page lists them if there are several.` : `\`${input.do}\` needs \`${k}\`, a number.`)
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
      if (typeof text !== "string") throw new Refused("`type` needs `text`. An empty one clears the field.")
      if (text.length > longestTyped) throw new Refused(`\`type\` takes at most ${longestTyped} characters at once. If the page takes files, give it this as one with \`attach\`.`)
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
const uses: Record<(typeof does)[number], string[]> = { ask: ["text"], open: ["address", "new_tab"], read: ["from"], find: ["text"], click: ["ref"], type: ["ref", "text", "enter"], choose: ["ref", "text"], key: ["text"], scroll: ["text"], back: [], look: [], attach: ["ref", "text"], tab: ["tab"], close: ["tab"] }
const looks = (what: unknown) => what === "open" || what === "read" || what === "find" || what === "look"

function said(d: Done & { skipped?: true }, files: string[] = []): { text: string; failed?: true } {
  const why = [d.why, d.skipped ? "They want you to go on without it. Do what you can, and say what is missing." : d.waits && "Something else needs you first, so you don't wait any longer. Use the browser again once you have seen to that, if the work still needs it: it waits until they are done. If you end your answer instead, you go on by yourself once they give it back."].filter(Boolean).join(" ")
  const picture = d.picture && "The picture shows what is on the screen now. What is black in it may be hidden from you. You have it only for a while, so note what matters."
  return { text: [why, ...files, picture, d.page?.text].filter(Boolean).join("\n\n") || "Done.", ...(d.done === "yes" ? {} : { failed: true }) }
}

/** Before a bot works for another one in its own browser, where it is signed in and the other isn't, the person is asked, once for the two. Gives whether it may. */
async function askPair(chats: Chats, ask: AskPerson, a: Access, chat: string, signal: AbortSignal): Promise<boolean> {
  const db = chats.open(a), [own, ...givers] = whoseRights(db, chat, "browser")
  if (!own || !givers.length) return true
  const { name } = chats.bot(a, own)
  const may = async (giver: string, other = chats.bot(a, giver).name) => ["always", "once"].includes(await ask(a, chat, writingIn(db, chat), { of: "browser", value: giver, title: `${name} wants to use its own browser for work that ${other} gave it. ${name} may be signed in to sites there that ${other} isn’t.`, may: ["always"] }, signal))
  for (const giver of [...givers, ...givers]) if (!await may(giver)) return false // it can have waited for its turn since, and the person can have taken their yes back
  return true
}

/** `kept`: comes later, since that needs what needs the tools. */
export function browserTool(chats: Chats, browser: Pick<BrowserOf, "act" | "take" | "give" | "hold" | "there" | "takeOver" | "handBack">, kept: () => Pick<Kept, "got" | "forPage">, ask: AskPerson, places: Pick<Tasks, "holds" | "placeFor">): Tool {
  /** The answers that wait for a browser, because as many run already as may, or for the person who has it. */
  const waiting = new Map<string, Waits>()
  chats.showsDid("browsed", (a, message) => ({ kind: "browsed", ...(waiting.get(message) === "turn" ? { queued: true } : waiting.has(message) || waitsForBrowser(chats.open(a), message) ? { yours: true } : {}) }))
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
  async function bring(a: Access, chat: string, message: string, act: Extract<Act, { do: "attach" }>, signal: AbortSignal, waits: (on: Waits | null) => void, news: AbortSignal | undefined): Promise<Done | undefined> {
    const { file: what, ...where } = act, f = kept().forPage(a, chat, what!)
    // The browser holds it in memory, and its program takes at most 50 MB that way. So nobody is asked for what can't be done.
    if (f.size > largestFile) return { done: "no", why: `This file has ${Math.round(f.size / 1e6)} MB, and a page can get one of up to ${largestFile / 2 ** 20} MB from you. The person can give it to the page themselves.` }
    const first = await browser.act(a, chat, where, signal, waits, news), { site } = first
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
  /** Gives the browser to the person for something that only they can do, and goes on when they say that it's done, whenever that is. */
  async function askThem(a: Access, chat: string, message: string, what: unknown, signal: AbortSignal, remembers: (is: boolean) => void, waits: (on: Waits | null) => void, news: AbortSignal | undefined): Promise<Done> {
    if (typeof what !== "string" || !what.trim()) throw new Refused("`ask` needs `text`: what the person is to do in the browser.")
    let back: Promise<boolean> | undefined
    await browser.takeOver(a, chat)
    remembers(true)
    const answer = await ask(a, chat, message, { of: "at-browser", value: chat, title: `${chats.bot(a, chats.get(a, chat).bot).name} needs you in its browser: ${short(what, 1000)}`, may: ["once"] }, signal, (said) => {
      remembers(said === "withdrawn" && mayBrowse(chats.open(a), chat))
      if (said !== "withdrawn") back = browser.handBack(a, chat).then(() => true, () => false) // at once: once there is a place to go on, they can have it again
    })
    if (!mayBrowse(chats.open(a), chat)) throw new Refused(off)
    if (answer === "withdrawn") return { done: "no", waits: true, why: "The person hasn't said that it's done, and has the browser now." }
    if (answer === "declined") return { done: "no", why: "The person won't do this. Go on without it, and say what is missing." }
    if (!await back) return { done: "no", waits: true, why: "The person says that it's done, but the browser didn't answer, so they may still have it. You go on by yourself once they give it back." }
    const now = await browser.act(a, chat, { do: "read" }, signal, waits, news)
    return { ...now, why: `The person says that it's done, and gave the browser back. Go by what the page shows now. ${now.why ?? ""}`.trim() }
  }
  return {
    name: "browser", outside: true, work: true, reads: false, aside: (input) => Object.keys(input).filter((k) => k !== "do" && !(does.includes(input.do as "ask") && uses[input.do as "ask"].includes(k))), watches: ({ do: what }) => looks(what), acts: ({ do: what }) => (looks(what) && what !== "open" ? false : "again"), // a page can change by itself, and some addresses do something when they are opened
    description: "A web browser of your own, for pages that need clicks or typing. It keeps sign-ins. To only read a page, use `read` or `search_web` if you have them. Pages come as numbered lines with references like [e12]. Give the page number that you read last with everything that changes something. Where a page wants a password, a code, card details or anything else that only the person can do, `ask` them: they get the browser, and you go on from there once they are done.",
    input: {
      type: "object", required: ["do"],
      properties: {
        do: { type: "string", enum: does.filter((d) => d !== "look") },
        page: { type: "integer", description: "The page number you read last" },
        ref: { type: "string", description: "For click, type, choose and attach" },
        text: { type: "string", description: "What to type, find or choose, a key like Enter, up or down for scroll, or the code or name of a file that attach gives to the page, or what the person is to do for ask" },
        enter: { type: "boolean", description: "Press Enter after typing" },
        address: { type: "string" },
        new_tab: { type: "boolean" },
        tab: { type: "integer", description: "For tab and close, from 1" },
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
    async run(a, chat, input, signal, news, sees) {
      const db = chats.open(a)
      if (!mayBrowse(db, chat)) throw new Refused(off)
      if (!browser.there(a)) throw new Refused("There is no browser for this person here now. On a computer with Windows or a Mac, Fenir uses the one in its app, which has to be open.")
      const act = input.do === "ask" ? undefined : actOf(input)
      if (act?.do === "look" && !sees) throw new Refused("You can't see pictures. `read` gives you the page's text.")
      const may = await askPair(chats, ask, a, chat, signal)
      if (!mayBrowse(db, chat)) throw new Refused(off)
      if (!may) return { text: "The person doesn't want this browser used for that bot's work. Go on without it, and say what is missing because of that.", failed: true }
      useOf(db, chat, "browser")
      const unsure = looks(input.do) ? {} : { unknown: true as const }
      const message = writingIn(db, chat), did = { kind: "browsed" as const, id: message }
      /** Its chat remembers that it waits, also when the server stops: then giving the browser back lets it go on. */
      const remembers = (is: boolean) => { if (!signal.aborted && db.isOpen) db.prepare("UPDATE chats SET waits = ?1 WHERE id = ?2 AND waits <> ?1").run(Number(is), chat) }
      const waits = (on: Waits | null) => {
        if (on === (waiting.get(message) ?? null) || !db.isOpen) return
        if (on) waiting.set(message, on)
        else waiting.delete(message)
        transaction(db, () => { addDid(db, message, did); remembers(on === "person") })
        chats.saved(a.space)
        if (on === "person") places.holds(a, chat, "browser")
      }
      try {
        const done: Done & { skipped?: true } = act ? (act.do === "attach" && await bring(a, chat, message, act, signal, waits, news)) || await browser.act(a, chat, act, signal, waits, news) : await askThem(a, chat, message, input.text, signal, remembers, waits, news)
        if (done.done === "no" && !done.waits && !mayBrowse(db, chat)) throw new Refused(off) // also what waited for its turn until then
        remembers(done.waits === true && !done.skipped)
        waits(null)
        const files = await keep(a, chat, done.files ?? [], signal)
        return { ...said(done, files), ...(done.done === "unknown" ? unsure : {}), did, ...(done.picture ? { picture: done.picture } : {}) }
      } catch (e) {
        remembers(false)
        if (!(e instanceof OutcomeUnknown)) throw e
        return { text: "It isn't known whether this happened. Read the page again before you do anything else.", failed: true, ...unsure, did }
      } finally {
        waits(null)
        if (!signal.aborted) await places.placeFor(a, chat, signal)
      }
    },
  }
}
