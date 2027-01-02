(() => {
  // Runs before anything of the page. It keeps the browser's own functions for itself, so nothing the page changes later changes this.
  const { apply, getOwnPropertyDescriptor: own, defineProperty: put } = Reflect, W = window, D = Document.prototype, at = String.prototype.charCodeAt, find = String.prototype.indexOf
  const local = own(Element.prototype, "localName").get, make = D.createElement, makeIn = D.createElementNS
  for (const n of ["RTCPeerConnection", "webkitRTCPeerConnection", "mozRTCPeerConnection", "RTCIceTransport", "RTCIceGatherer", "WebTransport", "DOMParser", "XSLTProcessor"]) delete W[n]
  delete DOMImplementation.prototype.createDocument
  delete D.execCommand
  const no = (n) => n === "link" || n === "iframe" || n === "frame" || n === "frameset" || n === "object" || n === "embed" || n === "meta" || n === "base" || n === "portal" || n === "fencedframe"
  const fix = (o, n, f) => put(o, n, { value: f, writable: false, configurable: false, enumerable: true })
  const safe = (e, d) => no(apply(local, e, [])) ? apply(make, d, ["x-none"]) : e
  fix(D, "createElement", function createElement(n) { return safe(apply(make, this, [n]), this) })
  fix(D, "createElementNS", function createElementNS(ns, n) { return safe(apply(makeIn, this, [ns, n]), this) })
  if (W.customElements) { const P = CustomElementRegistry.prototype, define = P.define; fix(P, "define", function (n, c) { return apply(define, this, [n, c]) }) }
  const starts = (s, i, w) => { for (let k = 0; k < w.length; k++) if ((apply(at, s, [i + k]) | 32) !== w[k]) return false; return true }
  const words = [[108, 105, 110, 107], [105, 102, 114, 97, 109, 101], [102, 114, 97, 109, 101], [111, 98, 106, 101, 99, 116], [101, 109, 98, 101, 100], [109, 101, 116, 97], [98, 97, 115, 101], [112, 111, 114, 116, 97, 108], [102, 101, 110, 99, 101, 100]]
  const clean = (s) => { let out = "", from = 0
    for (let i = apply(find, s, ["<"]); i >= 0; i = apply(find, s, ["<", i + 1])) {
      let bad = false
      for (let k = 0; k < words.length; k++) if (starts(s, i + 1, words[k])) bad = true
      for (let k = i + 1; k < s.length && !bad; k++) { const c = apply(at, s, [k]); if (c === 58) bad = true; if (c <= 32 || c === 62 || c === 47 || c === 60) break }
      if (bad) { for (; from < i; from++) out += s[from]; out += "&lt;"; from = i + 1 }
    }
    if (!from) return s
    for (; from < s.length; from++) out += s[from]
    return out }
  if (W.trustedTypes) W.trustedTypes.createPolicy("default", { __proto__: null, createHTML: clean, createScript: () => null, createScriptURL: () => null })
  else W.stop(), document.documentElement.remove()
})();
