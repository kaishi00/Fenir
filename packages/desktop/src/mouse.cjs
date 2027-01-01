// A mouse's buttons for Back and Forward. On some systems Chromium goes back by itself and on others nothing happens, so it
// is always done here, once. It runs beside every page, Fenir's and those of the bots' browsers, where no page can see
// it, and goes back in the one under the pointer.
addEventListener("mouseup", (e) => {
  if (!e.isTrusted || e.defaultPrevented || (e.button !== 3 && e.button !== 4)) return
  e.preventDefault()
  if (location.protocol !== "file:") e.button === 3 ? history.back() : history.forward()
})
