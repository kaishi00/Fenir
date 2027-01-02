// What a person lets one of their bots do in work that another one hands it, though that one may not do it itself. All of it is here,
// whichever bots it is for, and can be taken back here. Nobody else makes one: no tool of a bot leads to it.
import { handedRights, object, parseException, type Bot, type Exception, type ForOther } from "@fenir/protocol"
import { useId, useRef, useState, type ReactNode } from "react"
import { app, askMine, Over } from "../chats/state.ts"
import { Why } from "../chats/why.tsx"
import { Submit } from "../gate/fields.tsx"
import { Icon } from "../icon.tsx"
import { useGlide } from "../motion.ts"
import { linkTo } from "../places.ts"
import { NoAnswer } from "../server.ts"
import { useStore } from "../store.ts"
import { rich, say } from "../words.ts"
import { unfolds, useSend } from "./adder.tsx"
import { put, refresh, useList } from "./lists.ts"
import { Choice, Said } from "./settings.tsx"

type Right = Exception["of"]
type Given = { key: string; giver: string; doer: string; what: ReactNode; name: string; off?: string | undefined; back: () => Promise<unknown> }
const may = (b: Bot, of: Right): boolean => (of === "commands" ? b.commands !== "off" : b[of])
const rights: Record<Right, { short: () => string; long: () => string; /** What a yes covers, which one has to know before. */ covers: (giver: Bot, doer: Bot) => string; not: (doer: string) => string }> = {
  web: {
    short: () => say("The web", "what a bot may use"), long: () => say("Search the web and open pages"),
    covers: (giver, doer) => say("{doer} may search the web and open pages in work from {giver}, even if {giver} may not.", { doer: doer.name, giver: giver.name }),
    not: (doer) => say("{doer} may not use the web itself now, so this changes nothing until it may.", { doer }),
  },
  browser: {
    short: () => say("Its browser"), long: () => say("Use its own browser, without asking"),
    covers: (giver, doer) => say("{doer} may use its own browser in work from {giver}, without asking you, even if {giver} may not. That includes every site where {doer} is signed in.", { doer: doer.name, giver: giver.name }),
    not: (doer) => say("{doer} may not use a browser itself now, so this changes nothing until it may.", { doer }),
  },
  commands: {
    short: () => say("Commands", "what a bot may use"), long: () => say("Run commands"),
    covers: (giver, doer) => doer.commands === "trusted" ? say("{doer} may run commands in work from {giver} with all that you can do on Fenir’s computer, without asking you, even if {giver} may not.", { doer: doer.name, giver: giver.name })
      : doer.commands === "ask" ? say("{doer} may run commands in work from {giver}, even if {giver} may not. It asks you before each one, as in its own chats.", { doer: doer.name, giver: giver.name })
      : say("{doer} may run commands in work from {giver}, even if {giver} may not. They stay in a box of their own, as in its own chats.", { doer: doer.name, giver: giver.name }),
    not: (doer) => say("{doer} may not run commands itself now, so this changes nothing until it may.", { doer }),
  },
}
/** What the person said "always" to, for these two alone. */
const always = (x: ForOther): { what: ReactNode; name: string } => {
  if (x.of === "browser") { const name = say("Use its own browser, without asking"); return { what: name, name } }
  if (x.of === "file") { const [site, , ...file] = x.value.split(" "), name = say("Give “{file}” to {site}, without asking", { file: file.join(" "), site: site! }); return { what: name, name } }
  return x.of === "command" ? { what: rich("Run <b></b>, without asking", { b: () => <code>{x.value}</code> }), name: say("Run {command}, without asking", { command: x.value }) }
    : { what: say("Reach {site}, without asking", { site: x.value }), name: say("Reach {site}, without asking", { site: x.value }) }
}

export function BetweenPage() {
  const all = useList("handing"), bots = useStore(app, (a) => a.data.bots), box = useRef<HTMLDivElement>(null), opener = useRef<HTMLButtonElement>(null), [adds, setAdds] = useState(false), [said, setSaid] = useState(""), [taking, setTaking] = useState<string>(), [problem, setProblem] = useState("")
  useGlide(box)
  const mine = Object.values(bots).toSorted((x, y) => x.name.localeCompare(y.name)), nameOf = (id: string) => bots[id]?.name ?? say("Another bot")
  const given: Given[] = !all ? [] : [
    ...all.handing.map((x): Given => ({ key: x.id, giver: x.giver, doer: x.doer, what: rights[x.of].long(), name: rights[x.of].long(), off: bots[x.doer] && !may(bots[x.doer]!, x.of) ? rights[x.of].not(nameOf(x.doer)) : undefined,
      back: () => askMine("DELETE", `/v1/handing/${x.id}`).then(() => put("handing", (now) => ({ ...now, handing: now.handing.filter((y) => y.id !== x.id) }))) })),
    ...all.always.map((x): Given => ({ key: `${x.of} ${x.giver} ${x.doer} ${x.value}`, giver: x.giver, doer: x.doer, ...always(x),
      back: () => askMine("DELETE", `/v1/bots/${x.doer}/allowed`, { of: x.of, value: x.value, giver: x.giver }).then(() => put("handing", (now) => ({ ...now, always: now.always.filter((y) => y !== x && !(y.of === x.of && y.value === x.value && y.giver === x.giver && y.doer === x.doer)) }))) })),
  ]
  const pairs = [...Map.groupBy(given, (x) => `${x.doer} ${x.giver}`)]
  async function back(x: Given) {
    if (taking) return
    setTaking(x.key)
    setProblem("")
    setSaid("")
    try {
      await x.back()
      setSaid(say("Taken back. It counts from the next time on."))
      requestAnimationFrame(() => { if (document.activeElement === document.body) (box.current?.querySelector<HTMLElement>("button") ?? opener.current)?.focus() })
    } catch (e) {
      if (e instanceof Over) return
      if (e instanceof NoAnswer) refresh("handing")
      setProblem(say("{problem} It may still be allowed.", { problem: (e as Error).message }))
    } finally { setTaking(undefined) }
  }
  const close = () => { setAdds(false); requestAnimationFrame(() => opener.current?.focus()) }
  return <section className="part">
    <div className="with-why"><p className="muted">{say("A bot that gets work from another one may do only what both of them may. Here you can allow more, for two bots at a time.")}</p>
      <Why about={say("What an exception covers")}>{say("It counts only for work that the one hands to the other, not the other way round and not in their own chats. It never goes beyond what the bot that does the work may do itself. Only you can make one: no bot can, whatever it reads.")}</Why></div>
    {!all ? <p className="muted" role="status">{say("Loading what you allowed")}</p> : pairs.length === 0 ? <p>{say("You haven’t allowed anything extra.")}</p>
      : <div className="pairs" ref={box}>{pairs.map(([key, of]) => <section key={key} data-glide={key}><h2>{say("{doer}, in work from {giver}", { doer: nameOf(of[0]!.doer), giver: nameOf(of[0]!.giver) })}</h2>
        <ul className="allowed">{of.map((x) => <li key={x.key}><div><p>{x.what}</p>{x.off && <p className="small muted">{x.off}</p>}</div>
          <button type="button" className="text-button" aria-label={say("Take back: {what}, {doer} in work from {giver}", { what: x.name, doer: nameOf(x.doer), giver: nameOf(x.giver) })} aria-disabled={!!taking} onClick={() => void back(x)}>{taking === x.key ? say("Taking it back") : say("Take back")}</button></li>)}</ul></section>)}</div>}
    <p className="problem" role="alert">{problem}</p>
    {mine.length < 2 ? <p className="muted">{rich("You need a second bot for this. <a>Make one</a>", { a: (x: ReactNode) => <a className="text-button" {...linkTo({ id: "bot" })}>{x}</a> })}</p>
      : adds ? <Add bots={mine} onClose={close} onDone={(x) => { put("handing", (now) => ({ ...now, handing: [...now.handing.filter((y) => y.id !== x.id), x] })); setSaid(say("Allowed. You can take it back here at any time.")); close() }} />
      : <div><button type="button" className="button first" ref={opener} onClick={() => { setAdds(true); setSaid(""); setProblem("") }}><Icon name="plus" size={16} />{say("Allow more")}</button></div>}
    <Said>{said}</Said>
  </section>
}

function Add({ bots, onClose, onDone }: { bots: Bot[]; onClose: () => void; onDone: (x: Exception) => void }) {
  const [giver, setGiver] = useState(bots[0]!.id), [doer, setDoer] = useState(bots[1]!.id), [of, setOf] = useState<Right>("web"), from = bots.find((b) => b.id === giver) ?? bots[0]!, to = bots.find((b) => b.id === doer && b !== from) ?? bots.find((b) => b !== from)!
  const { busy, problem, send } = useSend(async () => {
    try { return parseException(object(await askMine("POST", "/v1/handing", { giver: from.id, doer: to.id, of }), "answer").handing) } catch (e) { if (e instanceof NoAnswer) refresh("handing"); throw e }
  }, onDone)
  // Picking the one that is on the other side turns them round.
  return <form className="unfolds" ref={unfolds} onSubmit={send}>
    <h2>{say("Allow more")}</h2>
    <One label={say("Bot that hands work over")} bots={bots} chosen={from.id} onChoose={(id) => { if (id === to.id) setDoer(from.id); setGiver(id) }} />
    <One label={say("Bot that does it")} bots={bots} chosen={to.id} onChoose={(id) => { if (id === from.id) setGiver(to.id); setDoer(id) }} />
    <Choice label={say("What it may use")} all={handedRights.map((r) => [r, rights[r].short()] as const)} chosen={of} onChoose={setOf} />
    <div role="status"><p>{rights[of].covers(from, to)}</p>{!may(to, of) && <p className="small muted">{rights[of].not(to.name)}</p>}</div>
    <p className="problem" role="alert">{problem}</p>
    <Submit busy={busy ? say("Saving", "a change") : undefined} beside={!busy && <button type="button" className="text-button" onClick={onClose}>{say("Cancel", "a button")}</button>}>{say("Allow it")}</Submit>
  </form>
}
function One({ label, bots, chosen, onChoose }: { label: string; bots: Bot[]; chosen: string; onChoose: (id: string) => void }) {
  const id = useId()
  return <div className="field"><label htmlFor={id}>{label}</label><select id={id} className="input" value={chosen} onChange={(e) => onChoose(e.target.value)}>{bots.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></div>
}
