// A bot's face. Bots are cut like the logo's ribbon, and people are round.
import type { Bot } from "@fenir/protocol"

const colors = ["#a490ff", "#62ceff", "#7fdcc4", "#d99cf5", "#f0b98a", "#9fb4ff"] // a bot keeps its own, whatever the scheme
export function Face({ bot, size = "" }: { bot: Bot | undefined; size?: "small" | "large" | "" }) {
  // The bot that everyone starts with is a wolf. The logo stays the app's own.
  if (!bot || bot.name === "Fenir") return <span className={`face ${size}`} style={{ background: "#8fb0ff", color: "#080b14" }}><svg viewBox="0 0 100 100" fill="currentColor" aria-hidden="true"><path d="M12 6L36 28H64L88 6 84 54 63 73 50 94 37 73 16 54z" /></svg></span>
  const n = [...bot.id].reduce((x, c) => (x * 31 + c.charCodeAt(0)) >>> 0, 7)
  return <span className={`face ${size}`} data-letter={[...bot.name][0]} style={{ background: colors[n % colors.length], color: "#080b14" }} />
}
