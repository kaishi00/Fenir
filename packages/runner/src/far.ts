// One command on another machine. There it goes on by itself, in a small folder of its
// own (~/.fenir/commands/<its ID>), so a lost connection loses nothing: whoever connects next finds
// the folder, waits for the end and takes the result. What makes it start only once is
// the folder "run" in there, which can be made only once. All connections start it, and
// only the first one's start counts.
//
// Kept beside the command here: sent.json, from just before anything of it goes there,
// and there.json, once it was seen there.
import { randomBytes, randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { isId, type Away, type Command, type MachineAt, type Outcome } from "@fenir/protocol"
import { CantDo } from "./asks.ts"
import { between, settingsOf } from "./between.ts"
import { keptOfBeginning, keptOfEnd } from "./output.ts"
import { writeDurable } from "./records.ts"
import { noSsh, settingsFor, sshTo, startSsh, whyNot, writeKnown } from "./ssh.ts"

type By = "person" | "timeout" | "shutdown" | "disk"
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
const lost: Outcome = { kind: "unknown", why: "machine-lost" }
/** After this long without a word, a connection is given up and made anew. */
const answerMs = 60_000
/** Until the next try: 1, 2, 4 seconds and so on. It never ends by itself. */
const pause = (tries: number) => Math.min(1000 * 2 ** tries, 60_000)

/** For a text that a shell there reads as it is. No line of it can be the mark. */
const as = (file: string, text: string, mark: string) => `cat > "${file}.$$" <<'${mark}' && mv -f "${file}.$$" "${file}"\n${text}\n${mark}\n`
const folder = (id: string) => `d="$HOME/.fenir/commands/${id}"\n`
/** Which start of the machine this is, so that a process number from before means nothing. */
const boot = `boot() { cat /proc/sys/kernel/random/boot_id 2>/dev/null || sysctl -n kern.bootsessionuuid 2>/dev/null || sysctl -n kern.boot_id 2>/dev/null || echo unknown; }\n`
/** Whether anything of the command is left. Without a group of its own, only its first process is known. */
const alive = `alive() { [ "$(cat "$d/run/boot" 2>/dev/null)" = "$(boot)" ] && { kill -0 "-$1" 2>/dev/null || kill -0 "$1" 2>/dev/null; }; }\n`

/** Ends $1 with all that it started, but not $2, which asks. Without a group of its own that is who it started by the list of processes. It is
    halted first, so that it doesn't tell of an end, and still counts as alive until the others are gone. */
const finish = `procs() { if [ -r /proc/self/stat ]; then cat /proc/[0-9]*/stat 2>/dev/null | sed 's/(.*)/x/' | awk '{ print $1, $4 }'; else ps -A -o pid= -o ppid= 2>/dev/null || ps -ax -o pid,ppid; fi; }
below() { procs | awk -v p="$1" -v me="$2" '{ of[$2] = of[$2] " " $1 } function all(x,  a, n, i) { n = split(of[x], a, " "); for (i = 1; i <= n; i++) if (a[i] != me) { print a[i]; all(a[i]) } } END { all(p) }'; }
some() { for x in $t; do kill -0 "$x" 2>/dev/null && return 0; done; return 1; }
finish() {
  i=0
  if kill -TERM "-$1" 2>/dev/null; then
    while kill -0 "-$1" 2>/dev/null && [ $i -lt 5 ]; do sleep 1; i=$((i+1)); done
    kill -KILL "-$1" 2>/dev/null
  else
    kill -STOP "$1" 2>/dev/null || return
    t=$(below "$1" "$2"); for x in $t; do kill -TERM "$x"; done
    while some && [ $i -lt 5 ]; do sleep 1; i=$((i+1)); done
    for x in $t $(for x in "$1" $t; do below "$x" "$2"; done) "$1"; do kill -KILL "$x"; done
  fi
} 2>/dev/null
`

/** First of all: which start of the machine this is, and whether the command was started. Nothing starts from this. */
const hello = (id: string, mark: string) => `${folder(id)}${boot}f=no; [ -d "$d/run" ] && f=yes
echo "${mark} here $(boot) $f"
`

/** First in the command, so that its output is without what the account's own profile prints. The profile is read for its PATH, which on many machines is short without it. */
const onlyItsOwn = 'exec >"${0%/*}/output" 2>&1'

/** What holds the command there from start to end. It sees to its time limit too, since nobody else may be there to. */
const go = (seconds: number | undefined) => `d=$1
mkdir "$d/run" 2>/dev/null || exit 0
${boot}${finish}boot > "$d/run/boot"
echo $$ > "$d/run/pid"
${seconds === undefined ? "" : `(
  trap '' TERM HUP
  sleep ${seconds} & echo $! > "$d/run/sleep"
  wait
  if [ -e "$d/run/over" ] || [ -e "$d/run/stop" ] || [ ! -d "$d" ]; then exit; fi
  : > "$d/run/late"
  finish $$ "$(exec sh -c 'echo $PPID')"
) </dev/null >/dev/null 2>&1 &
`}keep() { sync "$@" || sync; }
keep "$d/run/boot" "$d/run/pid" "$d/run" "$d" # so that it doesn't start again if the machine loses its power
cd "$HOME"
s=sh; command -v bash >/dev/null 2>&1 && s=bash
"$s" -l "$d/command" </dev/null >/dev/null 2>&1
echo $? > "$d/end.new"
keep "$d/output" "$d/end.new"
: > "$d/run/over"
${seconds === undefined ? "" : `i=0; while [ ! -s "$d/run/sleep" ] && [ $i -lt 5 ]; do sleep 1; i=$((i+1)); done
kill -KILL "$(cat "$d/run/sleep")"
`}mv -f "$d/end.new" "$d/end"` // last, since whoever takes the result then removes the folder

/** Starts it unless it was started, waits for its end, and gives that with what it printed. All in one, so that half of it, cut off, does nothing. */
const follow = (c: Command, mark: string, begin: boolean, left: string[]) => `main() {
umask 077
${folder(c.id)}${boot}${alive}${begin ? `mkdir -p "$d"
${left.map((id) => `rm -rf "$HOME/.fenir/commands/${id}"\n`).join("")}if [ ! -d "$d/run" ]; then
${as("$d/command", `${onlyItsOwn}\n${c.command}`, mark)}${as("$d/go", go(c.timeoutMs === undefined ? undefined : Math.ceil(c.timeoutMs / 1000)), mark)}if [ ! -s "$d/go" ] || [ ! -s "$d/command" ]; then
  if mkdir "$d/run" 2>/dev/null || [ ! -d "$d" ]; then echo "${mark} full"; return; fi
fi
if command -v setsid >/dev/null 2>&1; then setsid sh "$d/go" "$d" </dev/null >/dev/null 2>&1 &
elif command -v bash >/dev/null 2>&1; then bash -c 'set -m; sh "$1/go" "$1" </dev/null >/dev/null 2>&1 &' - "$d" </dev/null >/dev/null 2>&1
else nohup sh "$d/go" "$d" </dev/null >/dev/null 2>&1 &
fi
i=0; while [ ! -d "$d/run" ] && [ $i -lt 10 ]; do sleep 1; i=$((i+1)); done
fi
` : ""}[ -d "$d/run" ] && echo "${mark} there"
i=0; how=
while [ ! -e "$d/end" ]; do
  p=$(cat "$d/run/pid" 2>/dev/null)
  if [ -e "$d/run/never" ]; then how=stopped; break
  elif [ -n "$p" ]; then alive "$p" || { [ -e "$d/end" ] || how=lost; break; }
  elif [ $i -gt 40 ]; then how=lost; mkdir -p "$d"; mkdir "$d/run" 2>/dev/null && how=never; break
  fi
  i=$((i+1))
  [ $((i % 10)) -eq 0 ] && echo "${mark} on"
  if [ $i -lt 25 ]; then sleep 0.2 2>/dev/null || sleep 1; else sleep 1; fi
done
if [ "$how" = lost ]; then
  if [ -e "$d/run/late" ]; then how=late; elif [ -e "$d/run/stop" ]; then how=stopped; fi
fi
[ -z "$how" ] && [ ! -e "$d/output" ] && how=never # its profile ended it, or went on as something else
while sleep 10 >/dev/null && head -c 1 "$d/output" >/dev/null; do echo "${mark} on"; done 2>/dev/null & on=$!
b=$(($(wc -c < "$d/output" 2>/dev/null || echo 0))); l=0; e=$(($(cat "$d/end" 2>/dev/null || echo 0)))
quiet() { kill $on; wait $on; } 2>/dev/null
if [ $b -le ${keptOfBeginning + keptOfEnd} ]; then
  quiet
  echo "${mark} end \${how:-ended} $e $b $b 0"
  [ $b -eq 0 ] || head -c $b "$d/output"
else
  l=$(tail -c +${keptOfBeginning + 1} "$d/output" | head -c $((b - ${keptOfBeginning + keptOfEnd})) | wc -l)
  quiet
  echo "${mark} end \${how:-ended} $e $b ${keptOfBeginning + keptOfEnd} $((l))"
  head -c ${keptOfBeginning} "$d/output"
  tail -c +$((b - ${keptOfEnd - 1})) "$d/output" | head -c ${keptOfEnd}
fi
read -r taken && [ "$taken" = taken ] && rm -rf "$d" && echo "${mark} bye"
}
main
`

/** Ends it there. If it hasn't started yet, it never will. */
const stop = (id: string, mark: string) => `main() {
umask 077
${folder(id)}${boot}${alive}${finish}mkdir -p "$d"
if mkdir "$d/run" 2>/dev/null; then : > "$d/run/never"; echo "${mark} gone"; return; fi
[ -e "$d/run/never" ] && { echo "${mark} gone"; return; }
: > "$d/run/stop"
i=0; while [ ! -s "$d/run/pid" ] && [ $i -lt 3 ]; do sleep 1; i=$((i+1)); done
p=$(cat "$d/run/pid" 2>/dev/null)
[ -n "$p" ] && [ ! -e "$d/end" ] && alive "$p" && {
  kill -KILL "$(cat "$d/run/sleep" 2>/dev/null)" 2>/dev/null # which is deaf to a friendly end, as it has to be when the time is over
  finish "$p"
  i=0; while alive "$p" && [ $i -lt 2 ]; do sleep 1; i=$((i+1)); done
}
[ -n "$p" ] && [ ! -e "$d/end" ] && alive "$p" && { echo "${mark} left"; return; }
echo "${mark} gone"
}
main
`

/** What it has printed until now: how much, from where on this is, and that part, or its beginning and its end. `waits`: first until there is something after `after`. Each second it says that it is still there, which also ends it once nobody listens. */
export const soFarThere = (id: string, mark: string, after: number, waits: boolean, most: number) => `main() {
${folder(id)}size() { echo $(($(wc -c < "$d/output" 2>/dev/null || echo 0))); }
a=${after}; b=$(size)
${waits ? `while [ "$b" -le "$a" ] && [ -d "$d" ] && [ ! -e "$d/end" ]; do echo "${mark} on" || return; sleep 1; b=$(size); done
i=0; while [ $i -lt 3 ] && [ ! -e "$d/end" ]; do sleep 1; c=$(size); [ "$c" -eq "$b" ] && break; b=$c; i=$((i+1)); done
` : ""}[ "$a" -gt "$b" ] && a=$b
echo "${mark} at $b $a"
if [ $((b-a)) -le ${most} ]; then [ "$b" -eq "$a" ] || tail -c +$((a+1)) "$d/output" | head -c $((b-a))
else tail -c +$((a+1)) "$d/output" | head -c ${most / 2}; tail -c +$((b-${most / 2}+1)) "$d/output" | head -c ${most / 2}
fi
echo "${mark} over"
}
main
`

type Far = { command: Command; recordDir: string; runner: string; asked: Promise<By>; /** Else `answerMs`. */ silentMs?: number; /** Once the result is saved here for good. */ save(outcome: Outcome, bytes?: number): Promise<void> }

const has = (dir: string, name: string) => fs.existsSync(path.join(dir, name))
/** Whether something of a command was sent to its machine, so that a new holder may take it up again. */
export const mayGoOn = (c: Command) => c.machine !== undefined && !c.machine.plain

/** Whether its machine can't be reached for now, or can't end it. Written beside the command, for the runner (loop.ts). */
export function away(recordDir: string): Away | undefined {
  try { return fs.readFileSync(path.join(recordDir, "away"), "utf8") as Away || undefined } catch { return undefined }
}
const setAway = (recordDir: string, how?: Away) => {
  if (!how) return fs.rmSync(path.join(recordDir, "away"), { force: true })
  if (away(recordDir) === how) return
  const file = path.join(recordDir, "away")
  try { fs.writeFileSync(`${file}.new`, how); fs.renameSync(`${file}.new`, file) } catch { /* it is only for the person to read */ }
}
const textOf = (file: string): string | undefined => { try { return fs.readFileSync(file, "utf8") || undefined } catch { return undefined } }
/** The connection that asks whether it may begin now. */
export const asks = (recordDir: string) => textOf(path.join(recordDir, "asks"))
/** The server just said that this one may. */
export const letBegin = (recordDir: string, ask: string): void => { const file = path.join(recordDir, "go"); try { fs.writeFileSync(`${file}.new`, ask); fs.renameSync(`${file}.new`, file) } catch { /* the server says it again */ } }
/** Waits until the server says so, once the machine is there. What the person allowed can have changed since it had it started. */
async function untilAllowed(recordDir: string, over: () => boolean): Promise<void> {
  const ask = randomUUID(), file = path.join(recordDir, "asks") // so that a late answer to a connection before this one counts for nothing
  while (!over() && textOf(path.join(recordDir, "go")) !== ask) {
    // Again, if there was no room for it.
    if (asks(recordDir) !== ask) try { fs.writeFileSync(`${file}.new`, ask); fs.renameSync(`${file}.new`, file) } catch { /* later */ }
    if (asks(recordDir) === ask) setAway(recordDir, "ready")
    await wait(50)
  }
}
/** Whether it was seen there. Until then, one whose holder is gone goes on only if the server still wants it. */
export const seenThere = (recordDir: string) => has(recordDir, "there.json")
/** Someone wants it stopped. That stays, however long the machine is away and whoever takes the command up. */
export const askFarToStop = (recordDir: string): void => { try { writeDurable(path.join(recordDir, "stop.json"), "{}", { exclusive: true }) } catch { /* no room: the holder that is asked knows it all the same, and the server says it again */ } }
export const stopAsked = (recordDir: string): "person" | undefined => (has(recordDir, "stop.json") ? "person" : undefined)

/** Until its end, however often the connection is lost and however long the machine is away. */
export async function holdFar(o: Far): Promise<void> {
  const { command: c, recordDir } = o, m = c.machine!, known = path.join(recordDir, "known")
  writeKnown(known, m.key)
  if (m.plain) return holdPlain(o, m, known)
  setAway(recordDir)
  let by: By | undefined = stopAsked(recordDir), heard = by !== undefined
  const asked = by ? Promise.resolve(by) : o.asked.then((x) => { if (x === "shutdown") return new Promise<never>(() => {}); by = x; askFarToStop(recordDir); return x })
  void asked.then(() => stopThere(o, m, known))
  for (let tries = 0; ; tries++) {
    const r = await once(o, m, known, () => by !== undefined)
    if (r.done) return setAway(recordDir)
    const sent = has(recordDir, "sent.json"), no = whyNot(r.said, m.name)
    if (r.missing) return o.save({ kind: "refused", why: `${noSsh}.` })
    if (!sent) {
      if (by) return o.save({ kind: "stopped", by: "person" })
      if (no.other || no.denied) return o.save({ kind: "refused", why: no.why })
    } else if (no.other) return o.save(lost) // whatever answers there now can't say what became of it
    if (r.met) tries = 0
    else setAway(recordDir, sent ? "during" : "before")
    await Promise.race([wait(pause(tries)), ...(heard ? [] : [asked])])
    if (by && !heard) { heard = true; tries = -1 } // it may be over at once
  }
}

/** What was sent, and during which start of the machine. */
const sentAs = (dir: string) => (has(dir, "sent.json") ? JSON.parse(fs.readFileSync(path.join(dir, "sent.json"), "utf8")) as { boot: string } : undefined)
/** Folders there whose result is saved here, but that may not have been removed because the connection was lost just then. The next command there sees to it. */
const leftover = (o: Far) => path.join(o.runner, "left")
const placeOf = ({ host, user, port, key }: MachineAt) => JSON.stringify([host, user ?? null, port ?? null, key])
function leftAt(o: Far, m: MachineAt): string[] {
  try { return fs.readdirSync(leftover(o)).filter((id) => isId(id) && id !== o.command.id && fs.readFileSync(path.join(leftover(o), id), "utf8") === placeOf(m)) } catch { return [] }
}
const forgetLeft = (o: Far, id: string) => fs.rmSync(path.join(leftover(o), id), { force: true })

type Over = { done?: true; met: boolean; said: string; missing?: true }
/** One connection. `done`: the result is saved. `met`: the machine answered. */
async function once(o: Far, m: MachineAt, known: string, stopped: () => boolean): Promise<Over> {
  const { command: c, recordDir } = o, mark = `fenir-${randomBytes(12).toString("hex")}`
  const child = startSsh([...sshTo(m, { runner: o.runner, known }), "sh -s"]), over = Promise.withResolvers<Over>()
  let said = "", met = false, missing = false, rest: Buffer = Buffer.alloc(0), take: { outcome: Outcome; bytes: number; left: number; lines: number; kept: number; fd: number } | undefined, chain = Promise.resolve(), done = false
  const outputFile = path.join(recordDir, "output.log")
  child.stdin!.on("error", () => {})
  child.stderr!.on("data", (d) => { said = (said + d).slice(-8000) })
  child.on("error", (e) => { missing = (e as NodeJS.ErrnoException).code === "ENOENT"; said ||= e.message; over.resolve({ met, said, ...(missing ? { missing: true } : {}) }) })
  child.stdin!.write(hello(c.id, mark))
  // Also later it says something now and then, so one that hangs is noticed.
  let silent: NodeJS.Timeout | undefined
  const heard = () => { clearTimeout(silent); silent = setTimeout(() => { said ||= "It didn't answer in time"; child.kill() }, o.silentMs ?? answerMs) }
  heard()
  let removes: string[] = []

  async function line(text: string): Promise<void> {
    if (!text.startsWith(`${mark} `)) return // what the machine greets everyone with
    const [, what, ...x] = text.split(" ")
    if (what === "here") {
      met = true
      const now = x[0]!, there = x[1] === "yes", sent = sentAs(recordDir), settle = async (how: Outcome) => { await o.save(how); done = true; child.kill() }
      // It was started and that is gone, or the machine started anew and may have lost it: nobody can say whether it ran.
      if (sent && !there && (seenThere(recordDir) || now === "unknown" || now !== sent.boot)) return settle(lost)
      if (!there) {
        clearTimeout(silent)
        silent = undefined // it has nothing to say meanwhile
        await untilAllowed(recordDir, () => stopped() || child.exitCode !== null || child.signalCode !== null)
        if (child.exitCode !== null || child.signalCode !== null) return
        heard()
        if (!sent && stopped()) return settle({ kind: "stopped", by: "person" })
      }
      setAway(recordDir)
      if (!sent) writeDurable(path.join(recordDir, "sent.json"), JSON.stringify({ boot: now }), { exclusive: true })
      const begin = !there && !stopped()
      if (begin) removes = leftAt(o, m)
      child.stdin!.write(follow(c, mark, begin, removes))
    } else if (what === "there") {
      writeDurable(path.join(recordDir, "there.json"), "{}", { exclusive: true })
      for (const id of removes) forgetLeft(o, id)
    }
    else if (what === "full") { await o.save({ kind: "refused", why: `${m.name} has no room for it, or Fenir may not write in its own folder there.` }); done = true; child.kill() }
    else if (what === "end") {
      const [how, code, bytes, left, lines] = [x[0]!, ...x.slice(1).map(Number)] as [string, number, number, number, number]
      const outcome: Outcome = how === "ended" ? { kind: "ended", exitCode: code } : how === "late" ? { kind: "stopped", by: "timeout" } : how === "stopped" ? { kind: "stopped", by: "person" }
        : how === "never" && stopped() ? { kind: "stopped", by: "person" } : how === "never" ? { kind: "refused", why: `${m.name} didn't start it. The profile of the account there may keep it from that.` } : lost
      take = { outcome, bytes, left, kept: left, lines, fd: fs.openSync(outputFile, "w", 0o600) }
      await taken()
    }
  }
  /** All of it is here. Only once it is saved may the machine forget it. */
  async function taken(): Promise<void> {
    if (!take || take.left > 0) return
    const { outcome, bytes, kept, lines, fd } = take
    fs.fsyncSync(fd) // it is removed there next
    fs.closeSync(fd)
    take = undefined
    if (bytes > kept) writeDurable(path.join(recordDir, "cut.json"), JSON.stringify({ bytes: bytes - kept, lines }))
    await o.save(outcome, bytes)
    try { fs.mkdirSync(leftover(o), { recursive: true, mode: 0o700 }); writeDurable(path.join(leftover(o), c.id), placeOf(m), { exclusive: true }) } catch { /* then a folder may stay there */ }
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
  child.stdout!.on("data", (d: Buffer) => { if (silent) heard(); if (done && d.includes(`${mark} bye`)) forgetLeft(o, c.id); chain = chain.then(() => read(d)).catch((e) => { said = (e as Error).message; child.kill() }) }) // such as a full disk here: tried again
  child.on("close", () => void chain.then(() => {
    clearTimeout(silent)
    if (take) fs.closeSync(take.fd)
    over.resolve({ met, said, ...(done ? { done: true } : {}) })
  }))
  return over.promise
}

/** Tells the machine to end it, again and again until it is over there. `holdFar` gets how it ended. */
async function stopThere(o: Far, m: MachineAt, known: string): Promise<void> {
  for (let tries = 0; fs.existsSync(o.recordDir) && !has(o.recordDir, "end.json"); await wait(pause(++tries))) {
    if (!has(o.recordDir, "sent.json")) { tries = 0; continue } // then `holdFar` settles it, or it is just being sent
    const mark = `fenir-${randomBytes(12).toString("hex")}`, child = startSsh([...sshTo(m, { runner: o.runner, known }), "sh -s"])
    let out = ""
    child.stdin!.on("error", () => {})
    child.stdin!.end(stop(o.command.id, mark))
    child.stdout!.on("data", (d) => { out = (out + d).slice(-8000) })
    const late = setTimeout(() => child.kill(), answerMs)
    await new Promise((r) => { child.on("close", r); child.on("error", r) })
    clearTimeout(late)
    if (out.includes(`${mark} gone`)) return
    if (out.includes(`${mark} left`)) setAway(o.recordDir, "left")
  }
}

/** A machine without an ordinary shell. There the command lives as long as the connection, and with that lost nobody knows how it ended. */
async function holdPlain(o: Far, m: MachineAt, known: string): Promise<void> {
  let by: By | undefined, end = () => {}
  const stopping = (x: By) => { if (x !== "shutdown") { by ??= x; end() } }, asked = o.asked.then((x) => { stopping(x); return x === "shutdown" ? new Promise<never>(() => {}) : undefined })
  for (let tries = 0; ; tries++) {
    const outcome = await plainOnce(o, m, known, stopping, () => by, (kill) => { end = kill })
    if (outcome) { setAway(o.recordDir); return o.save(outcome) }
    setAway(o.recordDir, "before")
    await Promise.race([wait(pause(tries)), asked])
    if (by) return o.save({ kind: "stopped", by: "person" })
  }
}
/** Nothing: it couldn't be reached, so nothing was sent. */
async function plainOnce(o: Far, m: MachineAt, known: string, stopping: (by: By) => void, by: () => By | undefined, ends: (kill: () => void) => void): Promise<Outcome | undefined> {
  const log = path.join(o.recordDir, "ssh.log"), says = () => { try { return fs.readFileSync(log, "utf8") } catch { return "" } }
  let output: number, said: string | undefined
  try {
    fs.rmSync(log, { force: true })
    output = fs.openSync(path.join(o.recordDir, "output.log"), "w", 0o600)
  } catch { return undefined } // no room here: it is tried again
  const missing = { kind: "refused", why: `${noSsh}.` } as const
  try { said = await settingsFor(m, { runner: o.runner, known }, new AbortController().signal) } catch (e) { fs.closeSync(output); return e instanceof CantDo ? missing : undefined }
  if (said === undefined || by()) { fs.closeSync(output); return by() ? { kind: "stopped", by: "person" } : undefined }
  let gone = false, waits = false, none = false, sent = false, from = Date.now()
  // It sends the command only after the machine let it in and the server then said that it still may.
  const to = (set: string[]) => sshTo(m, { runner: o.runner, known, set }), line = await between(settingsOf(said), m.host, log, async (lost) => {
    waits = true
    await untilAllowed(o.recordDir, () => gone || lost() || by() !== undefined)
    if (gone || lost() || by()) throw new Error("It may not begin") // who stopped it also ended SSH
    from = Date.now()
    waits = false
  }, to).catch(() => undefined)
  if (!line) { fs.closeSync(output); return undefined } // no room here
  const child = await line.open(() => by() !== undefined || (!waits && Date.now() - from > answerMs)) ? startSsh(["-E", log, ...to(line.set), o.command.command]) : undefined
  let code: number | null = null
  if (child) {
    child.on("exit", () => { gone = true })
    ends(() => { line.close(); child.kill() })
    if (by()) child.kill()
    child.stdin!.on("error", () => {})
    child.stdin!.end()
    for (const s of [child.stdout!, child.stderr!]) s.on("data", (d: Buffer) => { try { fs.writeSync(output, d) } catch { /* no room for it, but how it ended still counts */ } })
    const clock = setInterval(() => { // its own time begins when it is sent
      if (!sent && line.past()) { sent = true; from = Date.now(); setAway(o.recordDir) }
      if (sent) try { if (fs.statSync(log).size > 1 << 20) fs.truncateSync(log) } catch { /* only its end is needed */ }
      if (waits) return
      if (sent ? Date.now() - from > (o.command.timeoutMs ?? Infinity) : Date.now() - from > answerMs) { if (sent) stopping("timeout"); else child.kill() }
    }, 300)
    code = await new Promise<number | null>((r) => { child.on("close", r); child.on("error", (e) => { none = (e as NodeJS.ErrnoException).code === "ENOENT"; gone = true; r(null) }) })
    clearInterval(clock)
  }
  fs.closeSync(output)
  sent = line.past()
  line.close()
  const ended = says()
  fs.rmSync(log, { force: true })
  if (none) return missing
  if (!sent) {
    if (by()) return { kind: "stopped", by: "person" }
    const no = whyNot(ended.split("\n").filter((l) => !l.startsWith("debug")).join("\n"), m.name)
    return no.other || no.denied ? { kind: "refused", why: no.why } : undefined
  }
  if (by()) return { kind: "unknown", why: "stop-unconfirmed" }
  // 255 is what SSH itself ends with. A machine that said so itself also said that the command ended.
  return code === null || (code === 255 && !/^debug1: client_input_channel_req: .*rtype exit-status/m.test(ended)) ? lost : { kind: "ended", exitCode: code }
}
