// One command on another machine. There it goes on by itself, in a small folder of its
// own (~/.fenir/commands/<its ID>), so a lost connection loses nothing: whoever connects next finds
// the folder, waits for the end and takes the result. What makes it start only once is
// the folder "run" in there, which can be made only once. All connections start it, and
// only the first one's start counts.
//
// Kept beside the command here: sent.json, from just before anything of it goes there,
// and there.json, once it was seen there.
import { randomBytes } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import type { Command, MachineAt, Outcome } from "@fenir/protocol"
import { keptOfBeginning, keptOfEnd } from "./output.ts"
import { writeDurable } from "./records.ts"
import { noSsh, sshTo, startSsh, whyNot, writeKnown } from "./ssh.ts"

type By = "person" | "timeout" | "shutdown" | "disk"
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
const lost: Outcome = { kind: "unknown", why: "machine-lost" }
/** How long nobody can get there before a command that was never sent is given up, and one that was, after its own time is over. */
const tryMs = 20_000, dayMs = 24 * 3600_000
/** How long a stop is tried for. */
const stopMs = 60_000

/** For a text that a shell there reads as it is. No line of it can be the mark. */
const as = (file: string, text: string, mark: string) => `cat > "${file}.$$" <<'${mark}' && mv -f "${file}.$$" "${file}"\n${text}\n${mark}\n`
const folder = (id: string) => `d="$HOME/.fenir/commands/${id}"\n`
/** Which start of the machine this is, so that a process number from before means nothing. */
const boot = `boot() { cat /proc/sys/kernel/random/boot_id 2>/dev/null || sysctl -n kern.bootsessionuuid 2>/dev/null || echo unknown; }\n`
/** Whether anything of the command is left. Without a group of its own, only its first process is known. */
const alive = `alive() { [ "$(cat "$d/run/boot" 2>/dev/null)" = "$(boot)" ] && { kill -0 "-$1" 2>/dev/null || kill -0 "$1" 2>/dev/null; }; }\n`

/** First of all: how long the machine has been up, and whether the command is there. Nothing starts from this. */
const hello = (id: string, mark: string) => `${folder(id)}u=$(cut -d. -f1 /proc/uptime 2>/dev/null)
[ -n "$u" ] || { b=$(sysctl -n kern.boottime 2>/dev/null | sed -n 's/.*{ sec = \\([0-9]*\\),.*/\\1/p'); [ -n "$b" ] && u=$(($(date +%s) - b)); }
f=no; [ -d "$d" ] && f=yes
echo "${mark} here \${u:-0} $f"
`

/** First in the command, so that its output is without what the account's own profile prints. The profile is read for its PATH, which on many machines is short without it. */
const onlyItsOwn = 'exec >"${0%/*}/output" 2>&1'

/** What holds the command there from start to end. It sees to its time limit too, since nobody else may be there to. */
const go = (seconds: number) => `d=$1
mkdir "$d/run" 2>/dev/null || exit 0
${boot}boot > "$d/run/boot"
echo $$ > "$d/run/pid"
(
  trap '' TERM HUP
  sleep ${seconds} & echo $! > "$d/run/sleep"
  wait
  if [ -e "$d/run/over" ] || [ -e "$d/run/stop" ] || [ ! -d "$d" ]; then exit; fi
  : > "$d/run/late"
  kill -TERM "-$$"
  sleep 5
  kill -KILL "-$$"
) </dev/null >/dev/null 2>&1 &
cd "$HOME"
s=sh; command -v bash >/dev/null 2>&1 && s=bash
"$s" -l "$d/command" </dev/null >/dev/null 2>&1
echo $? > "$d/end.new"
: > "$d/run/over"
i=0; while [ ! -s "$d/run/sleep" ] && [ $i -lt 5 ]; do sleep 1; i=$((i+1)); done
kill -KILL "$(cat "$d/run/sleep")"
mv -f "$d/end.new" "$d/end"` // last, since whoever takes the result then removes the folder

/** Starts it unless it was started, waits for its end, and gives that with what it printed. All in one, so that half of it, cut off, does nothing. */
const follow = (c: Command, mark: string, begin: boolean) => `main() {
umask 077
${folder(c.id)}${boot}${alive}${begin ? `mkdir -p "$d"
find "$HOME/.fenir/commands" -mindepth 1 -maxdepth 1 -type d -mtime +40 -exec rm -rf {} + 2>/dev/null
if [ ! -d "$d/run" ]; then
${as("$d/command", `${onlyItsOwn}\n${c.command}`, mark)}${as("$d/go", go(Math.ceil(c.timeoutMs / 1000)), mark)}if [ ! -s "$d/go" ] || [ ! -s "$d/command" ]; then
  if mkdir "$d/run" 2>/dev/null || [ ! -d "$d" ]; then echo "${mark} full"; return; fi
fi
if command -v setsid >/dev/null 2>&1; then setsid sh "$d/go" "$d" </dev/null >/dev/null 2>&1 &
elif command -v bash >/dev/null 2>&1; then bash -c 'set -m; sh "$1/go" "$1" </dev/null >/dev/null 2>&1 &' - "$d" </dev/null >/dev/null 2>&1
else nohup sh "$d/go" "$d" </dev/null >/dev/null 2>&1 &
fi
fi
` : ""}echo "${mark} there"
i=0; how=
while [ ! -e "$d/end" ]; do
  p=$(cat "$d/run/pid" 2>/dev/null)
  if [ -e "$d/run/never" ]; then how=stopped; break
  elif [ -n "$p" ]; then alive "$p" || { [ -e "$d/end" ] || how=lost; break; }
  elif [ $i -gt 40 ]; then how=lost; mkdir "$d/run" 2>/dev/null && how=never; break
  fi
  i=$((i+1))
  if [ $i -lt 25 ]; then sleep 0.2 2>/dev/null || sleep 1; else sleep 1; fi
done
if [ "$how" = lost ]; then
  if [ -e "$d/run/late" ]; then how=late; elif [ -e "$d/run/stop" ]; then how=stopped; fi
fi
[ -z "$how" ] && [ ! -e "$d/output" ] && how=never # its profile ended it, or went on as something else
b=$(($(wc -c < "$d/output" 2>/dev/null || echo 0))); l=0; e=$(($(cat "$d/end" 2>/dev/null || echo 0)))
if [ $b -le ${keptOfBeginning + keptOfEnd} ]; then
  echo "${mark} end \${how:-ended} $e $b $b 0"
  [ $b -eq 0 ] || head -c $b "$d/output"
else
  l=$(tail -c +${keptOfBeginning + 1} "$d/output" | head -c $((b - ${keptOfBeginning + keptOfEnd})) | wc -l)
  echo "${mark} end \${how:-ended} $e $b ${keptOfBeginning + keptOfEnd} $((l))"
  head -c ${keptOfBeginning} "$d/output"
  tail -c +$((b - ${keptOfEnd - 1})) "$d/output" | head -c ${keptOfEnd}
fi
read -r taken && [ "$taken" = taken ] && rm -rf "$d"
}
main
`

/** Ends it there. If it hasn't started yet, it never will. */
const stop = (id: string, mark: string) => `main() {
umask 077
${folder(id)}${boot}${alive}mkdir -p "$d"
if mkdir "$d/run" 2>/dev/null; then : > "$d/run/never"; echo "${mark} gone"; return; fi
[ -e "$d/run/never" ] && { echo "${mark} gone"; return; }
: > "$d/run/stop"
i=0; while [ ! -s "$d/run/pid" ] && [ $i -lt 3 ]; do sleep 1; i=$((i+1)); done
p=$(cat "$d/run/pid" 2>/dev/null)
[ -n "$p" ] && [ ! -e "$d/end" ] && alive "$p" && {
  kill -TERM "-$p" 2>/dev/null || kill -TERM "$p" 2>/dev/null
  kill -KILL "$(cat "$d/run/sleep" 2>/dev/null)" 2>/dev/null # which is deaf to the first, as it has to be when the time is over
  i=0; while alive "$p" && [ $i -lt 5 ]; do sleep 1; i=$((i+1)); done
  kill -KILL "-$p" 2>/dev/null || kill -KILL "$p" 2>/dev/null
  i=0; while alive "$p" && [ $i -lt 2 ]; do sleep 1; i=$((i+1)); done
}
[ -n "$p" ] && [ ! -e "$d/end" ] && alive "$p" && { echo "${mark} left"; return; }
echo "${mark} gone"
}
main
`

/** What was printed there is in the file already. `cut`: what of it stayed there. */
type Result = { outcome: Outcome; bytes?: number }
type Far = { command: Command; recordDir: string; runner: string; asked: Promise<By>; /** Once the result is saved here for good. */ save(outcome: Outcome, bytes?: number): Promise<void> }

const has = (dir: string, name: string) => fs.existsSync(path.join(dir, name))
/** Whether something of a command was sent to its machine, so that a new holder may take it up again. */
export const mayGoOn = (c: Command) => c.machine !== undefined && !c.machine.plain

/** Until its end, however often the connection is lost. */
export async function holdFar(o: Far): Promise<void> {
  const { command: c, recordDir } = o, m = c.machine!, known = path.join(recordDir, "known")
  writeKnown(known, m.key)
  if (m.plain) return holdPlain(o, m, known)
  let by: By | undefined, stopping: Promise<"gone" | "left" | "unknown"> | undefined, end: ((r: Result) => void) | undefined
  const early = new Promise<Result>((r) => { end = r })
  void o.asked.then((x) => { if (x !== "shutdown") { by = x; stopping = stopThere(o, m, known); void stopping.then((how) => { if (how !== "gone") end!({ outcome: { kind: "unknown", why: "stop-unconfirmed" } }) }) } })
  const away = (on: boolean) => { if (on) fs.writeFileSync(path.join(recordDir, "away"), ""); else fs.rmSync(path.join(recordDir, "away"), { force: true }) }
  const begun = Date.now()
  for (let tries = 0; ; tries++) {
    const talk = once(o, m, known), r = await Promise.race([talk.over, early])
    if ("outcome" in r) { // the stop couldn't be confirmed
      talk.end()
      return o.save(r.outcome)
    }
    if (r.done) return away(false)
    const sent = has(recordDir, "sent.json"), no = whyNot(r.said, m.name)
    if (r.missing) return o.save({ kind: "refused", why: `${noSsh}.` })
    if (!sent) {
      if (by) return o.save({ kind: "stopped", by: "person" })
      if (no.other || no.denied || Date.now() - begun > tryMs) return o.save({ kind: "refused", why: no.why })
    } else {
      // Another identity: whatever answers there now can't say what became of it.
      if (no.other || Date.now() > sentAt(recordDir) + c.timeoutMs + dayMs) return o.save(lost)
      if (!r.met) away(true)
    }
    if (r.met) tries = 0
    await Promise.race([wait(Math.min(1000 * 2 ** tries, sent ? 30_000 : 4000)), o.asked])
    if (by) await wait(1000)
  }
}
const sentAt = (dir: string) => (JSON.parse(fs.readFileSync(path.join(dir, "sent.json"), "utf8")) as { at: number }).at

type Over = { done?: true; met: boolean; said: string; missing?: true }
/** One connection. `done`: the result is saved. `met`: the machine answered. */
function once(o: Far, m: MachineAt, known: string): { over: Promise<Over>; end(): void } {
  const { command: c, recordDir } = o, mark = `fenir-${randomBytes(12).toString("hex")}`
  const child = startSsh([...sshTo(m, { runner: o.runner, known }), "sh -s"]), over = Promise.withResolvers<Over>()
  let said = "", met = false, missing = false, rest: Buffer = Buffer.alloc(0), take: { outcome: Outcome; bytes: number; left: number; lines: number; kept: number; fd: number } | undefined, chain = Promise.resolve(), done = false
  const outputFile = path.join(recordDir, "output.log")
  child.stdin!.on("error", () => {})
  child.stderr!.on("data", (d) => { said = (said + d).slice(-8000) })
  child.on("error", (e) => { missing = (e as NodeJS.ErrnoException).code === "ENOENT"; said ||= e.message; over.resolve({ met, said, ...(missing ? { missing: true } : {}) }) })
  child.stdin!.write(hello(c.id, mark))

  async function line(text: string): Promise<void> {
    if (!text.startsWith(`${mark} `)) return // what the machine greets everyone with
    const [, what, ...x] = text.split(" ")
    if (what === "here") {
      met = true
      fs.rmSync(path.join(recordDir, "away"), { force: true })
      const up = Number(x[0]), there = x[1] === "yes", first = !has(recordDir, "sent.json")
      // It was there and isn't now, or the machine started anew and may have lost it: nobody can say whether it ran.
      if (!there && !first && (has(recordDir, "there.json") || !(up > (Date.now() - sentAt(recordDir)) / 1000 + 5))) {
        await o.save(lost)
        done = true
        return void child.kill()
      }
      if (first) writeDurable(path.join(recordDir, "sent.json"), JSON.stringify({ at: Date.now() }), { exclusive: true })
      child.stdin!.write(follow(c, mark, !has(recordDir, "there.json")))
    } else if (what === "there") writeDurable(path.join(recordDir, "there.json"), "{}", { exclusive: true })
    else if (what === "full") { await o.save({ kind: "refused", why: `${m.name} has no room for it, or Fenir may not write in its own folder there.` }); done = true; child.kill() }
    else if (what === "end") {
      const [how, code, bytes, left, lines] = [x[0]!, ...x.slice(1).map(Number)] as [string, number, number, number, number]
      const outcome: Outcome = how === "ended" ? { kind: "ended", exitCode: code } : how === "late" ? { kind: "stopped", by: "timeout" } : how === "stopped" ? { kind: "stopped", by: "person" }
        : how === "never" ? { kind: "refused", why: `${m.name} didn't start it. The profile of the account there may keep it from that.` } : lost
      take = { outcome, bytes, left, kept: left, lines, fd: fs.openSync(outputFile, "w", 0o600) }
      await taken()
    }
  }
  /** All of it is here. Only once it is saved may the machine forget it. */
  async function taken(): Promise<void> {
    if (!take || take.left > 0) return
    const { outcome, bytes, kept, lines, fd } = take
    fs.closeSync(fd)
    take = undefined
    if (bytes > kept) writeDurable(path.join(recordDir, "cut.json"), JSON.stringify({ bytes: bytes - kept, lines }))
    await o.save(outcome, bytes)
    done = true
    child.stdin!.end("taken\n")
    setTimeout(() => child.kill(), 10_000).unref()
  }
  async function read(d: Buffer): Promise<void> {
    rest = rest.length ? Buffer.concat([rest, d]) : d
    while (rest.length && !done) {
      if (take) {
        const part = rest.subarray(0, take.left)
        for (let at = 0; at < part.length;) at += fs.writeSync(take.fd, part, at)
        take.left -= part.length
        rest = rest.subarray(part.length)
        await taken()
        continue
      }
      const i = rest.indexOf(10)
      if (i < 0) { if (rest.length > 1 << 16) rest = Buffer.alloc(0); return }
      const text = rest.subarray(0, i).toString("utf8").replace(/\r$/, "")
      rest = rest.subarray(i + 1)
      await line(text)
    }
  }
  child.stdout!.on("data", (d: Buffer) => { chain = chain.then(() => read(d)).catch((e) => { said = (e as Error).message; child.kill() }) }) // such as a full disk here: tried again
  child.on("close", () => void chain.then(() => {
    if (take) fs.closeSync(take.fd)
    over.resolve({ met, said, ...(done ? { done: true } : {}) })
  }))
  return { over: over.promise, end: () => { child.kill() } }
}

/** Tells the machine to end it, for as long as that makes sense. */
async function stopThere(o: Far, m: MachineAt, known: string): Promise<"gone" | "left" | "unknown"> {
  for (const end = Date.now() + stopMs; Date.now() < end && !has(o.recordDir, "end.json"); await wait(2000)) {
    if (!has(o.recordDir, "sent.json")) continue // then `holdFar` settles it, or it is just being sent
    const mark = `fenir-${randomBytes(12).toString("hex")}`, child = startSsh([...sshTo(m, { runner: o.runner, known }), "sh -s"])
    let out = ""
    child.stdin!.on("error", () => {})
    child.stdin!.end(stop(o.command.id, mark))
    child.stdout!.on("data", (d) => { out = (out + d).slice(-8000) })
    const late = setTimeout(() => child.kill(), 40_000)
    await new Promise((r) => { child.on("close", r); child.on("error", r) })
    clearTimeout(late)
    const how = new RegExp(`${mark} (gone|left)`).exec(out)?.[1]
    if (how) return how as "gone" | "left"
  }
  return has(o.recordDir, "end.json") ? "gone" : "unknown"
}

/** A machine without an ordinary shell. There the command lives as long as the connection, and with that lost nobody knows how it ended. */
async function holdPlain(o: Far, m: MachineAt, known: string): Promise<void> {
  const log = path.join(o.recordDir, "ssh.log"), output = fs.openSync(path.join(o.recordDir, "output.log"), "a", 0o600)
  const child = startSsh([...sshTo(m, { runner: o.runner, known, set: ["LogLevel=DEBUG1"] }).toSpliced(0, 0, "-E", log), o.command.command])
  let by: By | undefined, missing = false
  child.stdin!.on("error", () => {})
  child.stdin!.end()
  for (const s of [child.stdout!, child.stderr!]) s.on("data", (d: Buffer) => { try { fs.writeSync(output, d) } catch { /* no room for it, but how it ended still counts */ } })
  const stopping = (x: By) => { if (x !== "shutdown") { by ??= x; child.kill() } }, limit = setTimeout(() => stopping("timeout"), o.command.timeoutMs)
  void o.asked.then(stopping)
  const code = await new Promise<number | null>((r) => { child.on("close", r); child.on("error", (e) => { missing = (e as NodeJS.ErrnoException).code === "ENOENT"; r(null) }) })
  clearTimeout(limit)
  fs.closeSync(output)
  const said = missing ? "" : fs.readFileSync(log, "utf8"), sent = /^debug1: Sending command/m.test(said)
  fs.rmSync(log, { force: true })
  if (missing) return o.save({ kind: "refused", why: `${noSsh}.` })
  if (!sent) return o.save(by ? { kind: "stopped", by: by === "timeout" ? by : "person" } : { kind: "refused", why: whyNot(said.split("\n").filter((l) => !l.startsWith("debug")).join("\n"), m.name).why })
  if (by) return o.save({ kind: "unknown", why: "stop-unconfirmed" })
  // 255 is what SSH itself ends with. A machine that said so itself also said that the command ended.
  return o.save(code === null || (code === 255 && !/^debug1: client_input_channel_req: .*rtype exit-status/m.test(said)) ? lost : { kind: "ended", exitCode: code })
}
