// The owner lets everyone here use an account of theirs, up to a limit for whoever they like, and sees how much each took.
import { object, parseAccount, parseAccounts, parseUses, type Account, type Limit, type Use } from "@fenir/protocol"
import { useEffect, useId, useRef, useState, type ReactNode } from "react"
import { flushSync } from "react-dom"
import { line } from "../chats/connection.ts"
import { app } from "../chats/state.ts"
import { dayOf } from "../chats/when.ts"
import { Field, Submit } from "../gate/fields.tsx"
import { getting, me } from "../me.ts"
import { ask, NoAnswer } from "../server.ts"
import { store, useStore } from "../store.ts"
import { unfolds } from "./adder.tsx"
import { longest, useList, type Person } from "./lists.ts"
import { Choice, Said } from "./settings.tsx"
import { both, counted, estimated, together, unknown } from "./totals.ts"
import { number } from "../words.ts"

/** What was read last, by account, so that it is there at once the next time. */
const uses = store<Record<string, Use[]>>({})
let whose = me()?.person
getting.on(() => { if (me()?.person !== whose) { whose = me()?.person; uses.set({}) } })
function useUses(account: string): { all: Use[] | undefined; lost: boolean } {
  const on = useStore(line, (l) => l.on), all = useStore(uses, (u) => u[account]), [lost, setLost] = useState(false)
  useEffect(() => {
    let over = false, again: ReturnType<typeof setTimeout>
    // Nobody is told what others use, so this looks again now and then, for as long as someone looks at it.
    const next = (ms: number) => { clearTimeout(again); again = setTimeout(() => { if (document.visibilityState === "visible") void load() }, ms) }
    const back = () => { if (document.visibilityState === "visible") next(0) }
    const load = () => ask("GET", `/v1/accounts/${account}/uses?zone=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)}`).then(parseUses).then((now) => {
      if (over) return
      setLost(false)
      uses.set({ ...uses.get(), [account]: now })
      next(60_000)
    }).catch(() => {
      if (over) return
      setLost(true)
      next(10_000)
    })
    void load()
    document.addEventListener("visibilitychange", back)
    return () => { over = true; clearTimeout(again); document.removeEventListener("visibilitychange", back) }
  }, [account, on])
  return { all, lost }
}

/** Accounts whose last change got no answer, so what is shown of them may be out of date. Also after their row was closed. */
const unsure = new Set<string>()

export function Share({ of: a, onDone }: { of: Account; onDone: (a: Account) => void }) {
  const [on, setOn] = useState(a.share !== null), models = useStore(app, (x) => x.models?.models)
  const faster = models?.flatMap((m) => m.ref.account === a.id && m.from === null && m.fast ? [m.fast.costs === "price" ? m.fast.times : 0] : []).sort((x, y) => x - y) ?? [], least = faster[0], most = faster.at(-1)
  // One change after another, each made from what the one before left. Only the switch says `on`, so nothing else turns sharing on again.
  const latest = useRef(a), before = useRef<Promise<unknown>>(Promise.resolve())
  latest.current = a
  function change(f: (now: Account) => Shared): Promise<void> {
    const mine = before.current.then(async () => {
      if (unsure.has(a.id)) { // the change before may have gone through
        const now = parseAccounts(await ask("GET", "/v1/accounts")).find((x) => x.id === a.id)
        if (!now) throw new Error("This account isn’t here any more.")
        unsure.delete(a.id)
        latest.current = now
        onDone(now)
      }
      try { const next = await share(a, f(latest.current)); latest.current = next; onDone(next) } catch (e) { if (e instanceof NoAnswer) unsure.add(a.id); throw e }
    })
    before.current = mine.catch(() => {})
    return mine
  }
  return <div className="share">
    <Turn name="Let everyone here use it" on={a.share !== null} onAsk={setOn} onTurn={(on) => change(() => ({ on }))}>You see how much each person uses. Fenir doesn’t show you what they write{a.kind === "address" ? ", but whoever runs the address gets it" : ""}. Turning this off ends answers that others are getting from it.</Turn>
    {a.share && <div className="share" hidden={!on}>{(most !== undefined || a.share.fast) && <Turn name="Let others use fast mode" on={a.share.fast} onTurn={(fast) => change(() => ({ fast }))}>
      Their answers come quicker, and {least && most ? `cost you about ${least === most ? most : `${least} to ${most}`} times as much` : "cost you more"}. Turning this off sets their chats back to the normal speed.</Turn>}<Others of={a} limits={a.share.limits} stuck={a.share.stuck} onChange={change} />
      {a.share.limits.length > 0 && <Kept percent={a.share.kept} onSet={(kept) => change(() => ({ kept }))} />}</div>}
  </div>
}
/** `onAsk`: what it is turned to while the server hasn't answered, and then what came of it. */
function Turn({ name, on: is, onAsk, onTurn, children }: { name: string; on: boolean; onAsk?: (on: boolean) => void; onTurn: (on: boolean) => Promise<void>; children: ReactNode }) {
  const [asked, setAsked] = useState<boolean>(), [problem, setProblem] = useState(""), on = asked ?? is, id = useId()
  useEffect(() => onAsk?.(on), [on])
  async function turn() {
    if (asked !== undefined) return
    setAsked(!on)
    setProblem("")
    try { await onTurn(!on) } catch (e) { setProblem(`${(e as Error).message} ${e instanceof NoAnswer ? "Whether it changed isn’t known yet." : "It stays as it was."}`) } finally { setAsked(undefined) }
  }
  return <><div className="turn"><div><b id={id}>{name}</b><p className="small muted">{children}</p></div>
    <button type="button" className="switch" role="switch" aria-checked={on} aria-disabled={asked !== undefined} aria-labelledby={id} onClick={() => void turn()} /></div>
    <p className="problem" role="alert">{problem}</p></>
}
/** How much of a limit Fenir leaves alone when nobody asked it for something. */
function Kept({ percent, onSet }: { percent: number; onSet: (kept: number) => Promise<void> }) {
  const [asked, setAsked] = useState<number>(), [problem, setProblem] = useState(""), now = asked ?? percent, last = useRef(0)
  const all = [...new Set([0, 10, 20, 30, 50, percent])].sort((x, y) => x - y).map((n) => [String(n), n ? `${n}%` : "Nothing"] as const)
  async function set(kept: number) {
    if (kept === now && !problem) return // after one whose answer never came, what is shown may not be what is saved
    const n = ++last.current // each waits for the one before, and the last one counts
    setAsked(kept)
    setProblem("")
    try { await onSet(kept) } catch (e) { if (n === last.current) setProblem(`${(e as Error).message} ${e instanceof NoAnswer ? "Whether it changed isn’t known yet." : "It stays as it was."}`) } finally { if (n === last.current) setAsked(undefined) }
  }
  return <div><b>Kept for chats and tasks</b><p className="small muted">Fenir also uses this model by itself, to shorten long chats and remember what was said. It leaves this much of everyone’s limit alone then.</p>
    <Choice label="Kept of each limit" all={all} chosen={String(now)} onChoose={(n) => void set(Number(n))} /><p className="problem" role="alert">{problem}</p></div>
}
type Shared = { on?: boolean; limits?: Limit[]; fast?: boolean; kept?: number }
const share = async (a: Account, body: Shared) => parseAccount(object(await ask("PUT", `/v1/accounts/${a.id}/share`, body), "answer").account)

function Others({ of: a, limits, stuck, onChange }: { of: Account; limits: Limit[]; stuck: { person: string; needs: number }[] | undefined; onChange: (f: (now: Account) => { limits: Limit[] }) => Promise<void> }) {
  const people = useList("people"), others = people?.filter((p) => p.id !== me()?.person), { all, lost } = useUses(a.id), [said, setSaid] = useState("")
  if (!others) return <p className="small muted" role="status">Loading who is here</p>
  if (!others.length) return <p className="small muted">Nobody else is here yet. Whoever joins can use it at once.</p>
  /** The server takes all limits at once, and knows only those of people who are here. */
  async function set(p: Person, limit: Omit<Limit, "person"> | undefined) {
    await onChange((now) => {
      if (!now.share) throw new Error("It isn’t shared any more.")
      return { limits: [...now.share.limits.filter((l) => l.person !== p.id && others!.some((o) => o.id === l.person)), ...(limit ? [{ person: p.id, ...limit }] : [])] }
    })
    setSaid(limit ? `The limit for ${p.name} is saved.` : `${p.name} has no limit now.`)
  }
  const days = [...new Set(all?.map((u) => u.day))].sort().reverse()
  return <>
    <ul className="limits">{others.map((p) => <One key={p.id} person={p} limit={limits.find((l) => l.person === p.id)} uses={all?.filter((u) => u.person === p.id)} lost={lost} needs={stuck?.find((s) => s.person === p.id)?.needs} onSet={(l) => set(p, l)} />)}</ul>
    <Said>{said}</Said>
    {days.length > 0 && <details><summary>Every day as a table</summary><div className="wide" tabIndex={0} role="region" aria-label={`Every day with ${a.name}`}><table>
      <thead><tr><th scope="col">Day</th><th scope="col">Who</th><th scope="col">Counted</th><th scope="col">Estimated</th><th scope="col">Not known</th></tr></thead>
      <tbody>{days.flatMap((day) => all!.filter((u) => u.day === day).map((u) => <tr key={`${day} ${u.person}`}><th scope="row">{dayOf(noon(day), true)}</th><td>{u.name}</td><td>{counted(u.totals)}</td><td>{estimated(u.totals)}</td><td>{unknown(u.totals)}</td></tr>))}</tbody>
    </table></div></details>}
    <p className="small muted">Estimated and unknown requests count towards a limit too, by what Fenir thinks they took. The answer that goes over a limit is still finished.</p>
  </>
}
const noon = (day: string) => new Date(`${day}T12:00:00`).getTime()

function took(uses: Use[] | undefined, lost: boolean): string {
  if (!uses) return lost ? "What they used didn’t come. Fenir tries again." : "Loading what they used"
  const old = lost ? ". Fenir couldn’t bring this up to date, and tries again." : ""
  if (!uses.length) return `Nothing in the last ${longest} days${old}`
  const t = together(uses)
  return `${[both(t.final) && `${counted(t)} tokens counted`, both(t.estimated) && `${estimated(t).toLowerCase()} estimated`, t.unknown.requests && `${unknown(t)}, not known`].filter(Boolean).join("; ") || "No tokens"} in the last ${longest} days${old}`
}

const spans = [["1", "24 hours"], ["7", "7 days"], ["30", "30 days"]] as const
const within = (days: number) => spans.find(([d]) => d === String(days))?.[1] ?? `${days} days`
/** "50000", "50,000" and "50 000". Undefined for anything else, so that "1.5" never turns into 15. */
const amount = (typed: string) => { const t = typed.trim(), n = /^(\d+|\d{1,3}([., ]\d{3})+)$/.test(t) ? Number(t.replace(/\D/g, "")) : 0; return Number.isSafeInteger(n) && n > 0 ? n : undefined }
function One({ person: p, limit, uses, lost, needs, onSet }: { needs: number | undefined; person: Person; limit: Limit | undefined; uses: Use[] | undefined; lost: boolean; onSet: (limit: Omit<Limit, "person"> | undefined) => Promise<void> }) {
  const [open, setOpen] = useState(false), opener = useRef<HTMLButtonElement>(null)
  // Drawn at once: after an answer from the server, the next frame could come before the button is back.
  const close = () => { flushSync(() => setOpen(false)); requestAnimationFrame(() => opener.current?.focus()) }
  return <li><span className="person" data-letter={[...p.name][0]} />
    <div><b>{p.name}</b><p className="small muted">{took(uses, lost)}</p><p className="small">{limit ? `At most ${number(limit.tokens)} tokens in ${within(limit.days)}` : "No limit"}</p>
      {needs !== undefined && <p className="small">{`Fenir can’t shorten long chats here or remember what was said, because it needs about ${number(needs)} tokens at once. Keep less for chats and tasks, or raise this limit.`}</p>}</div>
    {open ? <Edit person={p} limit={limit} onSet={async (l) => { await onSet(l); close() }} onClose={close} />
      : <button type="button" className="text-button" ref={opener} aria-label={`${limit ? "Change the limit" : "Set a limit"} for ${p.name}`} onClick={() => setOpen(true)}>{limit ? "Change the limit" : "Set a limit"}</button>}
  </li>
}
function Edit({ person: p, limit, onSet, onClose }: { person: Person; limit: Limit | undefined; onSet: (limit: Omit<Limit, "person"> | undefined) => Promise<void>; onClose: () => void }) {
  const [tokens, setTokens] = useState(limit ? number(limit.tokens) : ""), [days, setDays] = useState(String(limit?.days ?? 30)), [busy, setBusy] = useState(""), [problem, setProblem] = useState(""), input = useRef<HTMLInputElement>(null)
  const all: (readonly [string, string])[] = spans.some(([d]) => d === String(limit?.days ?? 30)) ? [...spans] : [...spans, [String(limit!.days), within(limit!.days)]]
  async function send(what: "save" | "none") {
    if (busy) return
    const n = amount(tokens)
    if (what === "save" && !n) { setProblem("Type a whole number of tokens, such as 50,000."); input.current?.focus(); return }
    setBusy(what)
    setProblem("")
    try { await onSet(what === "save" ? { tokens: n!, days: Number(days) } : undefined) } catch (e) {
      setProblem(`${(e as Error).message} ${e instanceof NoAnswer ? "Whether it was saved isn’t known yet." : "The limit stays as it was."}`)
      setBusy("")
    }
  }
  return <form className="unfolds" ref={unfolds} aria-label={`A limit for ${p.name}`} onSubmit={(e) => { e.preventDefault(); void send("save") }}>
    <Field label="At most this many tokens" ref={input} value={tokens} onChange={setTokens} inputMode="numeric" autoComplete="off" placeholder="50,000" />
    <div className="option"><span className="small muted">In any</span><Choice label="In any" all={all} chosen={days} onChoose={setDays} /></div>
    <p className="problem" role="alert">{problem}</p>
    <Submit busy={busy === "save" ? "Saving" : undefined} beside={busy === "save" ? null : <>
      {limit && <button type="button" className="text-button" aria-disabled={!!busy} onClick={() => void send("none")}>{busy === "none" ? "Taking it away" : "No limit"}</button>}
      {!busy && <button type="button" className="text-button" onClick={onClose}>Cancel</button>}</>}>Save the limit</Submit>
  </form>
}
