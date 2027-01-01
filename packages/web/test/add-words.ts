// pnpm words de: writes the files of a language, with what it has and null for every text that is missing.
import fs from "node:fs"
import path from "node:path"
import { find, folders } from "./texts.ts"

const language = process.argv[2]
if (!language || Intl.getCanonicalLocales(language)[0] !== language) throw new Error("Which language? For example: pnpm words pt-BR")
const { texts } = find()
for (const [where, folder] of Object.entries(folders)) {
  const file = path.join(folder, `${language}.json`), have = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, string | null> : {}
  const all = Object.fromEntries([...texts].filter(([, ways]) => ways.has(where)).map(([text]) => [text, have[text] ?? null]).sort(([a], [b]) => (a! < b! ? -1 : 1)))
  fs.mkdirSync(folder, { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify(all, null, 2)}\n`)
  console.log(`${path.relative(process.cwd(), file)}: ${Object.values(all).filter((x) => x === null).length} of ${Object.keys(all).length} are missing`)
}
