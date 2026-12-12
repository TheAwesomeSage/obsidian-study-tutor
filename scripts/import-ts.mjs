// Shared by the read-only vault scripts (metrics-summary.mjs, export-training-data.mjs): bundles the
// plugin's own TypeScript in memory with the project's esbuild and imports it, so a script runs the
// same code the plugin does. Nothing is written to disk.
import esbuild from "esbuild";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Imports `source`, TypeScript that may import files under src/ as "./src/...". */
export async function importTs(source) {
  const built = await esbuild.build({
    stdin: { contents: source, resolveDir: repo, loader: "ts" },
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    logLevel: "silent",
    loader: { ".md": "text" },
  });
  return import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString("base64")}`);
}
