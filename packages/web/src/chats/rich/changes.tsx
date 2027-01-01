// Changes to files, as `diff` writes them: each file with what was added and removed.
import { useMemo } from "react"
import { Block } from "./code.tsx"
import { readChanges, type File } from "./diff.ts"

export function Changes({ text }: { text: string }) {
  const files = useMemo(() => readChanges(text), [text])
  return <Block name="Changes" text={text}>{files.map((f, i) => <section key={i} className="changed" aria-label={f.name || "Changes"}>
    <p className="changed-name small">{f.name && <b>{f.name}</b>}<span className="added">+{f.added}<span className="unseen"> added</span></span> <span className="removed">−{f.removed}<span className="unseen"> removed</span></span></p>
    <Lines name={f.name} of={f} />
  </section>)}</Block>
}

/** What changed in one file, line by line. */
export function Lines({ name, of: f }: { name: string; of: File }) {
  return <pre tabIndex={0} role="region" aria-label={`Changes${name ? ` in ${name}` : ""}`}><code>{f.lines.map((l, k) => <span key={k} className="line" data-is={l.is}>{l.is === "place" ? "" : <span aria-hidden="true">{l.is === "added" ? "+" : l.is === "removed" ? "−" : " "} </span>}{l.is === "added" || l.is === "removed" ? <span className="unseen">{l.is}: </span> : null}{l.text}{"\n"}</span>)}</code></pre>
}
