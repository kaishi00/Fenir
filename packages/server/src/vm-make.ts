// Makes the small Linux machine in this Mac or PC for everyone but the owner, or updates what is in it. The server
// runs this under its own account when someone first needs the machine (vm.ts). Nobody has to be signed in, and it
// needs no administrator: vm-make.ts <the server's folder>. With `plan`, it only says how, for the installation.
import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { once } from "node:events"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"
import { householdMade } from "./pairing.ts"

const name = "fenir-household", app = path.join(import.meta.dirname, "..", "..", ".."), sbin = `/usr/local/sbin/${name}`
/** Its share of this computer, while someone needs it. */
const memoryMb = Math.round(Math.min(Math.max(os.totalmem() / 4, 2 ** 31), os.totalmem() / 2) / 2 ** 20)

/** How the machine is started and stopped, for household.json. The start's input and output are the line. */
export function household(data: string): { start: string[]; stop: string[] } {
  if (process.platform === "win32") {
    const wsl = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "wsl.exe")
    return { start: [wsl, "-d", name, "-u", "root", "--cd", "/", "--exec", sbin], stop: [wsl, "--shutdown"] } // those of this account alone
  }
  const lima = ["/usr/bin/env", ...limaEnv(data)], limactl = path.join(data, "lima", "bin", "limactl")
  return {
    start: [...lima, "/bin/sh", "-c", `"$0" start --tty=false ${name} >&2 && exec "$0" shell --workdir / ${name} sudo ${sbin}`, limactl],
    stop: [...lima, limactl, "stop", name],
  }
}
/** Its folder is short, since a socket's whole path is at most 104 characters on a Mac. */
const limaEnv = (data: string): string[] => [`HOME=${data}`, `LIMA_HOME=${path.join(data, "vm")}`]

async function run(words: string[], input: string | Readable | undefined = undefined, quiet = false): Promise<number> {
  const p = spawn(words[0]!, words.slice(1), { windowsHide: true, stdio: ["pipe", quiet ? "ignore" : "inherit", quiet ? "ignore" : "inherit"], env: { ...process.env, WSL_UTF8: "1" } })
  const ended = once(p, "close") as Promise<[number | null]>
  p.stdin.on("error", () => {})
  if (input instanceof Readable) await pipeline(input, p.stdin).catch(() => {})
  else p.stdin.end(input)
  return (await ended)[0] ?? 1
}
async function must(what: string, words: string[], input?: string | Readable): Promise<void> {
  const code = await run(words, input)
  if (code) throw new Error(`${what} (${code})`)
}
/** Kept only if it is what it should be. */
async function download(url: string, to: string, sum: string): Promise<void> {
  const r = await fetch(url), hash = createHash("sha256")
  if (!r.ok || !r.body) throw new Error(`${url} answered ${r.status}`)
  await pipeline(Readable.fromWeb(r.body as never), async function* (parts) { for await (const p of parts) { hash.update(p); yield p } }, fs.createWriteStream(to))
  if (hash.digest("hex") !== sum) { fs.rmSync(to, { force: true }); throw new Error(`${url} isn't what it should be`) }
}
/** The program without what was built for this system, and what sets it up in there. */
async function putIn(inside: (command: string) => string[]): Promise<void> {
  const tar = spawn("tar", ["-c", "-f", "-", "--exclude", "node_modules", "--exclude", "dist", "-C", app, "packages", "scripts/setup", "package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml"], { windowsHide: true, stdio: ["ignore", "pipe", "inherit"], env: { ...process.env, COPYFILE_DISABLE: "1" } })
  const packed = once(tar, "close") as Promise<[number | null]>
  await must("The program couldn't be put into the household's machine", inside("rm -rf /root/fenir && mkdir /root/fenir && tar -x --no-same-owner -C /root/fenir"), tar.stdout)
  if ((await packed)[0]) throw new Error("The program couldn't be packed")
  await must("The household's machine couldn't be set up", inside(`sh /root/fenir/scripts/setup/household.sh /root/fenir ${process.versions.node} && rm -rf /root/fenir`))
}

/** Until then it holds nothing of anyone, and half of one can be left of a try that was cut off. Later it has people's files, and is never made again. */
const wasMade = (data: string): boolean => fs.existsSync(path.join(data, householdMade))

/** Ubuntu's list of what is there now, since it replaces them. */
async function sumOf(list: string, file: string): Promise<string> {
  const r = await fetch(list), line = r.ok ? (await r.text()).split("\n").find((l) => l.endsWith(`  ${file}`) || l.endsWith(` *${file}`)) : undefined
  if (!line) throw new Error(`${list} doesn't have ${file}`)
  return line.slice(0, 64)
}

async function windows(data: string): Promise<void> {
  const wsl = household(data).start[0]!, folder = path.join(data, "household"), config = path.join(os.homedir(), ".wslconfig")
  // For this account's machines only. It has a network just while this runs.
  const settle = (network: boolean) => fs.writeFileSync(config, ["[wsl2]", `memory=${memoryMb}MB`, "guiApplications=false", "localhostForwarding=false", ...(network ? [] : ["networkingMode=none"]), ""].join("\r\n"))
  const inside = (command: string) => [wsl, "-d", name, "-u", "root", "--cd", "/", "--exec", "/bin/sh", "-c", command]
  await run([wsl, "--shutdown"])
  settle(true)
  try {
    if (!wasMade(data)) {
      await run([wsl, "--unregister", name], undefined, true)
      fs.rmSync(folder, { recursive: true, force: true })
      const from = "https://cloud-images.ubuntu.com/wsl/releases/24.04/current/", file = `ubuntu-noble-wsl-${process.arch === "arm64" ? "arm64" : "amd64"}-wsl.rootfs.tar.gz`, root = path.join(data, "household.tar.gz")
      await download(from + file, root, await sumOf(`${from}SHA256SUMS`, file))
      try { await must("The household's machine couldn't be made", [wsl, "--import", name, folder, root, "--version", "2"]) } finally { fs.rmSync(root, { force: true }) }
    }
    // Neither this computer's disks and programs nor its graphics driver are seen in there.
    await must("The household's machine couldn't be closed off", inside("cat > /etc/wsl.conf"), "[boot]\nsystemd=true\n[automount]\nenabled=false\n[interop]\nenabled=false\nappendWindowsPath=false\n[gpu]\nenabled=false\n")
    await run([wsl, "--shutdown"])
    await putIn(inside)
  } finally {
    settle(false)
    await run([wsl, "--shutdown"])
  }
}

const limaVersion = "2.3.2", limaSums = { arm64: "40fcf4757d218735382c25ac69b82eb6cff87e85f55eb476352372080d92cf51", x64: "ee8fdd7001c04ae27056b212cef451a5453fa9533858a2d74773dc8a179f9f6f" }
async function mac(data: string): Promise<void> {
  const processor = process.arch === "arm64" || os.cpus()[0]?.model.includes("Apple") ? "arm64" : "x64", at = path.join(data, "lima"), version = path.join(at, "version")
  const lima = (...words: string[]) => ["/usr/bin/env", ...limaEnv(data), path.join(at, "bin", "limactl"), ...words]
  if (!fs.existsSync(version) || fs.readFileSync(version, "utf8") !== limaVersion) {
    if (fs.existsSync(version)) await run(lima("stop", "-f", name))
    const file = path.join(data, "lima.tar.gz"), fresh = `${at}.new`
    await download(`https://github.com/lima-vm/lima/releases/download/v${limaVersion}/lima-${limaVersion}-Darwin-${processor === "x64" ? "x86_64" : "arm64"}.tar.gz`, file, limaSums[processor])
    fs.rmSync(fresh, { recursive: true, force: true })
    fs.mkdirSync(fresh)
    await must("Lima couldn't be unpacked", ["/usr/bin/tar", "-xzf", file, "-C", fresh])
    fs.rmSync(file)
    fs.writeFileSync(path.join(fresh, "version"), limaVersion)
    fs.rmSync(at, { recursive: true, force: true })
    fs.renameSync(fresh, at)
  }
  if (!wasMade(data)) {
    await run(lima("delete", "-f", name), undefined, true)
    const from = "https://cloud-images.ubuntu.com/releases/24.04/release/", file = `ubuntu-24.04-server-cloudimg-${processor === "x64" ? "amd64" : "arm64"}.img`, how = path.join(data, "household.yaml")
    // JSON is YAML too. None of the Mac's folders, and nothing that listens in there is reached from the Mac.
    fs.writeFileSync(how, JSON.stringify({
      vmType: "vz", cpus: Math.max(2, Math.floor(os.cpus().length / 2)), memory: `${memoryMb}MiB`, disk: "100GiB", mounts: [], containerd: { system: false, user: false }, ssh: { loadDotSSHPubKeys: false },
      images: [{ location: from + file, arch: processor === "x64" ? "x86_64" : "aarch64", digest: `sha256:${await sumOf(`${from}SHA256SUMS`, file)}` }],
      portForwards: ["127.0.0.1", "0.0.0.0"].map((guestIP) => ({ guestIP, guestPortRange: [1, 65535], proto: "any", ignore: true })),
    }))
    await must("The household's machine couldn't be made", lima("create", "--tty=false", `--name=${name}`, how))
  }
  // Closed off since it was last started, and open again after this.
  await run(lima("stop", name))
  try {
    await must("The household's machine couldn't be started", lima("start", "--tty=false", name))
    await putIn((command) => lima("shell", "--workdir", "/", name, "sudo", "/bin/sh", "-c", command))
  } finally { await run(lima("stop", name)) }
}

if (import.meta.main) {
  const [data, plan] = process.argv.slice(2)
  if (!data) throw new Error("Usage: vm-make.ts <the server's folder> [plan]")
  // The installation only writes down how. Each one is a version of its own, so an update reaches the machine too.
  if (plan) fs.writeFileSync(path.join(data, "household.json"), JSON.stringify({ version: String(Date.now()), make: [process.execPath, import.meta.filename, data], ...household(data) }))
  else   try { await (process.platform === "win32" ? windows : mac)(path.resolve(data)) } catch (e) {
    console.error((e as Error).message)
    process.exitCode = 1
  }
}
