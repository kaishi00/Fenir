import { most } from "@fenir/protocol"
import { LongText, tokensIn, costs } from "../chats/texts.tsx"
import { useEdit } from "../chats/edits.ts"
import { Speaks } from "./hearing.tsx"
import { say } from "../words.ts"
import { useList } from "./lists.ts"

/** What a person wrote about themselves, for all of their bots. */
export function AboutYou() {
  useList("profile") // keeps it current while one looks
  const { value } = useEdit("profile")
  return <><section className="part">
    <p className="muted">{say("All of your bots read this before they answer, in every chat. Write what they should always know: what to call you, who you live with, what you do. Only you change it, and nobody else here sees it.")}</p>
    <LongText of="profile" label={say("About you")} unseen hint={say("- Call me Ana.\n- I live in Lyon with two children and a dog.\n- I’m allergic to walnuts.")} max={most.profile} versions="/v1/profile/versions" in="versions" />
    {value !== undefined && <p className="small muted">{costs(tokensIn(value))}</p>}
  </section><Speaks /></>
}
