import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    // `npm run dev:api` runs the Worker + local D1 on :8787
    proxy: { "/api": { target: "http://localhost:8787", ws: true } },
  },
});
