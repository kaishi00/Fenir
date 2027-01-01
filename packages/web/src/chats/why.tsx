// What only some people want to know about a setting, behind a small sign beside its name. What one has to know to decide
// stays on the page: who gets something, what it costs, and what can go wrong.
import type { ReactNode } from "react"
import { Icon } from "../icon.tsx"
import { say } from "../words.ts"
import { Pop } from "./menu.tsx"

/** `about`: the name that it stands beside. */
export const Why = ({ about, children }: { about: string; children: ReactNode }) =>
  <span className="why"><Pop button={<Icon name="info" size={16} />} label={say("More about “{name}”", { name: about })} title={about} side="left" kind="dialog" look="little told-why" inside={() => <p className="small">{children}</p>} /></span>
/** A heading with one beside it. */
export const Titled = ({ name, level: H = "h2", label = false, children }: { name: string; level?: "h2" | "h3"; label?: boolean; children: ReactNode }) =>
  <div className="with-why"><H className={label ? "label" : undefined}>{name}</H><Why about={name}>{children}</Why></div>
