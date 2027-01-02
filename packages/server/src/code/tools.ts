// What a bot has in a task that works in a repository, beside the command tool: its files,
// and what becomes of its changes. The files are only touched inside the box of the task.
// So none of that ever asks. Pushing asks once for a repository, and merging each time,
// unless its person trusts the bot with everything.
import type { Tool } from "../answers.ts"
import type { Approvals, Later, Said } from "../approvals.ts"
import { addDid, type Chats } from "../chats.ts"
import type { Level } from "../command-tool.ts"
import { Refused } from "../commands.ts"
import { plain } from "../long/store.ts"
import type { Access, Db } from "../storage.ts"
import type { Tasks } from "../tasks.ts"
import { writingIn } from "../web/pages.ts"
import { useOf, worksFor } from "../handing.ts"
import { titled } from "../between.ts"
import { untagged } from "../outside.ts"
import type { Work } from "./work.ts"

const words = (description: string) => ({ type: "string", description })
const wanted: Record<string, "push" | "pull" | "merge"> = { push: "push", pull_request: "pull", merge: "merge" }
const commits = (x: number) => `${n(x)} commit${x === 1 ? "" : "s"}`
const n = (x: unknown) => Number(x).toLocaleString("en-US")

export function codeTools(chats: Chats, work: Work, approvals: Approvals, tasks: Tasks, levelOf: (a: Access, chat: string) => Level): Tool[] {
  const there = (a: Access, chat: string) => (work.of(a, chat)?.repository ?? null) !== null && levelOf(a, chat) !== "off"
  /** What came before is said first, once. */
  const file = (what: string, tell: (x: Record<string, unknown>, path: string) => string, changes = false) => async (a: Access, chat: string, input: Record<string, unknown>, signal: AbortSignal) => {
    useOf(chats.open(a), chat, "commands")
    const before = await work.ready(a, chat, signal), { path = "" } = input as { path?: string }
    try {
      const x = await work.file(a, chat, { ...input, do: what }, signal)
      if (changes) { const db = chats.open(a), message = writingIn(db, chat); addDid(db, message, { kind: "edited", id: message }) }
      return { text: [before, tell(x, path), changes ? work.crossed(a, chat, path) : ""].filter(Boolean).join("\n\n") }
    } catch (e) { if (!(e instanceof Refused)) throw e; return { text: [before, e.message].filter(Boolean).join("\n\n"), failed: true as const } }
  }
  const inside = (x: unknown) => `<outside>\n${plain(String(x))}\n</outside>`

  const has = (db: Db, chat: string, what: string, now: string) => db.prepare("SELECT 1 FROM handing WHERE chat = ? AND what = ? AND now = ?").get(chat, what, now) !== undefined
  const allow = (db: Db, chat: string, what: string, now: string) => { db.prepare("INSERT OR IGNORE INTO handing (chat, what, now) VALUES (?, ?, ?)").run(chat, what, now) }
  const yes = (said: Said) => said === "once" || said === "chat" || said === "always"
  const no = (said: Said) => said === "withdrawn" ? "The person wrote something instead of a yes, or stopped this, so nothing was done. Read what they said." : "The person said no, so nothing was done. Don't try the same in another way."
  // They answered after a restart. The yes is kept for exactly these changes, and the bot carries it out in a new answer.
  for (const kind of ["push", "merge", "older"] as const) approvals.late(kind, (a, db, r, said) => {
    const { part, what: x } = JSON.parse(r.later!) as Later
    const came = kind === "older" && said === "withdrawn" && db.prepare("SELECT 1 FROM copies WHERE chat = ? AND state = 'there'").get(r.chat) !== undefined
    if (yes(said)) { const { now, what } = x as { now: string; what: string }; allow(db, r.chat, what, now) }
    db.prepare("UPDATE parts SET result = ?, failed = ? WHERE message = ? AND nr = ? AND result IS NULL").run(came ? "The newest state could be had meanwhile, so your copy is there. Call this again." : yes(said) ? "The person allowed it. Call this again in the same way, and it is done." : no(said), Number(!yes(said) && !came), r.message, part)
    tasks.goesOn(db, r.chat, r.message)
    return () => { tasks.next(a) }
  })

  return [
    { name: "read_file", outside: true, work: "only", reads: true, there, description: "Reads a text file of the repository, with a number before each line.",
      input: { type: "object", properties: { path: words("Such as src/main.ts"), from: { type: "integer", description: "The first line, 1 if you don't say" }, lines: { type: "integer", description: "How many, 400 at most" }, character: { type: "integer", description: "Where to begin in the first line, if that is a very long one" } }, required: ["path"] },
      run: file("read", (x) => (x.total ? `Lines ${n(x.from)} to ${n(x.to)} of ${n(x.total)}${x.next ? `. Line ${n(x.to)} goes on: read on from it with character ${Number(x.next)}` : Number(x.to) < Number(x.total) ? ". Read on from the next one for the rest" : ""}\n${inside(x.text)}` : "It is empty.")) },
    { name: "search_files", outside: true, work: "only", reads: true, there, description: "Searches the repository's files, without those that Git ignores. Without text, it lists the files.",
      input: { type: "object", properties: { text: words("A regular expression"), files: words("Only these, such as *.ts or src/**/*.css") } },
      run: file("search", (x) => (x.found ? `${n(x.found)} found${Number(x.shown) < Number(x.found) ? `, the first ${n(x.shown)} are shown. Search for something narrower to see the others` : ""}\n${inside(x.text)}` : "Nothing found.")) },
    { name: "edit_file", work: "only", reads: false, there, description: "Replaces text in a file of the repository. Read it first.",
      input: { type: "object", properties: { path: words("The file"), old: words("Exactly what is there now, with enough around it to be there only once"), new: words("What comes in its place"), all: { type: "boolean", description: "Replace it everywhere in the file" } }, required: ["path", "old", "new"] },
      run: file("edit", (x, path) => `Changed ${path} at line ${n(x.line)}${Number(x.times) > 1 ? `, in ${n(x.times)} places` : ""}.`, true) },
    { name: "write_file", work: "only", reads: false, there, description: "Writes a whole file of the repository. For a file that is there, edit_file is shorter.",
      input: { type: "object", properties: { path: words("The file"), text: words("All that is to be in it") }, required: ["path", "text"] },
      run: file("write", (x, path) => (x.was === null ? `Made ${path}, ${n(x.now)} lines.` : `Wrote ${path}, ${n(x.now)} lines in place of ${n(x.was)}.`), true) },
    { name: "repository", work: "only", reads: false, there, watches: ({ do: what }) => what === "update",
      description: "What happens between your copy and the repository itself.",
      input: { type: "object", properties: { do: { type: "string", enum: ["update", "push", "pull_request", "merge"], description: "update: gets the newest state of the branch you began from, as origin/ and its name, and what tasks that belong together with this one changed, as their branches, for you to merge. push: pushes your branch. pull_request: pushes it and opens one. merge: brings your changes into the branch you began from" }, title: words("With pull_request and merge: a short title"), body: words("With pull_request: what it changes and how you checked that") }, required: ["do"] },
      async run(a, chat, input, signal) {
        const level = levelOf(a, chat), same = () => { if (levelOf(a, chat) !== level || !there(a, chat)) throw new Refused("What this bot may do was changed meanwhile, so nothing was done.") }
        useOf(chats.open(a), chat, "commands")
        const before = await work.ready(a, chat, signal), say = (text: string, failed = false) => ({ text: [before, text].filter(Boolean).join("\n\n"), ...(failed ? { failed: true as const } : {}) })
        const r = work.repository(a, work.of(a, chat)!.repository!), base = `origin/${r.base}`
        if (input.do === "update") {
          const { behind, also, older, apart } = await work.update(a, chat, signal), its = (o: { chat: string }) => `"${untagged(titled(chats.open(a), o.chat).title)}"`
          return say([behind ? `${base} is there, with ${commits(behind)} that you don't have. Merge it when you need them.` : older ? "" : `You have all that is in ${base}.`,
            ...(older ? [`The newest state of ${r.base} can't be had now (${untagged(older)}), so ${base} can be older. Try again later, and if your work ends before that, tell the person.`] : []),
            ...(apart ? [`${apart.branch} is what its address has. ${apart.behind ? `You don't have ${commits(apart.behind)} of it, and they don't` : "You have all of it. It doesn't"} go together with what the person's folder has in ${untagged(apart.files.slice(0, 20).join(", "))}.${apart.behind ? " Merge it, and keep what both are for." : ""}`] : []),
            ...also.map((o) => (o.behind ? `${o.branch} is there, with ${commits(o.behind)} of ${its(o)} that you don't have${o.open ? ". It still works on them" : ""}.` : `You have all that ${its(o)} did.`))].filter(Boolean).join("\n"))
        }
        const how = wanted[String(input.do)]
        if (!how) throw new Refused('"do" has to be update, push, pull_request or merge.')
        if (!work.isOwner(a)) throw new Refused("Here you can't push or merge. The person can look at the changes in this task and download them.")
        const db = chats.open(a), message = writingIn(db, chat), chatNow = chats.get(a, chat), bot = chats.bot(a, chatNow.bot), title = typeof input.title === "string" && input.title.trim() ? input.title.trim().slice(0, 200) : chatNow.title, body = typeof input.body === "string" ? input.body.slice(0, 20_000) : ""
        const giver = worksFor(db, chat)?.giver, whose = giver ? `For ${chats.bot(a, giver).name}, ${bot.name}` : bot.name, now = await work.save(a, chat, signal)
        if (!now) throw new Refused("There are no changes yet.")
        const onto = how === "merge" && r.folder && !work.of(a, chat)!.url ? "bring" : how, of = how === "merge" ? "merge" : "push", to = onto === "bring" ? undefined : await work.where(a, chat, signal), what = of === "merge" ? "merge" : `${how} ${to}`
        if (onto !== "bring" && !to) throw new Refused("This repository has no address to push to. The person can bring the changes in, or you can with merge.")
        same()
        if (level !== "trusted" && !has(db, chat, what, now)) {
          const part = Number(db.prepare("SELECT min(nr) AS nr FROM parts WHERE message = ? AND call IS NOT NULL AND result IS NULL").get(message)!.nr)
          const also = of === "merge" ? (await work.within(a, chat, signal)).map((id) => `"${titled(db, id).title}"`) : []
          const said = await approvals.ask(a, chat, message, of === "push"
            ? { of: "push", value: to!, title: `${whose} wants to push its changes to ${r.name}${how === "pull" ? " and open a pull request" : ""}.`, may: ["once", "always"], later: { part, what: { now, what }, command: title } }
            : { of: "merge", value: `${r.name} ${now.slice(0, 12)}`, title: `${whose} wants to bring its changes into ${r.base} of ${r.name}${also.length ? `, with those of ${also.join(", ")}` : ""}.`, may: ["once"], later: { part, what: { now, what }, command: title } },
            signal, { waits: (on) => { if (on) tasks.holds(a, chat) } })
          signal.throwIfAborted()
          if (yes(said)) allow(db, chat, what, now)
          await tasks.placeFor(a, chat, signal)
          if (!yes(said)) return say(no(said), true)
        }
        same()
        const x = await work.hand(a, chat, onto, now, { title, body, ...(of === "push" ? { to: to! } : {}) }, signal)
        if (how === "merge") return say(x.into === r.base ? `Your changes are in ${r.base} now. If you go on, you begin from its newest state.` : `The branch ${x.into} is there. ${x.why ?? ""}`)
        return say(how === "push" ? `Pushed as ${x.branch}.` : x.url ? `The pull request is ${x.url}` : `Pushed as ${x.branch}. ${x.by ? `The pull request couldn't be opened from here${x.why ? ` (${x.why})` : ""}. The person can open it: ${x.by}` : "Its address isn't on GitHub, so there is no pull request."}`)
      } },
  ]
}
