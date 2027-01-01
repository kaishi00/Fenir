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
  const said = button.textContent
  problem.textContent = ""
  button.setAttribute("aria-disabled", "true")
  button.textContent = "Looking"
  if (await window.fenir.connect(input.value).catch(() => false)) return
  button.removeAttribute("aria-disabled")
  button.textContent = said
  problem.textContent = `There’s no Fenir at ${input.value.trim()}. Check the address, and whether that computer is turned on.`
  input.focus()
})
