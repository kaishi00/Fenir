import { Fragment } from "react"
import { Saves } from "./files/save.tsx"
import { Frame } from "./frame/frame.tsx"
import { codeInLink, Gate } from "./gate/gate.tsx"
import { Drawings } from "./mark/mark.tsx"
import { getting } from "./me.ts"
import { useStore } from "./store.ts"
import { speaking } from "./words.ts"

/** Either someone is in, or they are at the gate, as someone who opened an invitation is. One person's app never becomes the next one's: the key makes it a new one. */
export function App() {
  const now = useStore(getting), language = useStore(speaking, (s) => s.language)
  return <Fragment key={language}>
    <Drawings />
    {now.at === "in" && !codeInLink() ? <><Frame key={now.me.person} me={now.me} /><Saves key={`${now.me.person} saves`} /></> : <Gate now={now} />}
  </Fragment>
}
