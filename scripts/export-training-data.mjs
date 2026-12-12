// Exports what Study Tutor has saved about one learner as one dataset for fitting the learner
// model and the placement model: marked answers with their features, lessons and hints, the
// prerequisite graph, placement records and the usage log. docs/USAGE-DATA.md has every field.
//
// Read-only on the vault: it reads through the plugin's own Store with a file system that
// refuses every write, so a migration the store would make on load is never saved. No network,
// no model.
//
//   node scripts/export-training-data.mjs "<vault>/Study Tutor"                    JSON on stdout
//   node scripts/export-training-data.mjs "<vault>/Study Tutor" --out data.json    JSON to a file
//   node scripts/export-training-data.mjs "<vault>/Study Tutor" --csv obs.csv      also the answers as CSV
import esbuild from "esbuild";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const root = args.find((a, i) => !a.startsWith("--") && !["--out", "--csv"].includes(args[i - 1]));
if (!root || !fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
  console.error('Usage: node scripts/export-training-data.mjs "<vault>/Study Tutor" [--out file.json] [--csv answers.csv]');
  process.exit(2);
}

const built = await esbuild.build({
  stdin: { contents: 'export * from "./src/training-export.ts"; export { Store } from "./src/store.ts";', resolveDir: path.join(here, ".."), loader: "ts" },
  bundle: true,
  write: false,
  format: "esm",
  platform: "node",
  logLevel: "silent",
  loader: { ".md": "text" },
});
const m = await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString("base64")}`);

// The store speaks vault paths ("Study Tutor/Topics/x"); this maps them onto the folder given.
const abs = path.resolve(root);
const name = path.basename(abs);
const real = (p) => path.join(path.dirname(abs), ...p.split("/"));
const readOnly = {
  read: async (p) => fs.readFileSync(real(p), "utf8"),
  exists: async (p) => fs.existsSync(real(p)),
  list: async (p) => {
    const files = [];
    const folders = [];
    for (const e of fs.readdirSync(real(p), { withFileTypes: true })) (e.isDirectory() ? folders : files).push(`${p}/${e.name}`);
    return { files, folders };
  },
  write: async () => {},
  mkdir: async () => {},
  append: async () => {},
};

const store = new m.Store(readOnly, name);
const set = m.buildTrainingSet(await m.collectTrainingInput(store));
const json = JSON.stringify(set, null, 2) + "\n";
const out = flag("--out");
if (out) fs.writeFileSync(out, json);
else process.stdout.write(json);
const csv = flag("--csv");
if (csv) fs.writeFileSync(csv, m.observationsCsv(set));
const c = set.counts;
console.error(`${c.observations} answers (${c.usable} usable, ${c.unaided} unaided) on ${c.concepts} concepts over ${c.spanDays} days; ${c.learningEvents} learning events; ${c.turns} logged turns.`);
if (c.unaided < 200) console.error("Fewer than about 200 unaided answers: too few to fit a per-learner forgetting rate reliably.");
