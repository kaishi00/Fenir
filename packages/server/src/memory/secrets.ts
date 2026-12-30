// What a bot must not remember, as far as it can be recognized: passwords,
// keys, card numbers and recovery codes.

/** "Password manager: Bitwarden" names a program. */
const program = String.raw`(?!s?[\s-]*(?:managers?|reset|polic(?:y|ies)|rules?)\b)`
const patterns = [
  /-----BEGIN [A-Z ]*PRIVATE KEY/,
  /\b(?:sk|pk|rk)[-_][\w-]{16,}|\bgh[a-z]_\w{20,}|\bgithub_pat_\w{20,}|\bglpat-[\w-]{16,}|\bxox[a-z]-[\w-]{10,}|\bA(?:KIA|SIA)[A-Z0-9]{16}\b|\bAIza[\w-]{30,}/,
  /\beyJ[\w-]{8,}\.[\w-]{8,}\./,
  // "password: letmein" always, and "the password is" only before something that looks like one.
  new RegExp(String.raw`(?:pass(?:word|code|phrase|wort)|kennwort|mot de passe|contraseña|senha|wachtwoord|\bpin(?: code)?|パスワード|密码)${program}[^.:=\n]{0,20}[:=：]\s*\S`, "iu"),
  new RegExp(String.raw`(?:pass(?:word|code|phrase|wort)|kennwort|mot de passe|contraseña|senha|wachtwoord|\bpin(?: code)?)\b${program}[^.\n]{0,20}\s(?:is|was|ist|est|es|é|è)\s+["'“„]?(?=\S*[\d!@#$%^&*])\S{4,}`, "iu"),
  /(?:recovery|backup|wiederherstellungs|rettungs)[- ]?(?:codes?|key|phrase)[^.\n]{0,20}?(?:[:=]|\bis\b|\bare\b)\s*\S/iu,
  /\bseed phrase\b[^.\n]{0,10}(?:[:=]|\bis\b)/i,
]

/** As cards have it: the last digit follows from the others, and none begins like a year. */
function card(digits: string): boolean {
  const sum = [...digits].reverse().reduce((n, d, i) => n + (i % 2 ? [0, 2, 4, 6, 8, 1, 3, 5, 7, 9][Number(d)]! : Number(d)), 0)
  return sum % 10 === 0 && !/^(?:19|20)/.test(digits)
}

/** In the groups that cards have, each looked at by itself, since other numbers can come just before or after. */
const cards = ["\\d{4}(?:[\\s-]?\\d{4}){3}", "\\d{4}[\\s-]?\\d{4}[\\s-]?\\d{5}", "\\d{4}(?:[\\s-]?\\d{4}){3}[\\s-]?\\d{3}", "\\d{4}[\\s-]?\\d{6}[\\s-]?\\d{4,5}", "\\d{13,19}"].map((n) => new RegExp(`(?<!\\d)(?=(${n})(?!\\d))`, "g"))

/** What a search may give of a message: its lines without the secrets, or nothing if they can't be told apart. */
export function withoutSecrets(text: string): string {
  if (!looksSecret(text)) return text
  const left = text.split("\n").filter((line) => !looksSecret(line)).join("\n")
  return looksSecret(left) ? "" : left
}

/** Whether there is one in a text, also if it is split over two of its lines, which can end as Windows does it. */
export const looksSecret = (text: string): boolean => has(text.replaceAll("\r\n", "\n"))
const has = (text: string): boolean =>
  patterns.some((p) => p.test(text))
  || (text.match(/(?<!\d)\d(?:[\s-]?\d){12,18}(?!\d)/g) ?? []).some((n) => card(n.replace(/\D/g, "")))
  || cards.some((shape) => text.matchAll(shape).some(([, n]) => card(n!.replace(/\D/g, ""))))
  // Long, with capitals, small letters and digits mixed. A name or an address isn't.
  || (text.match(/[A-Za-z0-9_+=-]{24,}/g) ?? []).some((w) => /[A-Z]/.test(w) && /[a-z]/.test(w) && (w.match(/\d/g)?.length ?? 0) > 2)
