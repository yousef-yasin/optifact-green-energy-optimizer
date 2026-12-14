// Unit-test runner without extra dependencies: bundles tests/unit/*.test.ts with the
// esbuild that ships with Vite, then runs them under Node's built-in test runner.
// tests/unit/*.test.mjs bundle what they need themselves and run as they are.
import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = path.join(root, "tests", "unit");
const entries = fs.readdirSync(dir).filter((f) => f.endsWith(".test.ts")).map((f) => path.join(dir, f));
const out = fs.mkdtempSync(path.join(os.tmpdir(), "optifact-unit-"));

await build({
  entryPoints: entries, outdir: out, bundle: true, platform: "node", format: "esm", target: "node20",
  outExtension: { ".js": ".mjs" }, logLevel: "warning", sourcemap: "inline",
  define: { "import.meta.env.VITE_DATA_SOURCE": "undefined" },
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" }, // react-dom/server requires node built-ins
});
const files = [
  ...fs.readdirSync(out).filter((f) => f.endsWith(".mjs")).map((f) => path.join(out, f)),
  ...fs.readdirSync(dir).filter((f) => f.endsWith(".test.mjs")).map((f) => path.join(dir, f)),
];
const r = spawnSync(process.execPath, ["--enable-source-maps", "--test", "--test-reporter=spec", ...files], { stdio: "inherit" });
fs.rmSync(out, { recursive: true, force: true });
process.exit(r.status ?? 1);
