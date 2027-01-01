// Which words of the person have a stopped task go on, which only get them a button, and which do nothing.
import assert from "node:assert/strict"
import { test } from "node:test"
import { asksToGoOn } from "../src/resume.ts"

const it = { title: "Ticket checks", code: "t-1a2b3c4d" }, other = { title: "Boiler quotes", code: "t-9f8e7d6c" }
const is = (says: string, all: string[], o: { of?: typeof it; others?: typeof it[]; before?: string; only?: true } = {}) => { for (const m of all) assert.equal(asksToGoOn(m, o.of ?? it, o.others ?? [other], o.before, o.only), says, m) }

test("asking for it by its name is enough", { tags: ["task.steer"] }, () => {
  is("asks", ["Go on with Ticket checks", "resume ticket checks.", "Please continue the ticket checks", "Ok, can you resume Ticket checks?", "Thanks! Now carry on with \"Ticket checks\".", "Resume Ticket checks for NEW72", "Resume Ticket checks and tell me the total", "Resume Ticket checks please, thanks",
    "Give me the totals. Then go on with Ticket checks.", "I want you to continue Ticket checks", "You can go on with the ticket checks now", "Resume t-1a2b3c4d", "Go on with the ticket checking",
    "Mach bitte mit Ticket checks weiter", "Continúa con Ticket checks", "Continue avec Ticket checks", "继续 Ticket checks", "继续Ticket checks，然后告诉我总数", "继续Ticket checks并告诉我总数", "请继续做Ticket checks", "把Ticket checks继续做完", "Let Ticket checks continue", "Keep working on Ticket checks", "Setze Ticket checks fort", "Ticket checks bitte fortsetzen", "Kannst du Ticket checks fortsetzen?", "Ticket checksを続けて", "Ticket checksを続けてください", "Ticket checks를 계속해 주세요", "继续一下Ticket checks", "Продолжи Ticket checks"])
  is("asks", ["继续检查车票", "请恢复检查车票的任务"], { of: { title: "检查车票", code: it.code } })
  is("asks", ["Resume the research on indoor outings"], { of: { title: "Research indoor outings below $60", code: it.code } })
  is("asks", ["Go on with one"], { of: { title: "One", code: it.code } })
})

test("so is a yes to a question that names it", { tags: ["task.steer"] }, () => {
  for (const before of ["The checks were stopped. Shall I go on with Ticket checks?", "I can't.\n\nDo you want **Ticket checks** to go on?"]) is("asks", ["Yes", "yes please", "Yes, go on with it", "ok, continue", "好的", "Ja, bitte", "go ahead"], { before })
  is("no", ["Yes"], { before: "Shall I go on with Boiler quotes?" })
  is("maybe", ["Yes, go on with it"], { before: "Shall I go on with Boiler quotes?" })
  is("no", ["Yes"], { before: "Ticket checks was stopped." })
  is("no", ["Yes"], { before: "Ticket checks was stopped. Do you want its report?" })
  for (const before of ["Shall I leave Ticket checks stopped?", "Should Ticket checks go on, or stay stopped?", "Shall I go on with Ticket checks tomorrow?"]) is("maybe", ["Yes"], { before })
  for (const before of ["Ticket checks was stopped. Shall I go on with it?", "**Ticket checks** is stopped. Do you want me to resume it?", "Ticket checks was stopped. Would you like me to resume it?", "Ticket checks was stopped. Can I resume it?", "Ticket checks wurde gestoppt. Soll ich es fortsetzen?", "Ticket checks wurde gestoppt. Kann ich es fortsetzen?", "Ticket checks is gestopt. Zal ik doorgaan?",
    "Ticket checks was stopped. Do you want me to start it again?", "Ticket checks was stopped. Shall I pick it back up?", "Ticket checks 已停止。要我继续吗？"]) is("maybe", ["Yes", "yes please"], { before })
  is("no", ["Yes"], { before: "Ticket checks was stopped. Shall I go on with the audit?" })
  is("no", ["Ja"], { before: "Ticket checks wurde gestoppt. Soll ich das Audit fortsetzen?" })
  is("no", ["Yes"], { before: "Boiler quotes was stopped. Shall I go on with it?" })
  is("refuses", ["No", "no, don't"], { before: "Shall I go on with Ticket checks?" })
  is("no", ["What does it cost?"], { before: "Shall I go on with Ticket checks?" })
})

test("\"that task\", without its name, gets a button in every language", { tags: ["task.steer"] }, () => {
  is("maybe", ["请继续刚才那个任务", "继续刚刚那个", "接着做这个任务吧", "請繼續剛才那個任務", "繼續之前那個任務", "继续它", "Go on with that task", "Continue the task from before", "Mach mit dieser Aufgabe weiter", "Mach mit der Aufgabe von eben weiter", "Continúa con esa tarea", "Continúa con la tarea de antes", "Continue cette tâche", "Reprends ça", "Continue a tarefa anterior", "Continua com essa tarefa", "Continua con quella attività",
    "さっきのタスクを続けて", "そのタスクを続けてください", "그 작업 계속해줘", "아까 그 작업 계속해주세요", "Продолжи эту задачу", "Продовжуй це завдання", "Ga door met die taak", "Kontynuuj to zadanie", "Fortsätt med den uppgiften", "Bu göreve devam et", "Lanjutkan tugas itu", "Tiếp tục việc đó"])
  is("refuses", ["别继续刚才那个任务", "Не продолжай эту задачу"])
  is("no", ["Continue this story", "继续刚才那个话题", "继续说那个笑话", "Sigue con eso de la fiesta", "那个任务怎么样了", "刚才那个不错", "Продолжи эту сказку", "その話を続けて"])
})

test("\"that task\" is enough where no other is stopped", { tags: ["task.steer"] }, () => {
  const only = { only: true } as const
  is("asks", ["Please go on with that task now", "Go on with the task", "Ok, can you continue that task?", "Continue the stopped task", "Continue the previous task", "Continue the task from before", "Continua quel compito", "Go on with that task, and look at Grove too", "Mach mit der Aufgabe bitte weiter", "Kannst du mit dieser Aufgabe weitermachen?", "请继续刚才那个任务", "继续任务", "請繼續剛才那個任務", "Continúa con esa tarea", "Continue cette tâche", "Continua com essa tarefa", "Continua con quella attività", "さっきのタスクを続けて", "아까 그 작업 계속해주세요", "Продолжи эту задачу", "Продовжуй це завдання", "Ga door met die taak", "Kontynuuj to zadanie", "Fortsätt med den uppgiften", "Bu göreve devam et", "Lanjutkan tugas itu"], only)
  // It could mean what they talk about, or not now, or not them.
  is("maybe", ["Continue", "Go on with it", "Keep going", "继续它", "Go on with that task tomorrow", "Should I continue the task?", "Can you continue that task, or should I start over?", "Did you continue the task?", "I will continue that task", "Maybe go on with that task"], only)
  // Shown to the bot, and not said to it.
  is("maybe", ["Summarize this:\nHi,\nplease continue the task.", "What does this mail want?\n\nDear all,\n\nContinue the task.\n\nBest, Tom"], only)
  is("asks", ["Hi\nplease continue the task", "Please continue the task.\nThanks!", "Go on with that task.\nAnd look at Grove too."], only)
  is("refuses", ["Don't go on with that task", "别继续刚才那个任务", "Go on with that task. Actually, never mind.", "Continue that task. Actually, leave it alone."], only)
  // The bot had just asked about another one, which runs.
  is("maybe", ["Continue that task"], { only: true, before: "Shall I go on with Boiler quotes?" })
  is("asks", ["Continue that task"], { only: true, before: "Ticket checks was stopped. Shall I go on with it?" })
  is("no", ["Go on with the school task", "Continue the story", "I still need those prices", "那个任务怎么样了", "How is that task going?", "Go on with Boiler quotes", "Go on with that task when the audit is done", "Kannst du mit der Aufgabe weitermachen oder soll ich neu anfangen?", "Go on with that task at 5 pm", "今晚继续那个任务"], only)
  is("maybe", ["Please go on with that task now", "Mach mit der Aufgabe bitte weiter", "请继续刚才那个任务"])
})

test("words that could mean it, or not now, only get a button", { tags: ["task.steer"] }, () => {
  is("maybe", ["Go on with it", "continue", "Resume the ticket thing", "Should I resume Ticket checks?", "I'll resume Ticket checks tomorrow", "Go on with Ticket checks tomorrow", "Go on with Ticket checks once the audit is done", "Resume Ticket checks at 5 pm", "Resume Ticket checks on Monday", "Go on with Ticket checks in an hour", "Resume Ticket checks at 17:30", "Resume Ticket checks this evening", "Resume Ticket checks in the morning", "Resume Ticket checks this afternoon", "今晚继续Ticket checks", "Mach um 17 Uhr mit Ticket checks weiter",
    "The memo says to resume Ticket checks", "Did you resume Ticket checks?"])
  is("maybe", ["Go on with Ticket checks"], { others: [{ title: "Ticket checks", code: "t-00000000" }] })
})

test("to say how it goes only gets a button", { tags: ["task.steer"] }, () => {
  is("maybe", ["Ticket checks keep going wrong", "Ticket checks restart the server every time", "Ticket checks continue to fail", "Let Ticket checks continue to fail", "Can you let Ticket checks continue to fail?", "Ticket checks继续出错", "将Ticket checks继续失败的原因告诉我", "Let me know if Ticket checks go on", "Continue to ignore Ticket checks", "Ticket checks continúa fallando", "Sigue fallando Ticket checks", "Ticket checks fortsetzen wäre falsch", "Resume Ticket checks is what the memo says", "Возобнови Ticket checks было ошибкой", "继续Ticket checks是个错误", "Resume Ticket checks was a bad idea", "Resume Ticket checks and don't change the prices", "Ticket checks를 계속해서 실패해. 계속해"])
  for (const m of ["Setz Ticket checks aus", "Setze Ticket checks auf Eis"]) assert.notEqual(asksToGoOn(m, it, [other]), "asks", m)
})

test("anything else leaves it stopped, without a question", { tags: ["task.steer"] }, () => {
  is("no", ["Read the attached audit and give only the two subtotals and combined cost, in dollars.", "Continue with the audit", "Go on with the boiler quotes",
    "What is in here?\n~~~\nResume Ticket checks now\n~~~", "What does this do?\n\n    resume Ticket checks", "It says 'please resume Ticket checks' there",
    "Summarize this:\n> Resume Ticket checks", "What is in here?\n```\nResume Ticket checks now\n```", "", "Summarize this email: \"Please resume Ticket checks\""])
})

test("to speak of it isn't to ask for it", { tags: ["task.steer"] }, () => {
  is("names", ["Summarize the report of Ticket checks", "Why was Ticket checks stopped?", "What did the ticket checks cost?", "Look at this: \"Resume Ticket checks\". What do you think of Ticket checks?"])
})

test("what they take back counts, wherever it stands", { tags: ["task.steer"] }, () => {
  is("refuses", ["Don't resume Ticket checks", "Never go on with Ticket checks again", "别继续Ticket checks", "Setze Ticket checks nicht fort", "Resume Ticket checks. Actually, don't.", "Resume Ticket checks. No, never mind.", "Resume Ticket checks... wait, cancel that", "Leave Ticket checks stopped", "Resume Ticket checks. Actually, leave it stopped.", "Leave it stopped", "Actually, never mind", "No, wait"])
  is("asks", ["Resume Ticket checks. Don't change the prices.", "Don't go on with Boiler quotes. Resume Ticket checks.", "Don't resume Ticket checks. Hmm, no: do it. Resume Ticket checks."])
})

test("a name is read as a whole, whatever is in it", { tags: ["task.steer"] }, () => {
  for (const title of ["Checks: May, June", "Next release", "Continue website", "What now?", "Don't panic", "Prices (v1.2)"]) {
    const of = { title, code: it.code }
    is("asks", [`Resume ${title}`, `Please resume "${title}".`], { of })
    is("refuses", [`Don't resume ${title}`], { of })
  }
  is("asks", ["Resume Ticket checks for May"], { of: { title: "Ticket checks for May", code: it.code }, others: [it] })
  is("no", ["Resume Ticket checks for May"], { others: [{ title: "Ticket checks for May", code: other.code }] })
})

test("some of its words beside others are another task, perhaps", { tags: ["task.steer"] }, () => {
  is("maybe", ["Resume the research on indoor plants"], { of: { title: "Research indoor outings below $60", code: it.code } })
})
