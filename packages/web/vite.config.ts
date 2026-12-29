import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

export default defineConfig({
  plugins: [react()],
  worker: { format: "es" },
  build: { assetsInlineLimit: 0 }, // the server's rules let a page load nothing that is written into it
  // `pnpm dev` at the root starts a server to try things on.
  server: { proxy: { "/v1": "http://127.0.0.1:8421" } },
})
