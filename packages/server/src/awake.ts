// Keeps the computer that Fenir is on from going to sleep by itself, since a sleeping one answers nobody. Only while it is
// plugged in, and only as long as the server runs: no setting of the computer is changed. The screen still turns off, and
// whoever closes the lid or chooses sleep still puts it to sleep. Linux isn't asked: what it allows differs, and a server there rarely sleeps.
import { spawn, type ChildProcess } from "node:child_process"
import path from "node:path"
import { kept } from "./newer/when.ts"
import type { Server } from "./storage.ts"

// Without a compiler or a file of its own. Windows has no way to ask for it only while plugged in, so that is looked at each time.
const onWindows = (server: number) => `$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$type = [AppDomain]::CurrentDomain.DefineDynamicAssembly((New-Object Reflection.AssemblyName 'Awake'), 'Run').DefineDynamicModule('Awake').DefineType('Awake', 'Public')
$type.DefinePInvokeMethod('SetThreadExecutionState', 'kernel32.dll', 'Public, Static, PinvokeImpl', 'Standard', [uint32], [Type[]]@([uint32]), 'Winapi', 'Auto').SetImplementationFlags('PreserveSig')
$awake = $type.CreateType()
while (Get-Process -Id ${server} -ErrorAction SilentlyContinue) {
  $plugged = [Windows.Forms.SystemInformation]::PowerStatus.PowerLineStatus -ne 'Offline'
  if (-not $awake::SetThreadExecutionState([uint32]$(if ($plugged) { 2147483649 } else { 2147483648 }))) { throw 'Windows refused.' }
  Start-Sleep 20
}`

/** What holds this computer awake while the server with this number runs. Undefined where Fenir can't. */
export function holds(platform: string, server: number): { file: string; args: string[] } | undefined {
  if (platform === "darwin") return { file: "/usr/bin/caffeinate", args: ["-s", "-w", String(server)] }
  if (platform !== "win32") return undefined
  return { file: path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"), args: ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(onWindows(server), "utf16le").toString("base64")] }
}

const longestMs = 3_600_000

export type Awake = ReturnType<typeof openAwake>
export function openAwake(server: Server, { does = holds(process.platform, process.pid), againMs = 60_000 }: { does?: ReturnType<typeof holds>; againMs?: number } = {}) {
  let child: ChildProcess | undefined, timer: NodeJS.Timeout | undefined, started = false, waitMs = againMs
  const on = () => kept(server.db, "awake", true)
  const end = () => { clearTimeout(timer); const was = child; child = undefined; was?.kill() }
  function follow(): void {
    if (!does || !started || !on()) return end()
    if (child) return
    clearTimeout(timer)
    const begun = Date.now()
    const p = child = spawn(does.file, does.args, { cwd: path.parse(process.cwd()).root, windowsHide: true, stdio: ["ignore", "ignore", "pipe"] })
    let said = "", over = false
    p.stderr!.setEncoding("utf8").on("data", (x: string) => { said = (said + x).slice(-500) })
    const ended = (why: string) => {
      if (over || child !== p) return
      over = true
      child = undefined
      // One that held for a while may hold again at once. One that never does is tried later each time.
      if (Date.now() - begun > longestMs) waitMs = againMs
      console.error(`This computer may go to sleep: ${why}. Trying again in ${waitMs / 1000} s`)
      timer = setTimeout(follow, waitMs)
      timer.unref()
      waitMs = Math.min(waitMs * 2, longestMs)
    }
    p.on("error", (e) => ended(e.message))
    p.on("close", (code) => ended(said.trim() || `what keeps it awake ended with ${code}`))
    p.unref()
  }
  return {
    /** Whether it is on. Null where Fenir can't. */
    on: (): boolean | null => (does ? on() : null),
    set(to: boolean): void { server.changeSetting("awake", JSON.stringify(to)); waitMs = againMs; follow() },
    /** Once there is an owner, who can turn it off. */
    start(): void { started = true; follow() },
    close(): void { started = false; end() },
  }
}
