// Which model answers, and how: for a chat, for a new session, or for all of a bot's. What the chosen one can do
// is at the top, then the models that are pinned, then all of them by where they come from.
import type { Choice, Models, Offered } from "@fenir/protocol"
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { Icon } from "../icon.tsx"
import { calm, useGlide } from "../motion.ts"
import { linkTo } from "../places.ts"
import { useStore } from "../store.ts"
import { useChoice, type Where } from "./choice.ts"
import { fits, Pop, through, typesHere } from "./menu.tsx"
import { pin } from "./pins.ts"
import { accountOf, app, madeBy, nameOf, pinned, same } from "./state.ts"
import { able, effortName, effortOf, fastOf, Level, Tune } from "./tune.tsx"

export function ModelMenu(where: Where) {
  const { bot, chat, everywhere, onProblem } = where, models = useStore(app, (a) => a.models), presses = useStore(app, (a) => a.presses), { now, choose, until, saving, forBot, done, unknown } = useChoice(where)
  const m = now ? models?.models.find((m) => same(m.ref, now)) : undefined, effort = effortOf(m, now), fast = fastOf(m, now)
  const name = unknown ? "Model" : now ? nameOf(models, now) : models && !models.models.length && !models.loading.length ? "No model yet" : "Choose a model"
  return <Pop side={everywhere ? "left" : "right"} kind="dialog" look="picker" most={680} title="Model" onClose={done}
    label={unknown ? name : `${name}${effort ? `, ${effortName(effort).toLowerCase()} effort` : ""}${fast ? ", fast mode" : ""}, ${saving ? "saving" : until ? "waiting to take over, model" : "model"}`}
    button={<><span className={saving ? "words saving" : "words"}>{name}</span>{m && effort && <>{" "}<Level of={m} effort={effort} /><span className="how">{effortName(effort)}</span></>}{fast && <span className="faster"><Icon name="bolt" size={14} /></span>}<Icon name="down" size={15} /></>}
    inside={() => unknown ? <p className="muted">This chat is still loading</p> : !models ? <p className="muted">Loading the models</p> : !models.models.length ? <None {...models} /> : <Picker
      all={models.models} pins={pinned(models.pins, presses)} more={models.loading.length > 0} now={now} chosen={m} bot={bot && { name: bot.name, model: bot.model }}
      until={until && nameOf(models, until)} goes={forBot ? `for everything with ${bot!.name}` : chat ? "only for this chat" : "only for this session"} onChoose={(c) => void choose(c)} onProblem={onProblem} />} />
}

/** Nothing to choose from, and what to do about it. */
const None = ({ loading, problems }: Models) => loading.length ? <p className="muted">The models are on their way</p> : <>
  <p className="muted">{problems.length ? "None of the models can be used right now." : "Fenir can’t answer before it has a model."}</p>
  {[...new Set(problems.map((p) => p.why))].map((why) => <p key={why} className="small muted">{why}</p>)}
  <p><a className="button first" {...linkTo({ id: "settings", tab: "models" })}>{problems.length ? "Go to Settings" : "Add a model"}</a></p>
</>

/** From so many on, a provider's models are sorted by who made them, if they say. */
const many = 40, most = 50
/** `Map.groupBy`, which a Safari from before 2024 doesn't have. */
function by<T>(all: T[], what: (x: T) => string): Map<string, T[]> {
  const sorted = new Map<string, T[]>()
  for (const x of all) { const of = sorted.get(what(x)); if (of) of.push(x); else sorted.set(what(x), [x]) }
  return sorted
}
type Open = { account?: string | undefined; maker?: string | undefined }
function Picker({ all, pins, more, now, chosen, until, bot, goes, onChoose, onProblem }: { all: Offered[]; pins: Choice[]; more: boolean; now: Choice | null; chosen: Offered | undefined; until: string | null; bot: { name: string; model: Choice | null } | undefined; goes: string; onChoose: (c: Choice) => void; onProblem: (why: string) => void }) {
  const [find, setFind] = useState(""), top = useRef<HTMLDivElement>(null)
  const accounts = useMemo(() => by(all, (m) => m.ref.account), [all])
  const mine = pins.flatMap((p) => { const m = all.find((m) => same(m.ref, p)); return m ? [{ m, p }] : [] })
  // With nothing at hand yet, the drop down of the one in use is open, or one would have to look for what to press.
  const [open, setOpen] = useState((): Open => { const a = accounts.size === 1 || !mine.length ? chosen?.ref.account ?? all[0]!.ref.account : undefined; return { account: a, maker: chosen && a === chosen.ref.account ? madeBy(chosen).maker : undefined } })
  useGlide(top)
  const found = useMemo(() => {
    const words = find.trim().toLowerCase(), starts = (m: Offered) => Number(madeBy(m).name.toLowerCase().startsWith(words))
    return words ? all.filter((m) => fits(words, m.name, accountOf(m))).sort((x, y) => starts(y) - starts(x)) : []
  }, [all, find])

  /** One that is pinned comes back as it was used last. The one in use stays as it is. */
  const choose = (m: Offered) => { if (!same(m.ref, now)) onChoose(able(m, pins.find((p) => same(p, m.ref)))) }
  function press(m: Offered, from: HTMLElement): void {
    const on = !pins.some((p) => same(p, m.ref)), row = from.closest("[data-glide]")
    // Its row goes with it, so the keyboard needs another place.
    if (!on && row) ((row.nextElementSibling ?? row.previousElementSibling)?.querySelector<HTMLElement>("button") ?? row.closest<HTMLElement>('[role="dialog"]'))?.focus()
    onProblem("")
    pin(able(m, same(m.ref, now) ? now! : undefined), on).catch((e: Error) => onProblem(e.message))
  }
  const pinner = (m: Offered, tabIndex?: number) => { const on = pins.some((p) => same(p, m.ref)); return <button type="button" className="pin" aria-pressed={on} aria-label={`Pin ${madeBy(m).name}`} title={on ? "Unpin" : "Pin"} {...(tabIndex === undefined ? {} : { tabIndex })} onClick={(e) => press(m, e.currentTarget)}><Icon name="pin" size={17} /></button> }
  const from = (m: Offered, short = false) => [same(m.ref, bot?.model) && `${bot!.name}’s default`, !short && madeBy(m).maker, !short && accountOf(m)].filter(Boolean).join(", ")
  const row = (m: Offered, o: { of?: ReactNode; short?: boolean; glide?: boolean; tab?: boolean } = {}) => { const on = same(m.ref, now), at = from(m, o.short); return <li key={`${m.ref.account} ${m.ref.model}`} className="one" {...(on ? { "data-chosen": "" } : {})} {...(o.glide ? { "data-glide": `${m.ref.account} ${m.ref.model}` } : {})}>
    <button type="button" className="pick" data-row="" aria-pressed={on} tabIndex={o.tab ? 0 : -1} onClick={() => choose(m)}><span className="words">{madeBy(m).name}</span>{at && <span className="at">{at}</span>}<span className="end-of">{o.of ?? (m.fast && <Icon name="bolt" size={13} />)}</span></button>{pinner(m, -1)}</li> }

  function key(e: React.KeyboardEvent<HTMLElement>): void {
    // The pin beside a model, without a stop at each of them.
    const at = document.activeElement, to = at?.closest(".one") && (e.key === "ArrowRight" ? at.nextElementSibling : e.key === "ArrowLeft" ? at.previousElementSibling : null)
    if (to) { e.preventDefault(); (to as HTMLElement).focus() } else through(e, "[data-row]", find, () => setFind(""))
  }
  return <div onKeyDown={key}>
    <div className="find"><Icon name="look" size={18} /><input className="input" type="text" value={find} onChange={(e) => setFind(e.target.value)} placeholder={`Find any of ${all.length.toLocaleString("en-US")} models`} aria-label="Find a model" autoComplete="off" spellCheck={false} {...(typesHere() ? { "data-first": "" } : {})} /></div>
    <div className="chosen">{chosen && now ? <><div className="who-answers"><span><b>{madeBy(chosen).name}</b><small>{accountOf(chosen)}, {goes}</small></span>{pinner(chosen)}</div>{until && <p className="small muted">This chat is longer than it can read. {until} answers until the older part is summarized.</p>}<Tune of={chosen} choice={now} onChange={onChoose} /></>
      : <p className="small muted">{now ? `${now.model} isn’t there any more. Choose another one, ${goes}.` : `Choose a model, ${goes}.`}</p>}</div>
    <div className="models-in">
      {find.trim() ? <>
        <p className="label" role="status">{!found.length ? "No model is called that." : found.length === 1 ? "1 model" : `${found.length.toLocaleString("en-US")} models`}</p>
        <ul>{found.slice(0, most).map((m, i) => row(m, { tab: !i }))}</ul>
        {found.length > most && <p className="small muted">And {(found.length - most).toLocaleString("en-US")} more. Type more to find them.</p>}
      </> : <>
        <div ref={top} className="pinned" role="group" aria-label="Pinned">{mine.length > 0 && <p className="label">Pinned</p>}
          <ul>{mine.map(({ m, p }) => { const c = same(p, now) ? now : p, effort = effortOf(m, c); return row(m, { glide: true, tab: true, of: <>{effort && effort !== m.effort && <><span className="how">{effortName(effort)}</span><Level of={m} effort={effort} /></>}{fastOf(m, c) && <span className="faster"><Icon name="bolt" size={13} /></span>}</> }) })}</ul></div>
        <p className="label">Providers</p>
        {[...accounts].map(([id, of]) => {
          const flip = () => setOpen(open.account === id ? {} : { account: id }), makers = of.length > many && of.filter((m) => madeBy(m).maker).length > of.length / 2 ? by(of, (m) => madeBy(m).maker || "Others") : undefined
          return <Drop key={id} name={accountOf(of[0]!)} count={of.length} open={open.account === id} onFlip={flip}>{() => makers
            ? [...makers].sort(([x], [y]) => Number(x === "Others") - Number(y === "Others") || x.localeCompare(y)).map(([maker, some]) => <Drop key={maker} name={maker} count={some.length} open={open.maker === maker} onFlip={() => setOpen({ account: id, maker: open.maker === maker ? undefined : maker })}>{() => <ul>{some.map((m) => row(m, { short: true }))}</ul>}</Drop>)
            : <ul>{of.map((m) => row(m, { short: true }))}</ul>}</Drop>
        })}
        {more && <p className="small muted">More models are on their way</p>}
      </>}
    </div>
  </div>
}

/** Slides open under its name. What is in it is only drawn while it shows. */
function Drop({ name, count, open, onFlip, children }: { name: string; count: number; open: boolean; onFlip: () => void; children: () => ReactNode }) {
  const [shown, setShown] = useState(open), all = useRef<HTMLDivElement>(null), slide = useRef<HTMLDivElement>(null), was = useRef(open)
  if (open && !shown) setShown(true)
  useLayoutEffect(() => {
    if (was.current === open) return
    was.current = open
    const s = slide.current!, end = () => { if (open) all.current?.scrollIntoView({ block: "nearest", behavior: calm() ? "auto" : "smooth" }); else setShown(false) }, height = s.scrollHeight
    if (calm()) { end(); return }
    const a = s.animate([{ height: open ? "0px" : `${height}px` }, { height: open ? `${height}px` : "0px" }], { duration: 260, easing: "cubic-bezier(.2,.9,.25,1)" })
    a.onfinish = end
    return () => a.cancel()
  }, [open])
  return <div className="drop" ref={all} data-open={open || undefined}>
    <button type="button" className="pick" data-row="" aria-expanded={open} onClick={onFlip}><Icon name="down" size={16} /><span className="words">{name}</span><span className="end-of">{count.toLocaleString("en-US")}</span></button>
    <div className="slide" ref={slide} inert={!open}>{(open || shown) && children()}</div>
  </div>
}
