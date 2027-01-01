// Runs before the first picture, so nobody sees someone else's brightness flash by.
// look/look.ts saves what this puts on.
try {
  const { brightness, corners, light, dark } = JSON.parse(localStorage.getItem("fenir.paint") ?? '{"brightness":"auto"}')
  const isLight = brightness === "light" || (brightness === "auto" && matchMedia("(prefers-color-scheme: light)").matches)
  const root = document.documentElement
  root.dataset.brightness = isLight ? "light" : "dark"
  if (corners) root.dataset.corners = corners
  for (const [name, value] of Object.entries((isLight ? light : dark) ?? {})) root.style.setProperty(name, value)
} catch {
  // Without it, Fenir starts in its own colors.
}
// The same for the language and which way it is read. words.ts saves it.
try {
  const { lang, dir } = JSON.parse(localStorage.getItem("fenir.page"))
  Object.assign(document.documentElement, { lang, dir })
} catch {
  // English until the app knows better.
}
// The same for the sizes. look/size.ts saves them, and fits them to the window in the same way.
try {
  const { all, text, chat } = JSON.parse(localStorage.getItem("fenir.sized")), root = document.documentElement
  const zoom = Math.min(all / 100, Math.max(1, innerWidth / (innerWidth <= 760 ? 320 : 761)))
  if (zoom !== 1) { root.style.zoom = zoom; root.style.setProperty("--zoom", zoom) }
  if (text !== 100) root.style.fontSize = `${text}%`
  root.dataset.chat = chat
} catch {
  // As large as usual.
}
