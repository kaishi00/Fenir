// The server's own texts in the language of the app that asks. It has only those that a person reads: a model gets
// the English ones, so what anyone speaks changes nothing in a request.
import fs from "node:fs"
import path from "node:path"
import { bestOf, type Saying, writer, type Words } from "@fenir/protocol"

/** `folder`: de.json has the German texts, by the English ones. */
export function openWords(folder = path.join(import.meta.dirname, "..", "words")) {
  const all = new Map((fs.existsSync(folder) ? fs.readdirSync(folder) : []).filter((f) => f.endsWith(".json")).map((f) => {
    const language = f.slice(0, -5)
    return [language, writer(language, JSON.parse(fs.readFileSync(path.join(folder, f), "utf8")) as Words)]
  }))
  const there = ["en", ...all.keys()]
  return {
    /** `asked`: the app's language, or what a browser would like to read. */
    inTheirs(asked: string | undefined, said: string | Saying): string {
      const wanted = (asked ?? "").slice(0, 200).split(",").map((l) => l.split(";")[0]!.trim()), own = all.get(bestOf(wanted, there) ?? "")
      if (!own) return String(said)
      return typeof said === "string" ? own.say(said) : own.say(said.text, said.values)
    },
  }
}
