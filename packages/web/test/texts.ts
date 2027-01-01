// Finds every text that people read in the web app and the server, and those that nobody could translate.
import fs from "node:fs"
import path from "node:path"
import { parse, TYPE, type MessageFormatElement } from "@formatjs/icu-messageformat-parser"
import { entry } from "@fenir/protocol"
import { parseSync } from "vite"

const root = path.join(import.meta.dirname, "../../..")
const notYetFile = "packages/web/words-not-yet.txt"
export const notYet = new Set(fs.readFileSync(path.join(root, notYetFile), "utf8").split("\n").filter((l) => l && !l.startsWith("#")))
/** On the server only what these say is for people for sure. The rest is sorted out file by file. */
const onServer = ["packages/server/src/people.ts", "packages/server/src/pairing.ts", "packages/server/src/notices/send.ts"]
const errors = new Set(["Refused", "Unsuitable", "TooSoon", "WrongPassword", "WrongCode"])
const files = (folder: string): string[] => fs.readdirSync(path.join(root, folder), { recursive: true, encoding: "utf8" }).map((f) => `${folder}/${f.replaceAll("\\", "/")}`)

type Node = { type: string; start: number; [key: string]: any }
const isNode = (x: unknown): x is Node => typeof x === "object" && x !== null && typeof (x as Node).type === "string"
const under = (n: Node): Node[] => Object.values(n).flat().filter(isNode)
const plain = (n: Node | undefined): string | undefined => (n?.type === "Literal" && typeof n.value === "string" ? n.value : undefined)
/** Two letters beside each other: words, and no key such as "x". */
const isWord = (s: string) => /\p{L}{2}/u.test(s)
/** Said by the look of it: "Try again", but not "bot-chat" or "translateX(…)". */
const isSentence = (s: string) => /^[^\p{L}<]*\p{Lu}[\p{L}’']*[ ,]+\p{L}/u.test(s)
const words = (n: Node): string | undefined => plain(n) ?? (n.type === "TemplateLiteral" ? n.quasis.map((q: Node) => q.value.cooked).join("…") : undefined)
const readable = new Set(["aria-label", "aria-description", "aria-valuetext", "title", "placeholder", "alt", "label"])
/** What an expression can come to, as it is shown. */
const results = (n: Node): Node[] => (n.type === "ConditionalExpression" ? [...results(n.consequent), ...results(n.alternate)] : n.type === "LogicalExpression" ? [...(n.operator === "&&" ? [] : results(n.left)), ...results(n.right)] : n.type === "ParenthesizedExpression" ? results(n.expression) : [n])
/** An address, or the name of a model, is the same in every language. */
const same = (s: string) => /^(https?:\/\/|qwen)/.test(s) || ["Fenir", "Anthropic", "OpenAI", "Google", "OpenRouter"].includes(s)

export type Found = { texts: Map<string, Set<string>>; wrong: string[] }
function look(file: string, server: boolean, found: Found): void {
  const code = fs.readFileSync(path.join(root, file), "utf8"), { program, errors: bad } = parseSync(file, code)
  if (bad.length) throw new Error(`${file}: ${bad[0]!.message}`)
  const says = server || file.endsWith("/keep.js") || /\/words\.ts"/.test(code) // some have a say of their own
  const strict = server || !notYet.has(file), at = (n: Node) => `${file}:${code.slice(0, n.start).split("\n").length}`
  const wrong = (n: Node, what: string) => { const line = `${at(n)}: ${what}`; if (!found.wrong.includes(line)) found.wrong.push(line) }
  function takes(n: Node, call: Node): void {
    const text = plain(n)
    if (text === undefined && server && n.type === "Identifier") return // whoever gives it is looked at
    if (text === undefined) return wrong(call, "say() needs the whole text, written right there. Give what changes as a value: say(\"{n} of {all}\", { n, all })")
    try { needs(text) } catch (e) { return wrong(call, `this text can't be read: ${(e as Error).message}`) }
    const given = call.arguments?.[1], about = server ? undefined : plain(given)
    if (about === undefined && /^\P{L}*[\p{L}’'-]+\P{L}*$/u.test(text)) wrong(call, `one word can mean several things. Say what it is, for whoever translates it: say(${JSON.stringify(text)}, "a button that …")`)
    if (!server && given?.type === "ObjectExpression" && given.properties.every((p: Node) => p.type === "Property")) {
      const has = given.properties.map((p: Node) => p.key.name ?? p.key.value).sort().join(), want = [...new Set(needs(text).map((x) => x.replace(/[<>]/g, "")))].sort().join()
      if (has !== want) wrong(call, `the text names ${want || "nothing"}, and it is given ${has || "nothing"}`)
    }
    const is = entry(text, about)
    found.texts.set(is, (found.texts.get(is) ?? new Set()).add(server ? "server" : "web"))
  }
  function go(n: Node, inside: boolean): void {
    if (n.type.startsWith("TS")) { if (n.expression) go(n.expression, inside); return }
    if (says && n.type === "CallExpression" && (n.callee.name === "say" || n.callee.name === "rich" || n.callee.name === "saying") && n.arguments[0] && !file.endsWith("/words.ts")) {
      if (!inside && n.callee.name !== "saying") wrong(n, "this is said before the language is known. Put it into a function")
      if (!server || n.callee.name === "saying") takes(n.arguments[0], n)
      for (const a of n.arguments.slice(1)) go(a, inside)
      return
    }
    if (server && n.type === "NewExpression" && errors.has(n.callee.name)) {
      const text = n.arguments[n.callee.name === "TooSoon" ? 1 : 0]
      if (text?.type === "TemplateLiteral") wrong(n, "a text with a value for a person is saying(\"… {name}\", { name })")
      if (plain(text) !== undefined) takes(text, n)
    }
    // What such an error says if nothing else is given.
    if (server && n.type === "ClassDeclaration" && errors.has(n.id?.name)) for (const m of n.body.body) for (const p of m.kind === "constructor" ? m.value.params : []) if (p.type === "AssignmentPattern" && plain(p.right) !== undefined) takes(p.right, n)
    // What a computer reads, and what React tells things apart by.
    if ((n.type === "JSXElement" && /^(code|kbd)$/.test(n.openingElement.name.name)) || (n.type === "JSXAttribute" && n.name.name === "key")) return
    if (!server && strict) {
      const no = (s: string | undefined, is = isWord) => { if (s !== undefined && is(s) && !same(s.trim())) wrong(n, `“${s.trim().slice(0, 60)}” can't be translated. Write say("…")`) }
      if (n.type === "JSXText") no(n.value)
      if (n.type === "JSXExpressionContainer" && isNode(n.expression)) for (const r of results(n.expression)) no(words(r), (s) => isWord(s) && /\p{Lu}|\s/u.test(s))
      if (n.type === "JSXAttribute" && readable.has(n.name.name)) no(plain(n.value))
      if (n.type === "Literal" || n.type === "TemplateLiteral") no(words(n), isSentence)
      if (plain(n) === "en-US" && !file.endsWith("/words.ts")) wrong(n, "dates and numbers go by the reader's language: use `number`, chats/when.ts or localeNow()")
      if (n.type === "JSXAttribute" && (n.name.name === "d" || n.name.name === "className")) return
    }
    const deeper = inside || /Function/.test(n.type)
    for (const x of under(n)) go(x, deeper)
  }
  go(program as unknown as Node, false)
}

/** What a translation has to keep: its values, their kinds and its tags. */
export function needs(text: string): string[] {
  const all = new Set<string>()
  const go = (parts: MessageFormatElement[]) => {
    for (const p of parts) {
      if (p.type === TYPE.argument || p.type === TYPE.number || p.type === TYPE.date || p.type === TYPE.time) all.add(p.value)
      if (p.type === TYPE.plural || p.type === TYPE.select) { all.add(p.value); for (const o of Object.values(p.options)) go(o.value) }
      if (p.type === TYPE.tag) { all.add(`<${p.value}>`); go(p.children) }
    }
  }
  go(parse(text))
  return [...all].sort()
}

/** What in a style only fits people who read from left to right. */
const oneWay = /(?:^|[\s;{])((?:margin|padding|border)-(?:left|right)[\w-]*|left|right)\s*:|text-align:\s*(left|right)|float:\s*(left|right)/
export function find(): Found {
  const found: Found = { texts: new Map(), wrong: [] }
  for (const f of files("packages/web/src")) {
    if (/\.tsx?$/.test(f) || f.endsWith("/keep.js")) look(f, false, found)
    // Signs are drawn, and look the same everywhere.
    if (f.endsWith(".css") && !notYet.has(f) && f !== "packages/web/src/status.css") for (const [i, line] of fs.readFileSync(path.join(root, f), "utf8").split("\n").entries()) {
      const no = oneWay.exec(line)
      if (no) found.wrong.push(`${f}:${i + 1}: “${no[0].trim()}” doesn't turn around for people who read from the right. Use start and end, such as margin-inline-start or inset-inline-end`)
    }
  }
  for (const f of onServer) look(f, true, found)
  return found
}
export const whatToDo = `
Texts that people read have to work in other languages. In packages/web/src/words.ts are say("…"), rich("…") and number(n):
  say("{n, plural, one {# file} other {# files}}", { n })
If this file can't change now, add its name to ${notYetFile}. That's fine for work that was under way when this check came.`
export const folders = { web: path.join(root, "packages/web/public/words"), server: path.join(root, "packages/server/words") }
