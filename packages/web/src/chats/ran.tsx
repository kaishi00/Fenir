// The commands that a bot ran for an answer: what, how it went, and what it printed. One that still runs can be stopped.
import type { Did } from "@fenir/protocol"
import { useEffect, useState } from "react"
import { Icon } from "../icon.tsx"
import { NoAnswer } from "../server.ts"
import { Code } from "./rich/code.tsx"
import { Slide } from "./slide.tsx"
import { askMine, Over } from "./state.ts"
import { lasting, useNow } from "./under.tsx"
import { say } from "../words.ts"

export type Command = Extract<Did, { kind: "command" }>
/** This many show at once. What runs always does. */
const atOnce = 3
export const over = (c: Command): boolean => c.state !== "waiting" && c.state !== "running"
const says = (c: Command): string => ({
  waiting: "Waits to run", running: "Running", ended: c.code === 0 ? "Ran" : `Ended with error ${c.code}`, stopped: "Stopped", refused: "Didn’t run", unknown: "Nobody knows how it ended",
})[c.state]

/** For how long it has been running, once that is long. Nobody has it read out as it changes. */
function Running({ since }: { since: number }) {
  const ms = useNow() - since
  return ms < 60_000 ? "Running" : say("Running for {time}", { time: lasting(ms) })
}

export function Ran({ chat, all }: { chat: string; all: Command[] }) {
  const [more, setMore] = useState(false), hidden = more ? [] : all.slice(0, -atOnce).filter(over)
  return <div className="rans">
    {hidden.length > 0 && <button type="button" className="text-button small" onClick={() => setMore(true)}>Show {hidden.length === 1 ? "one more command" : `${hidden.length} more commands`}</button>}
    {all.filter((c) => !hidden.includes(c)).map((c) => <One key={c.id} of={c} chat={chat} />)}
  </div>
}

export function One({ of: c, chat }: { of: Command; chat: string }) {
  const [open, setOpen] = useState(false), [asked, setAsked] = useState(false), [problem, setProblem] = useState(""), first = (c.text ?? "").trim().split("\n")[0]!
  useEffect(() => { if (c.stopping) setAsked(false) }, [c.stopping]) // what is asked next is something else
  async function stop(): Promise<void> {
    if (asked) return
    setAsked(true)
    setProblem("")
    try { await askMine("POST", `/v1/chats/${chat}/commands/${c.id}/stop`, c.stopping ? { wait: false } : {}) } catch (e) {
      setAsked(false)
      if (!(e instanceof Over)) setProblem(e instanceof NoAnswer ? `${e.message} The command goes on.` : (e as Error).message)
    }
  }
  return <div className="drop ran" data-open={open || undefined}>
    <div className="ran-top"><button type="button" className="pick" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="down" size={16} /><span className="words">{c.state === "running" && c.began !== undefined ? <Running since={c.began} /> : says(c)}{c.machine && ` on ${c.machine}`}</span><code className="at">{c.text === null ? "Forgotten" : first}</code></button>
      {!over(c) && <button type="button" className="text-button" aria-disabled={asked} aria-label={c.stopping ? `Stop waiting for ${first}` : `Stop ${first}`} onClick={() => void stop()}>{c.stopping ? "Stop waiting" : asked ? "Stopping" : "Stop"}</button>}</div>
    {c.why && <p className="small muted">{c.why}</p>}
    <p className="problem small" role="alert">{problem}</p>
    <Slide open={open}>{() => <div className="ran-more">
      {c.text !== null && <Code kind="Command" text={c.text} open />}
      {c.state !== "refused" && <p className="small muted">{c.machine && !c.boxed ? `On ${c.machine}, with all that the account there can do.` : !c.boxed ? "With all that your own account on that computer can do." : `${c.machine ? `On ${c.machine}, in a box. It could change only this chat’s folder there` : "In a box. It could change only this chat’s folder"}, and reach ${[...(c.web ? ["any public site"] : []), ...c.sites].join(", ") || "no site"}.`}</p>}
      {c.output && c.output.bytes > 0 ? <Code kind="What it printed" text={printed(c.output, c.rest)} open={false} /> : over(c) && c.state !== "refused" && (c.rest === "lost" || c.state !== "unknown") && <p className="small muted">{c.rest === "lost" ? "What it printed isn’t kept anymore." : "It printed nothing."}</p>}
      {c.rest === "saved" && <p><a className="button small" href={`/v1/chats/${chat}/commands/${c.id}/output`} download="output.txt" aria-label={`Download all that ${first} printed`}>Download all of it</a></p>}
    </div>}</Slide>
  </div>
}

/** Of a long one there is only the beginning and the end here. */
function printed({ head, tail, bytes }: NonNullable<Command["output"]>, rest: Command["rest"]): string {
  const left = bytes - new TextEncoder().encode(head + tail).length
  return left > 0 ? `${head}\n… ${left.toLocaleString("en-US")} more bytes, ${rest === "lost" ? "which weren’t kept" : rest === "saved" ? "which are in the download" : "which are still on their way"} …\n${tail}` : head + tail
}
