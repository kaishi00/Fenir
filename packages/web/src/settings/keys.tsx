import { shortcuts } from "../frame/keys.ts"
import { mac, presses, shownOf } from "../frame/press.ts"
import { say } from "../words.ts"

const Keys = ({ of }: { of: string[] }) => <dd>{of.map((k) => <kbd key={k}>{k}</kbd>)}</dd>
/** The keys of the whole app. */
export function KeysPage() {
  return <>
    <dl className="keys">
      {shortcuts.map((s) => <div key={s.id}><dt>{s.name()}</dt><Keys of={shownOf(presses[s.id])} /></div>)}
      <div><dt>{say("Back", "to what was open before")}</dt><Keys of={mac ? ["⌘", "["] : ["Alt", "←"]} /></div>
      <div><dt>{say("Forward", "to what was open after this")}</dt><Keys of={mac ? ["⌘", "]"] : ["Alt", "→"]} /></div>
    </dl>
    <p className="small muted">{say("The Back button on a mouse works too. It closes what you opened last, such as a picture or a panel, and then goes to the page before.")}</p>
  </>
}
