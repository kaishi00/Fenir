// All skills of the person, for all of their bots.
import type { Skill } from "@fenir/protocol"
import { useRef, useState } from "react"
import { Icon } from "../icon.tsx"
import { line } from "../chats/connection.ts"
import { fits, Menu } from "../chats/menu.tsx"
import { app } from "../chats/state.ts"
import { dayOf } from "../chats/when.ts"
import { useGlide } from "../motion.ts"
import { linkTo } from "../places.ts"
import { useList } from "../settings/lists.ts"
import { useStore } from "../store.ts"
import { localeNow, say } from "../words.ts"
import { names } from "./skills.ts"

const sorts = { name: () => say("By name"), last: () => say("Last used first"), idle: () => say("Not used for longest first") }
/** While one looks elsewhere. */
const left = { sort: "name" as keyof typeof sorts, words: "" }
const byName = (a: Skill, b: Skill) => a.name.localeCompare(b.name, localeNow(), { sensitivity: "base" })
/** One that was never used waits since it was made. */
const since = (s: Skill) => s.used.last ?? s.created
const order = { name: byName, last: (a: Skill, b: Skill) => (b.used.last ?? 0) - (a.used.last ?? 0) || byName(a, b), idle: (a: Skill, b: Skill) => since(a) - since(b) || byName(a, b) }
export const usedOf = ({ used: { last, times } }: Skill): string => (last === null ? say("Never used.") : say("Used {times, plural, one {once} other {# times}}, last: {day}.", { times, day: dayOf(last) }))

export function Skills() {
  const all = useList("skills"), [sort, setSort] = useState(left.sort), [words, setWords] = useState(left.words), told = useStore(line, (l) => l.told), list = useRef<HTMLUListElement>(null)
  useStore(app, (a) => a.data.bots) // for their names
  useGlide(list)
  const find = words.trim(), shown = all?.filter((s) => !find || fits(find, s.name, s.description, names(s.bots))).sort((a, b) => Number(b.pinned) - Number(a.pinned) || order[sort](a, b))
  return <div className="skills">
    <p className="muted">{say("How something is done, saved once, so that your bots do it the same way each time. A bot opens one when it fits what you ask. You can also pick one with / in a message.")}</p>
    <div className="buttons"><a className="button first" {...linkTo({ id: "skill", skill: "new" })}><Icon name="plus" size={16} />{say("Write one")}</a><a className="button" {...linkTo({ id: "skill", skill: "import" })}>{say("Import one")}</a></div>
    {!shown ? <p className="muted" role="status">{told ? say("Your skills haven’t been loaded on this device yet. They come when the connection is back.") : say("Loading", "while something comes from the server")}</p>
      : !all!.length ? <div className="empty"><h2 className="lead">{say("No skills yet")}</h2><p className="muted">{say("Write one, import one that someone made, or tell a bot in a chat: “Save how we did this as a skill.”")}</p></div>
      : <><div className="known-top">
        <div className="find"><Icon name="look" size={18} /><input className="input" type="search" aria-label={say("Search your skills")} placeholder={say("Search", "in an empty search box")} value={words} autoComplete="off" onChange={(e) => { left.words = e.target.value; setWords(e.target.value) }} /></div>
        <span className="skill-sort"><Menu side="right" label={say("{order}, order", { order: sorts[sort]() })} button={<><span className="words">{sorts[sort]()}</span><Icon name="down" size={15} /></>} items={Object.entries(sorts).map(([id, name]) => ({ id, name: name() }))} chosen={sort} onChoose={(id) => { left.sort = id as typeof sort; setSort(left.sort) }} /></span>
      </div>
      {!shown.length && <p className="muted" role="status">{say("No skill for “{find}”.", { find })}</p>}
      <ul className="skill-list" ref={list} aria-label={say("Your skills")}>{shown.map((s) => <Row key={s.id} of={s} />)}</ul></>}
  </div>
}
function Row({ of: s }: { of: Skill }) {
  const state = s.off ? say("Off", "a skill that isn’t in use") : s.fits.how === "not-yet" ? say("Can’t be used yet") : ""
  return <li data-glide={s.id}><a className="pick skill" {...linkTo({ id: "skill", skill: s.id })}>
    <span className="skill-name"><b>{s.name}</b>{s.pinned && <><Icon name="pin" size={15} /><span className="unseen">, {say("Pinned", "a skill that stays on top")}</span></>}{state && <span className="state">{state}</span>}</span>
    <span className="skill-what">{s.description}</span>
    <span className="small">{s.bots.length ? say("For {bots}.", { bots: names(s.bots) }) : say("No bot has it.")} {usedOf(s)}</span>
  </a></li>
}
