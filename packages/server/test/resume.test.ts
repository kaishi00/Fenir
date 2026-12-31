// Which words of the person have a stopped task go on, which only get them a button, and which do nothing.
import assert from "node:assert/strict"
import { test } from "node:test"
import { asksToGoOn } from "../src/resume.ts"

const it = { title: "Ticket checks", code: "t-1a2b3c4d" }, other = { title: "Boiler quotes", code: "t-9f8e7d6c" }
const is = (says: string, all: string[], o: { of?: typeof it; others?: typeof it[]; before?: string } = {}) => { for (const m of all) assert.equal(asksToGoOn(m, o.of ?? it, o.others ?? [other], o.before), says, m) }

test("asking for it by its name is enough", { tags: ["task.steer"] }, () => {
  is("asks", ["Go on with Ticket checks", "resume ticket checks.", "Please continue the ticket checks", "Ok, can you resume Ticket checks?", "Thanks! Now carry on with \"Ticket checks\".", "Resume Ticket checks for NEW72",
    "Give me the totals. Then go on with Ticket checks.", "I want you to continue Ticket checks", "You can go on with the ticket checks now", "Resume t-1a2b3c4d", "Go on with the ticket checking",
    "Mach bitte mit Ticket checks weiter", "Continúa con Ticket checks", "Continue avec Ticket checks", "继续 Ticket checks", "请继续做Ticket checks", "把Ticket checks继续做完", "Ticket checksを続けて", "Продолжи Ticket checks"])
  is("asks", ["继续检查车票", "请恢复检查车票的任务"], { of: { title: "检查车票", code: it.code } })
  is("asks", ["Resume the research on indoor outings"], { of: { title: "Research indoor outings below $60", code: it.code } })
  is("asks", ["Go on with one"], { of: { title: "One", code: it.code } })
})

test("so is a yes to a question that names it", { tags: ["task.steer"] }, () => {
  for (const before of ["The checks were stopped. Shall I go on with Ticket checks?", "I can't.\n\nDo you want **Ticket checks** to go on?"]) is("asks", ["Yes", "yes please", "Yes, go on with it", "ok, continue", "好的", "Ja, bitte", "go ahead"], { before })
  is("maybe", ["Yes", "Yes, go on with it"], { before: "Shall I go on with Boiler quotes?" })
  is("maybe", ["Yes", "Yes, go on with it"], { before: "Ticket checks was stopped." })
  is("no", ["No", "no, don't", "What does it cost?"], { before: "Shall I go on with Ticket checks?" })
})

test("words that could mean it, or not now, only get a button", { tags: ["task.steer"] }, () => {
  is("maybe", ["Go on with it", "continue", "Resume the ticket thing", "Should I resume Ticket checks?", "I'll resume Ticket checks tomorrow", "Go on with Ticket checks tomorrow", "Go on with Ticket checks once the audit is done", "Why was Ticket checks stopped?",
    "The memo says to resume Ticket checks", "Look at this: \"Resume Ticket checks\". What do you think of Ticket checks?", "Did you resume Ticket checks?"])
  is("maybe", ["Go on with Ticket checks"], { others: [{ title: "Ticket checks", code: "t-00000000" }] })
})

test("anything else leaves it stopped, without a question", { tags: ["task.steer"] }, () => {
  is("no", ["Read the attached audit and give only the two subtotals and combined cost, in dollars.", "Continue with the audit", "Go on with the boiler quotes", "Don't resume Ticket checks", "Never go on with Ticket checks again", "别继续Ticket checks",
    "Summarize this:\n> Resume Ticket checks", "What is in here?\n```\nResume Ticket checks now\n```", "", "Summarize this email: \"Please resume Ticket checks\""])
})
