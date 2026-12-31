// The tool with which a bot uses its browser. It reads a page as text, acts on
// what it read by references, and each time gets what changed.
import type { Act, BrowserOf, Done } from "./browser.ts"
import type { Tool } from "./answers.ts"
import type { Approvals } from "./approvals.ts"
import type { Chats } from "./chats.ts"
import { Refused, type Commands } from "./commands.ts"
import { OutcomeUnknown } from "./runner-asks.ts"
import type { Access, Db } from "./storage.ts"
import { writingIn } from "./web/pages.ts"

const does = ["open", "read", "find", "click", "type", "choose", "key", "scroll", "back", "tab", "close"] as const
const longest = 10_000

export const mayBrowse = (db: Db, chat: string): boolean => db.prepare("SELECT b.browser FROM bots b JOIN chats c ON c.bot = b.id WHERE c.id = ?").get(chat)?.browser === 1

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
    case "key": return { ...page, do: "key", key: words("text") }
    case "scroll":
      if (given("text") && input.text !== "up" && input.text !== "down") throw new Refused("`text` is up or down for `scroll`.")
      return { ...page, do: "scroll", to: input.text === "up" ? "up" : "down" }
    case "back": return { ...page, do: "back" }
    case "tab": case "close": return { ...page, do: input.do, tab: number("tab") }
    default: throw new Refused(`\`do\` is one of ${does.join(", ")}.`)
  }
}

function said(d: Done): { text: string; failed?: true } {
  const why = d.waits ? `${d.why ?? ""} Stop using the browser, and tell the person that you go on when they write to you after giving it back.`.trim() : d.why
  return { text: [why, d.page?.text].filter(Boolean).join("\n\n") || "Done.", ...(d.done === "yes" ? {} : { failed: true }) }
}

/** `there`: whether this person's bots can have a browser at all. */
export function browserTool(chats: Chats, browser: Pick<BrowserOf, "act">, commands: Pick<Commands, "platform">, approvals: Pick<Approvals, "ask" | "allowed">, waitMs = 30 * 60_000): Tool {
  /** Asks the person before it acts on a site where the browser is signed in. A page asks for one or two at most: its own and that of a frame. */
  async function acts(a: Access, chat: string, act: Act, signal: AbortSignal): Promise<Done> {
    const db = chats.open(a), once = new Set<string>(), asked = new Set<string>()
    for (;;) {
      // Looked up each time, since the person can take any of it back while another question waits.
      if (!mayBrowse(db, chat)) throw new Refused("This bot may not use a browser anymore. Nothing was done.")
      const may = [...asked].filter((site) => once.has(site) || approvals.allowed(a, chat, "site", site))
      const done = await browser.act(a, chat, { ...act, may }, signal), { site } = done
      if (site === undefined || may.includes(site)) return done
      if (!approvals.allowed(a, chat, "site", site)) {
        const { name } = chats.bot(a, chats.get(a, chat).bot)
        const said = await approvals.ask(a, chat, writingIn(db, chat), { of: "site", value: site, title: `${name} wants to click and type on ${site}, where its browser is signed in.`, may: ["chat", "always"] }, signal, { mostMs: waitMs })
        if (said === "declined") return { done: "no", why: `The person said no to acting on ${site}. Nothing was done. Don't try it there in another way.` }
        if (said === "withdrawn") return { done: "no", why: `The person didn't answer whether you may act on ${site}, so nothing was done. Stop here, and say what you would do there.` }
        if (said === "once") once.add(site)
      }
      asked.add(site)
    }
  }
  const can = (a: Access) => commands.platform(a) === "linux"
  return {
    name: "browser", outside: true, rounds: 30, work: true,
    description: "A web browser of your own, for pages that need clicks or typing. It keeps sign-ins. To only read a page, use `read` or `search_web` if you have them. Pages come as numbered lines with references like [e12]. Give the page number that you read last with everything that changes something. The person can take over: ask them to when a page wants a password, a code or a payment.",
    input: {
      type: "object", required: ["do"],
      properties: {
        do: { type: "string", enum: [...does] },
        page: { type: "integer", description: "The page number you read last" },
        ref: { type: "string", description: "For click, type and choose" },
        text: { type: "string", description: "What to type, find or choose, a key like Enter, or up or down for scroll" },
        enter: { type: "boolean", description: "Press Enter after typing" },
        address: { type: "string" },
        new_tab: { type: "boolean" },
        tab: { type: "integer" },
        from: { type: "integer", description: "The line to read on from" },
      },
    },
    there: (a, chat) => mayBrowse(chats.open(a), chat) && can(a),
    async run(a, chat, input, signal) {
      const db = chats.open(a)
      if (!mayBrowse(db, chat)) throw new Refused("This bot may not use a browser. The person can change that in the bot's settings.")
      if (!can(a)) throw new Refused("There is no browser for this person here.")
      const act = actOf(input)
      try { return { ...said(await acts(a, chat, act, signal)), did: { kind: "browsed" } } } catch (e) {
        if (!(e instanceof OutcomeUnknown)) throw e
        return { text: "It isn't known whether this happened. Read the page again before you do anything else.", failed: true, did: { kind: "browsed" } }
      }
    },
  }
}
