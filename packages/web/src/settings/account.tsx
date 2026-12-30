import { useState } from "react"
import { signOut, type Me } from "../me.ts"
import { NoAnswer } from "../server.ts"

const roles: Record<string, string> = { owner: "You look after this Fenir", member: "Member", guest: "Guest" }

export function Account({ me }: { me: Me }) {
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState("")
  async function leave() {
    if (busy) return
    setBusy(true)
    setProblem("")
    try { await signOut() } catch (e) { setProblem(`${(e as Error).message} ${e instanceof NoAnswer ? "Whether you’re signed out isn’t known yet. Try again when it’s back." : "You’re still signed in."}`) } finally { setBusy(false) }
  }
  return <>
    <section className="part myself"><span className="person huge" data-letter={me.name[0]} /><div><h2>{me.name}</h2><p className="muted">{roles[me.role] ?? me.role}</p></div></section>
    <section className="part">
      <h2>Sign out here</h2>
      <p className="muted">What this device keeps of yours is removed. Your chats stay in Fenir.</p>
      <div><button className="button" aria-disabled={busy} onClick={leave}>{busy ? "Signing out" : "Sign out"}</button></div>
      <p className="problem" role="alert">{problem}</p>
    </section>
  </>
}
