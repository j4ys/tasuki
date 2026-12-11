import tailwindcss from "@tailwindcss/vite"
import { tanstackRouter } from "@tanstack/router-plugin/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vitest/config"

export default defineConfig({
  plugins: [tanstackRouter({ target: "react", autoCodeSplitting: true }), react(), tailwindcss()],
  test: {
    environment: "jsdom"
  },
  server: {
    port: 5173,
    // Same-origin in dev: the browser talks to Vite, Vite forwards /api to the server.
    // This keeps cookie-based auth (Phase 1) free of CORS.
    proxy: {
      "/api": "http://localhost:3000"
    }
  }
})
