import { useId, useState, type ReactNode, type Ref } from "react"
import { say } from "../words.ts"

type Input = { label: string; ref?: Ref<HTMLInputElement>; value: string; onChange: (value: string) => void }

export function Field({ label, onChange, ...input }: Input & Omit<React.ComponentProps<"input">, "onChange">) {
  const id = useId()
  return <div className="field"><label htmlFor={id}>{label}</label><input className="input" id={id} onChange={(e) => onChange(e.target.value)} {...input} /></div>
}

export const shortest = 10
/** `fresh`: one that is chosen now. The ribbon under it fills until it is long enough. */
export function Password({ label, onChange, value, ref, fresh = false }: Input & { fresh?: boolean }) {
  const id = useId(), [shown, show] = useState(false), n = value.length
  return <div className="field">
    <label htmlFor={id}>{label}</label>
    <div className="password">
      <input className="input" id={id} {...(ref ? { ref } : {})} type={shown ? "text" : "password"} value={value} onChange={(e) => onChange(e.target.value)} autoComplete={fresh ? "new-password" : "current-password"} autoCapitalize="none" spellCheck={false} {...(fresh ? { "aria-describedby": `${id}-long` } : {})} />
      <button type="button" className="text-button" aria-label={shown ? say("Hide the password") : say("Show the password")} onClick={() => show(!shown)}>{shown ? say("Hide", "a button beside a password") : say("Show", "a button beside a password")}</button>
    </div>
    {fresh && <>
      <div className="ribbon" aria-hidden="true"><i style={{ width: `${Math.min(100, (n / shortest) * 100)}%` }} /></div>
      <p className="small muted" id={`${id}-long`}>{!n ? say("At least {n, plural, one {# character} other {# characters}}", { n: shortest }) : n < shortest ? say("{n, number} of {all, plural, one {# character} other {# characters}}", { n, all: shortest }) : say("Long enough")}</p>
    </>}
  </div>
}

/** The button that sends a form. While the server checks it says so, and keeps the focus. */
export function Submit({ children, busy, wait = 0, beside }: { children: ReactNode; busy: string | undefined; wait?: number; beside?: ReactNode }) {
  return <div className="submit"><button className="button first" aria-disabled={!!busy || wait > 0}>{wait > 0 ? say("Try again in {wait, number} s", { wait }) : (busy ?? children)}</button>{beside}</div>
}
