/** A new ID, which the app makes, so that asking twice makes nothing twice. */
export const newId = (): string => {
  if (crypto.randomUUID) return crypto.randomUUID()
  const b = crypto.getRandomValues(new Uint8Array(16)), hex = [...b].map((x) => x.toString(16).padStart(2, "0")).join("") // a page without HTTPS has no randomUUID
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20)}`
}
