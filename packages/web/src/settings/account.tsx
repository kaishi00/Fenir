import { useState } from "react"
import { asText } from "../chats/log.ts"
import { app } from "../chats/state.ts"
import { allWays, setUsual, useUsual, ways } from "../chats/ways.ts"
import { copy } from "../copy.ts"
import { signOut, type Me } from "../me.ts"
import { NoAnswer } from "../server.ts"
import { useStore } from "../store.ts"
import { ChangePassword, Devices } from "./devices.tsx"
import { Notify } from "./notify.tsx"
import { Choice, Said } from "./settings.tsx"
import { Version } from "./version.tsx"

const roles: Record<string, string> = { owner: "You look after this Fenir", member: "Member", guest: "Guest" }

export function Account({ me }: { me: Me }) {
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState("")
  const unsent = useStore(app, (a) => a.unsent.length), [sure, setSure] = useState(false), [copied, setCopied] = useState("")
  const usual = useUsual()
  async function leave() {
    if (busy) return
    if (unsent && !sure) { setSure(true); return }
    setBusy(true)
    setProblem("")
    try { await signOut() } catch (e) { setProblem(`${(e as Error).message} ${e instanceof NoAnswer ? "Whether you’re signed out isn’t known yet. Try again when it’s back." : "You’re still signed in."}`) } finally { setBusy(false) }
  }
  return <>
    <section className="part myself"><span className="person huge" data-letter={[...me.name][0]} /><div><h2>{me.name}</h2><p className="muted">{roles[me.role] ?? me.role}</p></div></section>
    <Notify me={me} />
    <section className="part">
      <h2>Writing while a bot works</h2>
      <p className="muted">What Send does first on this device. The arrow beside it has the other two.</p>
      <Choice label="Writing while a bot works" all={allWays.map((w) => [w, ways[w].name] as const)} chosen={usual} onChoose={setUsual} />
      <p className="small muted" role="status">{ways[usual].does}.</p>
    </section>
    <Devices me={me} />
    <ChangePassword me={me} />
    <section className="part">
      <h2>Sign out here</h2>
      <p className="muted">What this device keeps of yours is removed. Your chats stay in Fenir.</p>
      {sure && unsent > 0 && <p role="alert"><b>{unsent === 1 ? "One message hasn’t been sent yet." : `${unsent} messages haven’t been sent yet.`}</b> <span className="muted">Signing out now deletes {unsent === 1 ? "it" : "them"}.</span></p>}
      <div><button className="button" aria-disabled={busy} onClick={leave}>{busy ? "Signing out" : sure && unsent ? "Sign out anyway" : "Sign out"}</button></div>
      <p className="problem" role="alert">{problem}</p>
    </section>
    <section className="part">
      <h2>If Fenir feels slow</h2>
      <p className="muted">This device remembers its last connections and what took long. It holds no words from your chats.</p>
      <div><button className="button" onClick={() => void copy(asText()).then((ok) => setCopied(ok ? "Copied" : "This browser doesn’t allow copying"))}>Copy the connection log</button></div>
      <Said>{copied}</Said>
    </section>
    <Version />
  </>
}
