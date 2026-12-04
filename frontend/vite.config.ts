import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    chunkSizeWarningLimit: 500,
    rollupOptions: {
      output: {
        // keep the charting stack out of the entry chunk; it loads with the first chart route
        manualChunks(id) {
          if (/node_modules[\/](recharts|d3-|victory-vendor|react-smooth|recharts-scale|decimal\.js-light|lodash|eventemitter3|fast-equals|tiny-invariant)/.test(id)) return "vendor-charts";
          if (/node_modules[\/](react|react-dom|react-router|react-router-dom|scheduler|@remix-run)[\/]/.test(id)) return "react";
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: { "/api": { target: `http://127.0.0.1:${process.env.OPTIFACT_API_PORT ?? "8010"}`, changeOrigin: true } },
  },
});
