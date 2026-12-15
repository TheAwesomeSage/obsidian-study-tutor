/**
 * Python export: a small, runnable project for one simulation lesson. The .py files are the same
 * kit for every simulation (bundled as text); only settings.json and the README change. No model is
 * involved: the files are assembled here from the lesson's settings.
 */
import codePy from "./python/code.py";
import genericPy from "./python/generic.py";
import kitPy from "./python/kit.py";
import mathsPy from "./python/maths.py";
import physicsPy from "./python/physics.py";
import simPy from "./python/sim.py";
import type { VisualLesson } from "../visuals/contracts";
import { contentHash } from "../formats";
import { defaultSettings, simTemplate, type SimTemplate } from "./template";
import { physicsScene, simAnswer, simQuestion } from "./spec";
import { GENERIC_ID } from "./generic";

export interface ExportFile { name: string; text: string }

/** A folder-safe name for a lesson's export: the template title, lower case, hyphenated. */
export function exportFolderName(lesson: VisualLesson): string {
  const t = simTemplate(lesson.moduleId, lesson.settings);
  const base = (t?.title ?? lesson.moduleId).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return base || "simulation";
}

export function pythonExport(lesson: VisualLesson): ExportFile[] {
  const t = simTemplate(lesson.moduleId, lesson.settings);
  if (!t) throw new Error(`${lesson.moduleId} is not a simulation`);
  const question = simQuestion(lesson) ?? "";
  let xLabel = "time (s)";
  if (t.kit !== "code") xLabel = physicsScene(t.id, lesson.settings).tLabel ?? xLabel;
  const spec = { template: t.id, settings: lesson.settings, title: t.title, question, xLabel };
  let expected = "";
  try {
    const a = simAnswer(lesson as never);
    expected = typeof a === "number" ? String(Number(a.toPrecision(6))) : JSON.stringify(a);
  } catch { /* no answer for this assessment: leave it out of the README */ }
  const readme = [
    `# ${t.title}`,
    "",
    t.summary.charAt(0).toUpperCase() + t.summary.slice(1) + ".",
    "",
    question ? `Question: ${question}` : "",
    "",
    "Exported from Study Tutor. It runs on its own, with no network and no AI.",
    "",
    "```",
    "pip install -r requirements.txt   # matplotlib, only needed for the graphs",
    "python sim.py                     # graphs, or the step-by-step trace",
    "python sim.py --print             # numbers instead of graphs",
    "python sim.py --answers           # the answers as JSON",
    "python sim.py --save graph.png    # save the graphs to a file",
    "```",
    "",
    "Change the values in settings.json and run it again. The model itself is in",
    `${t.id === GENERIC_ID ? "settings.json (the blueprint) and generic.py" : t.kit === "code" ? "code.py" : t.kit + ".py"}, with shared numerics (RK4) in kit.py.`,
    "",
    expected ? `The plugin's answer for these settings: ${expected}${t.assessments[lesson.assessmentId]?.unit ? " " + t.assessments[lesson.assessmentId].unit : ""}.` : "",
    "",
  ].filter((line, i, all) => !(line === "" && all[i - 1] === "")).join("\n");
  return [
    { name: "sim.py", text: simPy },
    { name: "kit.py", text: kitPy },
    { name: "physics.py", text: physicsPy },
    { name: "maths.py", text: mathsPy },
    { name: "code.py", text: codePy },
    { name: "generic.py", text: genericPy },
    { name: "settings.json", text: JSON.stringify(spec, null, 2) + "\n" },
    { name: "requirements.txt", text: "matplotlib>=3.5\n" },
    { name: "README.md", text: readme },
  ];
}

/**
 * A lesson for the built-in library: the template's default settings and its first (or a named)
 * question. Built entirely here, so opening a simulation from the library calls no model at all.
 */
export function libraryLesson(t: SimTemplate, assessmentId = Object.keys(t.assessments)[0]): VisualLesson {
  const excerpt = `${t.title}: ${t.summary}`;
  const lesson: VisualLesson = {
    schemaVersion: 1, moduleId: t.id, moduleVersion: t.version, objective: t.teaches[0] ? t.teaches[0].charAt(0).toUpperCase() + t.teaches[0].slice(1) : t.title,
    sourceRefs: [{ path: `Study Tutor/simulations/${t.id}`, contentHash: contentHash(excerpt), excerpt }],
    settings: defaultSettings(t), assetIds: [], assessmentId, predictionQuestion: "", hint: "Change one setting at a time and watch what moves.",
  };
  lesson.predictionQuestion = simQuestion(lesson) ?? t.title;
  return lesson;
}
