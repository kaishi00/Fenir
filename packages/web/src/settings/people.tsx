import { appLink, id, integer, object, parseSpaces, text, type HowReached, type Spaces } from "@fenir/protocol"
import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { copy as copyText, wordFor } from "../copy.ts"
import { Field, Submit } from "../gate/fields.tsx"
import { sizeOf } from "../files/files.tsx"
import { megabytes } from "../files/uploads.ts"
import { Why } from "../chats/why.tsx"
import { Icon } from "../icon.tsx"
import { getting, me as who, type Me } from "../me.ts"
import { rise, useGlide } from "../motion.ts"
import { askMine } from "../chats/state.ts"
import { NoAnswer, Refused } from "../server.ts"
import { dateOf } from "../chats/when.ts"
import { unfolds, useSend } from "./adder.tsx"
import { put, refresh, useList, type Invite } from "./lists.ts"
import { number, say } from "../words.ts"
import { PortionPart, SkillLimitsPart } from "./portion.tsx"
import { Scan } from "./scan.tsx"
import { Turn } from "./share.tsx"
import { Choice, Said } from "./settings.tsx"

const roles: Record<string, string> = { owner: "Looks after this Fenir", member: "Member", guest: "Guest" }
const can = { member: "Uses what you share, and can add model accounts of their own.", guest: "Chats with the models you share." } as const
/** The server can't say a code twice, so a link can be copied only until the app is closed. */
const codes = new Map<string, string>()
getting.on(() => { if (!who()) codes.clear() })
const local = /^(localhost|127\..*|\[::1\])$/.test(location.hostname)

export function People({ me }: { me: Me }) {
  const owner = me.role === "owner", people = useList("people"), made = useList("invites", owner), away = useList("away", owner), rows = useRef<HTMLUListElement>(null), opener = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false), [busy, setBusy] = useState<string>(), [said, setSaid] = useState(""), [problem, setProblem] = useState("")
  // Whoever just joined is a person now, also while the list of invitations is still on its way.
  const invites = made?.filter((i) => !people?.some((p) => p.name === i.name))
  const [now, setNow] = useState(Date.now), others = people?.filter((p) => p.id !== me.person) ?? []
  useEffect(() => {
    const next = Math.min(...(made ?? []).map((i) => i.expires).filter((t) => t > now))
    if (!Number.isFinite(next)) return
    const t = setTimeout(() => setNow(Date.now()), Math.min(2 ** 31 - 1, Math.max(1000, next - Date.now() + 100)))
    return () => clearTimeout(t)
  }, [made, now])
  useGlide(rows)
  const back = () => requestAnimationFrame(() => opener.current?.focus())
  async function withdraw(i: Invite) {
    if (busy) return
    setBusy(i.id)
    setSaid("")
    setProblem("")
    try {
      await askMine("DELETE", `/v1/invites/${i.id}`).catch((e) => { if (!(e instanceof Refused && e.status === 404)) throw e })
      put("invites", (all) => all.filter((x) => x.id !== i.id))
      setSaid(`The link for ${i.name} no longer works.`)
      back()
    } catch (e) { setProblem(`${(e as Error).message} The link for ${i.name} may still work.`) } finally { setBusy(undefined) }
  }
  async function copy(i: Invite) {
    setSaid((await copyText(linkOf(i.id, away))) ? `The link for ${i.name} is copied.` : "This browser doesn’t allow copying. Select the link instead.")
  }
  return <>
    <section className="part">
      <div className="with-why"><p className="muted">{say("Everyone has their own bots, chats and memory. Only someone who can read the server’s disk could see another person’s.")}</p><Why about={say("Who sees what")}>In Fenir, nobody can open someone else’s, not even the owner. Someone who can read the server’s disk still could, so keep that computer safe.</Why></div>
      {people ? <ul className="lines" ref={rows}>
        {people.map((p) => <li key={p.id} data-glide={p.id}><span className="person" data-letter={[...p.name][0]} /><div><b>{p.name}</b><p className="small muted">{roles[p.role] ?? p.role}{p.id === me.person ? ", you" : ""}</p></div></li>)}
        {owner && invites?.map((i) => <li key={i.id} data-glide={i.id}><span className="person invited" data-letter={[...i.name][0]} /><div><b>{i.name}</b><p className="small muted">{roles[i.role] ?? i.role}, invited. {i.expires > now ? `The link works once, until ${dateOf(i.expires)}` : "The link has expired. Withdraw it to invite them again."}</p></div>
          <div className="buttons">
            <button className="text-button" aria-label={`${busy === i.id ? "Withdrawing" : "Withdraw"} the invitation for ${i.name}`} aria-disabled={!!busy} onClick={() => void withdraw(i)}>{busy === i.id ? "Withdrawing" : "Withdraw"}</button>
            {codes.has(i.id) && i.expires > now && <button className="button" id={`copy-${i.id}`} aria-label={`Copy link for ${i.name}`} onClick={() => void copy(i)}>Copy link</button>}
          </div>
          {codes.has(i.id) && i.expires > now && <div className="link"><code tabIndex={0} aria-label={`The link for ${i.name}`}>{linkOf(i.id, away)}</code>
            <p className="small muted">{local && !away?.address ? "This address only works on the server’s own computer. Open Fenir at its address in your network, and invite from there." : "Send it to them. It’s shown only now, so copy it before you close Fenir."}</p>
            {away && <><Scan text={scanned(i.id, away)} name={say("The code for {name} to scan", { name: i.name })} /><p className="small muted">{!away.address && (away.way === null || away.way === "home") ? say("With the Fenir app on their phone, they can scan this instead. It works only in your own network, until you choose another way under Remote access.") : say("With the Fenir app on their phone, they can scan this instead.")}</p></>}</div>}
        </li>)}
      </ul> : <p className="muted" role="status">Loading who is here</p>}
      <p className="problem" role="alert">{problem}</p>
      {owner && (open ? <InviteForm close={(one) => { flushSync(() => { setOpen(false); if (one) setSaid(`The link for ${one.name} is ready.`) }); if (one) { requestAnimationFrame(() => document.getElementById(`copy-${one.id}`)?.focus()) } else back() }} />
        : <div><button className="button first" ref={opener} onClick={() => { setOpen(true); setSaid(""); setProblem("") }}><Icon name="plus" size={16} />Invite someone</button></div>)}
      <Said>{said}</Said>
    </section>
    {owner && <Room />}
    {owner && <SkillLimitsPart />}
    {owner && others.length > 0 && <PortionPart />}
    {owner && <section className="part"><details>
      <summary>Someone forgot their password</summary>
      <p className="muted">It can only be reset on the server itself, so nobody can open another person’s Fenir from here. Run this there, {others.length > 1 && "with their name instead of NAME, "}and give them the code it prints.</p>
      <code className="command" tabIndex={0}>pnpm fenir-server reset-password {others.length > 1 ? "NAME" : resetFor(others[0] ?? { id: me.person, name: me.name })}</code>
    </details></section>}
  </>
}
const mb = (bytes: number) => number(megabytes(bytes))
let last: Promise<unknown> = Promise.resolve()
/** One after the other, so that an answer that comes late brings nothing old back. */
function setSpace(to: object): Promise<Spaces> {
  const mine = last.catch(() => {}).then(async () => { const all = parseSpaces(await askMine("PUT", "/v1/space", to)); put("space", () => all); return all })
  last = mine
  return mine
}
/** How much each person may add. The owner sees how much their files take, and nothing else of them. */
function Room() {
  const now = useList("space"), all = now?.people, [open, setOpen] = useState<string>(), [said, setSaid] = useState(""), list = useRef<HTMLUListElement>(null), was = useRef(open)
  const done = (of: string) => (words: string) => { setOpen((o) => (o === of ? undefined : o)); setSaid(words) } // another may be open by now
  // Back to what opened it, once that is there again.
  useLayoutEffect(() => { if (!open && was.current) list.current?.querySelector<HTMLElement>(`[data-glide="${was.current}"] button`)?.focus(); was.current = open }, [open])
  useGlide(list)
  if (!all?.length) return null
  const { largest: { file, media }, memory, whole } = now!
  return <section className="part"><h2>Room for files</h2>
    <p className="muted">How much of this computer each person’s files take. You don’t see which files they are.</p>
    <ul className="lines limits" ref={list}>{all.map((p) => <li key={p.person} data-glide={p.person}><span className="person" data-letter={[...p.name][0]} /><div><b>{p.name}</b><p className="small muted">{p.used ? sizeOf(p.used) : "No files"}{p.limit === null ? "" : p.used ? ` of at most ${sizeOf(p.limit)}` : `, at most ${sizeOf(p.limit)}`}</p></div>
      {open !== p.person && <button type="button" className="text-button" aria-label={`${p.limit === null ? "Set a limit" : "Change the limit"} for ${p.name}`} onClick={() => { setOpen(p.person); setSaid("") }}>{p.limit === null ? "Set a limit" : "Change the limit"}</button>}
      {open === p.person && <LimitFor label={say("GB for {name}’s files", { name: p.name })} now={p.limit} onDone={done(p.person)} save={async (limit) => { await setSpace({ person: p.person, limit }); return limit }}
        says={(l) => (l === null ? say("{name} has no limit now.", { name: p.name }) : say("{name} may add up to {size} now. What is there already stays.", { name: p.name, size: sizeOf(l) }))} />}</li>)}
      <li data-glide="file"><span className="person" aria-hidden="true"><Icon name="file" size={16} /></span><div><b>{say("One file")}</b><p className="small muted">{file === null ? say("As large as there is space for") : say("Up to {n} MB, for everyone", { n: mb(file) })}</p></div>
        {open !== "file" && <button type="button" className="text-button" aria-label={say("Change how large one file can be")} onClick={() => { setOpen("file"); setSaid("") }}>{say("Change", "how large a file can be")}</button>}
        {open === "file" && <LimitFor label={say("MB for one file")} unit="MB" now={file} onDone={done("file")} save={async (bytes) => (await setSpace({ largest: { file: bytes } })).largest.file}
          note={say("It always keeps 1 GB of the disk free.")} says={(l) => (l === null ? say("A file can be as large as there is space for now.") : say("A file can have up to {n} MB now.", { n: mb(l) }))} />}</li>
      {file !== null && <li data-glide="media"><span className="person" aria-hidden="true"><Icon name="file" size={16} /></span><div><b>{say("One sound or video")}</b><p className="small muted">{media === null ? say("As large as there is space for") : say("Up to {n} MB, for everyone", { n: mb(media) })}</p></div>
        {open !== "media" && <button type="button" className="text-button" aria-label={say("Change how large one sound or video can be")} onClick={() => { setOpen("media"); setSaid("") }}>{say("Change", "how large a file can be")}</button>}
        {open === "media" && <LimitFor label={say("MB for one sound or video")} unit="MB" now={media} least={file} onDone={done("media")} save={async (bytes) => (await setSpace({ largest: { media: bytes } })).largest.media}
          says={(l) => (l === null ? say("A sound or video can be as large as there is space for now.") : say("A sound or video can have up to {n} MB now.", { n: mb(l) }))} />}</li>}
      <li data-glide="memory"><span className="person" aria-hidden="true"><Icon name="file" size={16} /></span><div><b>{say("Memory for reading a file")}</b><p className="small muted">{memory === null ? say("As much as it needs") : say("Up to {n} MB, for each file", { n: mb(memory) })}</p></div>
        {open !== "memory" && <button type="button" className="text-button" aria-label={say("Change how much memory reading a file may take")} onClick={() => { setOpen("memory"); setSaid("") }}>{say("Change", "how much memory reading a file may take")}</button>}
        {open === "memory" && <LimitFor label={say("MB of memory for reading a file")} unit="MB" now={memory} least={256 * 2 ** 20} onDone={done("memory")} save={async (bytes) => (await setSpace({ memory: bytes })).memory}
          note={say("A file that needs more is read in parts where that works. Otherwise it stays, and says what is missing.")} says={(l) => (l === null ? say("Reading a file may take as much memory as it needs now.") : say("Reading a file may take up to {n} MB of memory now.", { n: mb(l) }))} />}</li></ul>
    <Turn name={say("Read every archive to the end")} on={whole} onTurn={async (on) => { await setSpace({ whole: on }) }}>{say("Without this, Fenir stops reading by itself where a zip or another archive unpacks to more than 100 times its size, since some are made to fill a disk. Bots still see what else is in it and can open each file. It holds for files that are added from now on.")}</Turn>
    <Said>{said}</Said>
  </section>
}
/** `unit`: what the person types it in. `least`: in bytes. `note`: what to know before. `save`: gives what is saved. `says`: what it is then. */
function LimitFor({ label, unit = "GB", now, least = 1, note, save, says, onDone }: { label: string; unit?: "GB" | "MB"; now: number | null; least?: number; note?: string; save(limit: number | null): Promise<number | null>; says(limit: number | null): string; onDone: (words: string) => void }) {
  const inMb = unit === "MB", [shown] = useState(now === null ? "" : String(inMb ? megabytes(now) : now / 1e9)), [was] = useState(now), [n, setN] = useState(shown), input = useRef<HTMLInputElement>(null), typed = Number(n.trim().replace(",", ".")), limit = was !== null && n === shown ? was : Math.round(typed * (inMb ? 2 ** 20 : 1e9)) // what is shown may be rounded
  // One at a time, so that saving and taking away can't cross.
  const [taking, setTaking] = useState(false), to = useRef<number | null>(null), { busy, problem, setProblem, send } = useSend(() => save(to.current), (l: number | null) => onDone(says(l)))
  const go = (l: number | null, e?: React.FormEvent) => { if (busy) return e?.preventDefault(); to.current = l; setTaking(l === null); send(e) }
  return <form className="unfolds" ref={unfolds} onSubmit={(e) => { if (n.trim() && limit >= least && Number.isSafeInteger(limit)) return go(limit, e); e.preventDefault(); setProblem(limit > 0 && limit < least ? say("It can’t be less than {n} MB.", { n: mb(least) }) : inMb ? say("Type how many MB, such as 100.") : say("Type how many GB, such as 5 or 0.5.")); input.current?.focus() }}>
    <Field label={label} ref={input} value={n} onChange={setN} inputMode="decimal" autoComplete="off" placeholder={inMb ? "100" : "5"} />
    {note && <p className="small muted">{note}</p>}
    <p className="problem" role="alert">{problem}</p>
    <Submit busy={busy ? (taking ? "Taking it away" : "Saving") : undefined} beside={!busy && <button type="button" className="text-button" onClick={() => onDone("")}>Cancel</button>}>Save the limit</Submit>
    {now !== null && !busy && <div><button type="button" className="text-button" onClick={() => go(null)}>No limit</button></div>}
  </form>
}
const resetFor = (p: { id: string; name: string }) => wordFor(p.name) ?? p.id
const linkOf = (invite: string, away: HowReached | undefined) => `${(away?.address ?? location.origin).replace(/\/$/, "")}/join#${codes.get(invite)}`
/** Who Fenir is and every way to it, so that the phone needs nothing typed. An address only if there is no other way. */
const scanned = (invite: string, { key, relay, at, address }: HowReached) => appLink({ key, relay, at, address: address ?? (key ? null : location.origin), code: codes.get(invite)! })

function InviteForm({ close }: { close: (made: Invite | undefined) => void }) {
  const [name, setName] = useState(""), [role, setRole] = useState<keyof typeof can>("member"), [busy, setBusy] = useState(false), [problem, setProblem] = useState(""), first = useRef<HTMLInputElement>(null)
  async function make(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return
    if (!name.trim()) return first.current?.focus()
    setBusy(true)
    setProblem("")
    try {
      const x = object(await askMine("POST", "/v1/invites", { name: name.trim(), role }), "invite"), made = { id: id(x.id), name: name.trim(), role, expires: integer(x.expires, "expires") }
      codes.set(made.id, text(x.code, "code"))
      put("invites", (all) => [...all.filter((i) => i.id !== made.id), made])
      close(made)
    } catch (e) {
      setBusy(false)
      if (e instanceof NoAnswer) refresh("invites") // it may have been made
      setProblem(e instanceof NoAnswer ? `${e.message} If ${name.trim()} is in the list when it’s back, withdraw that invitation and make a new one, because its link got lost.` : (e as Error).message)
      if (e instanceof Refused) first.current?.focus()
    }
  }
  return <form className="unfolds" ref={(e) => { if (e && !e.dataset.open) { e.dataset.open = ""; rise(e); first.current?.focus() } }} onSubmit={(e) => void make(e)}>
    <h2>Invite someone</h2>
    <Field label="Their name" ref={first} value={name} onChange={setName} maxLength={100} autoComplete="off" autoCapitalize="words" spellCheck={false} />
    <div className="option"><Choice label="As a member or a guest" all={[["member", "Member"], ["guest", "Guest"]] as const} chosen={role} onChoose={setRole} /><span className="small muted">{can[role]}</span></div>
    <p className="problem" role="alert">{problem}</p>
    <Submit busy={busy ? "Making the link" : undefined} beside={!busy && <button type="button" className="text-button" onClick={() => close(undefined)}>Cancel</button>}>Make the link</Submit>
  </form>
}
