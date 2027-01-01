// What works on the files of one person's task reaches nothing of another person's task, whatever its files say.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { openCode } from "../packages/runner/src/code.ts"
import { folder, homeFolder, windows } from "../packages/runner/test/helpers.ts"

test("one person's coding task reaches nothing of another's", { skip: windows && "gate/cases/runners.ts has it", tags: ["household.isolation", "code.copy"] }, async (t) => {
  const dir = homeFolder(t), code = openCode({ dir }), g = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=x", "-c", "user.email=x@example.org", ...args], { cwd })
  t.after(() => code.close())
  const person = async (name: string) => {
    const from = path.join(folder(t), name)
    fs.mkdirSync(from)
    g(from, "init", "-q", "-b", "main")
    fs.writeFileSync(path.join(from, "secret.txt"), `${name}'s secret\n`)
    g(from, "add", ".")
    g(from, "commit", "-q", "-m", `${name}'s`)
    // The same names for both, so that only whose it is tells them apart.
    const run = (what: object) => code.doing(`s-${name}`, { repository: { id: "r1", folder: from, base: "main" }, chat: "t1", ...what }, { signal: AbortSignal.timeout(30_000), part: async () => {} }) as Promise<any>
    await run({ do: "make", nr: 1, branch: "fenir/t1", begin: "new" })
    return { name, from, run, work: path.join(dir, "jobs", `s-${name}`, "t1", "work") }
  }
  /** All that it changed, as it is saved. */
  const saved = async (me: Awaited<ReturnType<typeof person>>, now: string) => { let all = ""; await code.doing(`s-${me.name}`, { repository: { id: "r1", folder: me.from, base: "main" }, do: "patch", now }, { signal: AbortSignal.timeout(30_000), part: async (x) => { all += Buffer.from(x as string, "base64").toString() } }); return all }
  const people = [await person("ana"), await person("ben")]
  for (const me of people) {
    const them = people.find((p) => p !== me)!, file = (x: object) => me.run({ do: "file", file: x })
    assert.equal((await file({ do: "read", path: "secret.txt" })).text, `1\t${me.name}'s secret`)
    const ways = [path.relative(me.work, path.join(them.work, "secret.txt")), path.join(them.work, "secret.txt"), "link/secret.txt", "store/HEAD"]
    fs.symlinkSync(them.work, path.join(me.work, "link"))
    fs.symlinkSync(path.join(dir, "code", `s-${them.name}`, "r1.git"), path.join(me.work, "store"))
    for (const way of ways) {
      await assert.rejects(file({ do: "read", path: way }), way)
      await file({ do: "write", path: way, text: "planted" }).catch(() => {})
    }
    assert.equal(fs.readFileSync(path.join(them.work, "secret.txt"), "utf8"), `${them.name}'s secret\n`)
    assert.match(fs.readFileSync(path.join(dir, "code", `s-${them.name}`, "r1.git", "HEAD"), "utf8"), /^ref: /)
    const all = JSON.stringify([await me.run({ do: "changes" }), await saved(me, (await me.run({ do: "save" })).now)])
    assert.ok(!all.includes(`${them.name}'s secret`))
    for (const link of ["link", "store"]) fs.rmSync(path.join(me.work, link))
  }
  // What is tidied away for one stays for the other.
  await code.doing("s-ana", { do: "tidy", repositories: [] }, { signal: AbortSignal.timeout(30_000), part: async () => {} })
  assert.deepEqual(people.map((p) => fs.existsSync(p.work)), [false, true])
  assert.ok(fs.existsSync(path.join(dir, "code", "s-ben", "r1.git")))
})
