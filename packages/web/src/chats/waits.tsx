// What waits until the bot is done. It stands above the message box, and is in the chat once it goes in.
import type { How, Waiting } from "@fenir/protocol"
import { useLayoutEffect, useRef, useState } from "react"
import { Beside } from "../files/files.tsx"
import { backInto } from "../files/uploads.ts"
import { Icon } from "../icon.tsx"
import { rise } from "../motion.ts"
import { pathOf } from "../places.ts"
import { useStore } from "../store.ts"
import { boxOf, bringBack, intoBox } from "./back.ts"
import { Pop, through, typesHere } from "./menu.tsx"
import { changeWaiting, dropWaiting } from "./send.ts"
import { pickAgain, With } from "./skills.tsx"
import { app, chatIn, writingIn } from "./state.ts"
import { staysOut, ways, worksIn } from "./ways.ts"

const most = 4
type Act = How | "edit" | "remove"
const doing: Record<Act, string> = { steer: "Steering", interrupt: "Interrupting", queue: "Sending", edit: "Getting it back", remove: "Removing" }

export function Waits({ chat, name, onProblem }: { chat: string; name: string; onProblem: (why: string) => void }) {
  const there = useStore(app, (a) => chatIn(a, chat)?.waiting), unsent = useStore(app, (a) => a.unsent), out = useStore(app, (a) => a.unsent.filter((u) => u.chat === chat && staysOut(a, u)).map((u) => u.id).join(" ")), works = useStore(app, (a) => worksIn(a, chat)), writing = useStore(app, (a) => writingIn(a, chat))
  const [acts, setActs] = useState<Record<string, Act>>({}), [whole, setWhole] = useState(false)
  // One that didn't reach the server yet is only here.
  const all = [...(there ?? []), ...unsent.filter((u) => out.includes(u.id) && !there?.some((w) => w.id === u.id)).map((u) => ({ id: u.id, text: u.text, files: u.files, skills: u.skills, how: u.way ? "queue" as const : "steer" as const, held: false, on: u.how }))]
  async function act({ id, text, files = [], skills = [] }: Pick<Waiting, "id" | "text" | "files" | "skills">, what: Act) {
    if (acts[id]) return
    setActs((a) => ({ ...a, [id]: what }))
    onProblem("")
    try {
      if (what === "edit" || what === "remove") await dropWaiting(chat, id, what === "remove")
      else await changeWaiting(chat, id, what === "interrupt" ? (writing === undefined ? { how: "steer" } : { how: what, answer: writing }) : { how: what })
      if (what === "edit") backInto(pathOf({ id: "chat", chat }), files)
      if (what === "edit") {
        pickAgain(pathOf({ id: "chat", chat }), skills.flatMap((s) => (s.id !== null && s.name !== null ? [{ id: s.id, name: s.name }] : [])))
        intoBox(chat, text)
      }
      else if (typesHere()) boxOf(pathOf({ id: "chat", chat }))?.focus()
    } catch (e) { onProblem((e as Error).message) } finally { setActs(({ [id]: _, ...rest }) => rest) }
  }
  if (!all.length) return <p className="unseen" role="status" />
  const held = all.some((w) => w.held), shown = whole ? all : all.slice(0, most)
  return <div className="waits" data-whole={whole ? "" : undefined}>
    <p className="small muted" role="status">{held ? `${name[0]!.toUpperCase()}${name.slice(1)} didn’t get to ${all.length === 1 ? "this one. It goes" : "these. They go"} when you send ${all.length === 1 ? "it" : "them"}.` : all.every((w) => w.how === "steer") ? `Waiting for ${all.length === 1 && all[0]!.files?.length === 1 ? "its file" : "their files"}, while ${name} goes on` : `Waiting until ${name} is done`}</p>
    <ul aria-label="Messages that wait">{shown.map((w) => {
      const does = acts[w.id], words = (w.text.trim() || w.files?.[0]?.name || "").slice(0, 40), empty = !w.text.trim() && !!w.files?.every((f) => "state" in f && (f.state === "gone" || f.state === "failed")), steers = w.how === "steer" && !w.held, choices: [Act, string, string?][] = empty ? [["remove", "Remove"]] : [...(works ? [steers ? ["queue", ways.queue.name(), ways.queue.does()] : ["steer", ways.steer.name(), ways.steer.does()], ...(writing === undefined ? [] : [["interrupt", ways.interrupt.name(), ways.interrupt.does()]])] as [Act, string, string][] : []), ["edit", "Edit", "Goes back into the message box"], ["remove", "Remove"]]
      return <Row key={w.id}>
        <div>{w.text.trim() && <p>{w.text}</p>}{w.files && <Beside files={w.files} />}{w.skills && <With skills={w.skills} />}</div>
        {does ? <span className="small muted" role="status">{doing[does]}</span> : "on" in w ? <span className="small muted" role="status">{w.on === "waiting" ? "Waits for the connection" : "Sending"}{w.on === "waiting" && <button type="button" className="text-button" onClick={() => bringBack(w.id)}>Take it back</button>}</span> : <>
          {w.held && !empty && <button type="button" className="button" aria-label={`Send “${words}”`} onClick={() => void act(w, "queue")}>Send</button>}
          <Pop kind="menu" side="right" label={`Change “${words}”`} button={<Icon name="more" size={17} />} inside={(close) => <div role="menu" aria-label={`Change “${words}”`} onKeyDown={(e) => through(e, "button", "", () => {})}>
            {choices.map(([id, name, does]) => <button key={id} type="button" className="pick way-to" role="menuitem" tabIndex={-1} onClick={() => { close(false); void act(w, id) }}><span>{name}</span>{does && <span className="small muted">{does}</span>}</button>)}
          </div>} />
        </>}
      </Row>
    })}</ul>
    {all.length > most && <button type="button" className="text-button" aria-expanded={whole} onClick={() => setWhole(!whole)}>{whole ? "Show fewer" : `Show ${all.length - most} more`}</button>}
  </div>
}
function Row({ children }: { children: React.ReactNode }) {
  const row = useRef<HTMLLIElement>(null)
  useLayoutEffect(() => { rise(row.current) }, [])
  return <li ref={row}>{children}</li>
}
