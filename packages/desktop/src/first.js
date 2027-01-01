const { at, away } = Object.fromEntries(new URLSearchParams(location.search)), form = document.querySelector("form"), input = form.elements.at, button = form.querySelector("button"), problem = form.querySelector(".problem"), title = document.querySelector("h1")
input.value = at ?? ""
if (away) {
  title.textContent = "Fenir doesn’t answer"
  document.querySelector("#about").textContent = "Is the computer that it runs on turned on, and are you connected? This opens by itself once it answers. If it has moved, type its new address."
  button.textContent = "Try again"
  title.focus()
} else input.focus()
form.addEventListener("submit", async (e) => {
  e.preventDefault()
  if (button.getAttribute("aria-disabled")) return
  const said = button.textContent, typed = input.value
  problem.textContent = ""
  button.setAttribute("aria-disabled", "true")
  button.textContent = "Looking"
  const found = await window.fenir.connect(typed).catch(() => "unsaved")
  if (found === true) return
  button.removeAttribute("aria-disabled")
  button.textContent = said
  problem.textContent = found === "untrusted" ? `Something answers at ${typed.trim()}, but this computer doesn’t trust its certificate. Install the certificate here, or type http:// in front to connect without encryption.`
    : found === "unsaved" ? "The address couldn’t be saved on this computer. Is its disk full?"
      : `There’s no Fenir at ${typed.trim()}. Check the address, and whether that computer is turned on.`
  input.focus()
})
