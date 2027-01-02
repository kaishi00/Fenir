// What the installer and the command `fenir` end with: where to open this Fenir, for someone who may know nothing of networks.
//   FENIR_CODE=<the set-up code> node opens.ts   (not as an argument, which every account of the computer can read)
import os from "node:os"
import { isPublic } from "@fenir/home"
import { startLink } from "@fenir/protocol"
import { encode } from "uqr"
import { homeAddresses } from "./at-home.ts"

/** `to`: a page for an address, for a camera if it is to be `scanned`, or short enough to type. */
export type Opens = { ready: string; to: (at: string, scanned: boolean) => string; scan: string; after: string[] }
/** Where it is printed. `columns`: how wide a terminal is, if it is one. */
export type Place = { homes: string[]; port: number; public: string | undefined; env: NodeJS.ProcessEnv; user: string; columns: number | undefined; /** It opens only over HTTPS, at an address that isn't known here. */ closed?: boolean }

/**
 * Black on white whatever the terminal's own colors are, since that is what cameras read. Nothing where it doesn't fit.
 * A terminal that isn't known to draw half a character gets two spaces for each square, twice as wide and high.
 */
export function drawn(text: string, columns: number, env: NodeJS.ProcessEnv): string | undefined {
  const halves = /utf-?8/i.test(env.LC_ALL || env.LC_CTYPE || env.LANG || "") || process.platform === "win32"
  // As much white around it as cameras want on a dark screen. Drawn twice as large there is less room for that.
  const { data, size } = encode(text, { ecc: "L", border: halves ? 4 : 2 })
  if (env.TERM === "dumb" || columns < (halves ? size : size * 2)) return undefined
  const row = (y: number) => data[y] ?? data[0]!, line = (x: string) => `\x1b[38;5;16;48;5;231m${x}\x1b[0m`
  if (halves) return Array.from({ length: Math.ceil(size / 2) }, (_, y) => line(row(y * 2).map((up, x) => { const down = row(y * 2 + 1)[x]; return up ? (down ? "█" : "▀") : down ? "▄" : " " }).join(""))).join("\n")
  return data.map((r) => `${r.map((dark) => `\x1b[48;5;${dark ? 16 : 231}m  `).join("")}\x1b[0m`).join("\n")
}

export function opens(o: Opens, p: Place): string {
  const [from = "", , ssh, sshPort = "22"] = p.env.SSH_CONNECTION?.split(" ") ?? [], onThis = `http://127.0.0.1:${p.port}`
  const through = (host: string) => `    ssh ${sshPort === "22" ? "" : `-p ${sshPort} `}-L ${p.port}:127.0.0.1:${p.port} ${p.user}@${host}`, there = "Then open this address in that computer's browser:"
  // Someone who came in over SSH is known to reach that one.
  const first = p.homes.find((at) => ssh !== undefined && new URL(at).hostname === ssh) ?? p.homes[0], more = p.homes.filter((at) => at !== first)
  // Whoever came in over the internet isn't in this computer's network, which on many rented servers looks like one at home.
  if (first !== undefined && isPublic(from)) return [o.ready, "", "You came in over the internet. To open Fenir from the computer you are at, run this there and leave it open, with the address you used for SSH in place of ADDRESS:", through("ADDRESS"), there, `    ${o.to(onThis, false)}`, "", "In this computer's own network, this opens it too:", ...p.homes.map((at) => `    ${o.to(at, false)}`), "", ...o.after].join("\n")
  if (first !== undefined) {
    const code = p.columns === undefined ? undefined : drawn(o.to(first, true), p.columns, p.env)
    return [o.ready, "", "On your phone or any computer at home, open this address:", `    ${o.to(first, false)}`, ...(more.length ? ["If that one doesn't open, try:", ...more.map((at) => `    ${o.to(at, false)}`)] : []), ...(code ? ["", o.scan, "", code] : []), "", ...o.after].join("\n")
  }
  const here = p.closed ? ["This Fenir opens only over HTTPS. On another device, open its address that starts with https://, and give it the code after the # below.", ...ssh === undefined ? [] : ["From the computer you came in from with SSH, this opens it too. Run it there and leave it open, with the address you used for SSH in place of ADDRESS:", through("ADDRESS")], ssh === undefined ? "On this computer, open:" : there] : p.public === undefined ? ["This computer isn't in a home network now, so only it can open Fenir. Connect it to your Wi-Fi or router for your other devices. On this computer, open:"]
    : ["This computer is on the internet itself, so Fenir doesn't answer other devices by itself. To open it from your own computer, run this there and leave it open:", through(ssh ?? p.public), there]
  return [o.ready, "", ...here, `    ${o.to(onThis, false)}`, "", ...o.after].join("\n")
}

export async function place(port: number): Promise<Place> {
  const all = Object.values(os.networkInterfaces()).flatMap((x) => x ?? [])
  return { homes: await homeAddresses(port), port, public: all.find((i) => i.family === "IPv4" && !i.internal && isPublic(i.address))?.address, env: process.env, user: process.env.SUDO_USER || os.userInfo().username, columns: process.stdout.isTTY ? process.stdout.columns : undefined }
}

type House = { key?: string | null; port?: number | null }
if (import.meta.main) {
  const code = process.env.FENIR_CODE, [at = "http://127.0.0.1:8420"] = process.argv.slice(2)
  if (!code) throw new Error("FENIR_CODE has to be the set-up code")
  // Who it is for Fenir's app is known a moment after it starts. Without it the code still opens the page.
  let house: House = {}
  for (let i = 0; i < 20 && !house.key; i++) {
    if (i) await new Promise((go) => setTimeout(go, 500))
    house = await fetch(`${at}/v1/house`, { signal: AbortSignal.timeout(5000) }).then((r) => r.json() as Promise<House>).catch(() => ({}))
  }
  console.log(opens({
    ready: "Fenir is ready.",
    to: (to, scanned) => startLink({ at: to, code, ...(scanned ? { key: house.key ?? null, port: house.port ?? null } : {}) }),
    scan: "Or scan this with your phone's camera, or in Fenir's app:",
    after: [`Set-up code, if you are asked for it: ${code}`, ...(process.platform === "win32" ? [] : ["To see this again: fenir code"])],
  }, await place(Number(new URL(at).port) || 80)))
}
