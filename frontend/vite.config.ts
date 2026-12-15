import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// The data source is fixed by the mode, so a build can never silently fall back to mock data:
//   npm run build       → --mode api  → dist/       (served by the FastAPI backend)
//   npm run build:mock  → --mode mock → dist-mock/  (synthetic demo, browser tests)
// Plain `vite` / `npm run dev` still honours VITE_DATA_SOURCE (default: mock).
export default defineConfig(({ command, mode }) => {
  if (mode === "api" || mode === "mock") process.env.VITE_DATA_SOURCE = mode;
  else if (command === "build" && !process.env.VITE_DATA_SOURCE) throw new Error("Choose a data source: `npm run build` (API) or `npm run build:mock`.");
  return {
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
};
});
