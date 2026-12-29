import { Icon } from "../icon.tsx"
import type { Me } from "../me.ts"
import { go } from "../places.ts"

export function Home({ me }: { me: Me }) {
  return <>
    <h2 className="lead">What’s on your mind, {me.name}?</h2>
    <ul className="todo">
      <li><button onClick={() => go({ id: "settings", tab: "look" })}><span className="tile"><Icon name="drop" /></span><b>Pick your colors</b><span className="muted">Only you see them.</span></button></li>
    </ul>
  </>
}
