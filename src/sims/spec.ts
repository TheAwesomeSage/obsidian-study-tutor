// Scene specs: a template id plus the settings a model chose. This file checks a spec before
// anything is shown (schema, then sense, then a dry run of the kit), computes each assessment's
// answer with the kit's own code, and marks a learner's answer against it. Pure, no DOM.

import type { Json, JsonObject, ValidationError, VisualLesson } from "../visuals/contracts";
import { validateJson } from "../jsonschema";
import { settingsSchema, simTemplate, type Edge, type SimTemplate } from "./template";
import { collisionResult, collisionScene, dragScene, escapeSpeed, oscillatorPeriod, oscillatorScene, orbitPeriod, orbitScene, pendulumPeriod, pendulumScene, rangeNoDrag, terminalSpeed, type CollisionSettings, type DragSettings, type OrbitSettings, type OscillatorSettings, type PendulumSettings, type Scene } from "./physics";
import { graphNodes, traceGraph, traceList, traceRecursion, type GraphSettings, type ListSettings, type RecursionSettings } from "./code";

type Lesson = Pick<VisualLesson, "moduleId" | "assessmentId" | "settings">;

/** The physics scene for valid physics settings. */
export function physicsScene(moduleId: string, settings: JsonObject): Scene {
  const s = settings as unknown;
  switch (moduleId) {
    case "sim-oscillator": return oscillatorScene(s as OscillatorSettings);
    case "sim-pendulum": return pendulumScene(s as PendulumSettings);
    case "sim-collisions": return collisionScene(s as CollisionSettings);
    case "sim-orbit": return orbitScene(s as OrbitSettings);
    case "sim-projectile-drag": return dragScene(s as DragSettings);
  }
  throw new Error(`No physics scene for ${moduleId}`);
}

/** Every number in a scene must be finite, and the energy of an undamped, undriven system must hold steady. */
function dryRun(t: SimTemplate, settings: JsonObject): string[] {
  const out: string[] = [];
  if (t.kit !== "physics") return out;
  let scene: Scene;
  try { scene = physicsScene(t.id, settings); } catch (e) { return [`the scene could not be built: ${(e as Error).message}`]; }
  if (scene.t.length < 2) out.push("the run is too short to show");
  for (const [name, list] of Object.entries(scene.series)) for (const s of list) if (!s.values.every(Number.isFinite)) out.push(`${name} is not finite somewhere in the run`);
  const total = scene.series.energy?.find((s) => s.name === "Total")?.values;
  const conservative = (t.id === "sim-oscillator" && settings.damping === 0 && settings.driveAmp === 0) || (t.id === "sim-pendulum" && settings.damping === 0) || t.id === "sim-orbit";
  if (conservative && total) {
    const ref = Math.max(...total.map(Math.abs), 1e-9), drift = Math.max(...total) - Math.min(...total);
    if (drift / ref > 0.01) out.push("energy drifts by more than 1% where it should be conserved, so the run is not trustworthy at these settings");
  }
  return out;
}

const edgeKey = (e: Edge) => [e.from, e.to].sort().join("-");

/** Sense checks that a schema cannot express. */
function senseChecks(t: SimTemplate, assessmentId: string, settings: JsonObject): string[] {
  const out: string[] = [];
  const s = settings as unknown;
  switch (t.id) {
    case "sim-collisions": {
      const c = s as CollisionSettings;
      if (c.u1 <= c.u2) out.push("cart A must move towards cart B faster than B moves away (u1 > u2), or they never collide");
      break;
    }
    case "sim-orbit": {
      const o = s as OrbitSettings;
      if (assessmentId === "period" && !Number.isFinite(orbitPeriod(o))) out.push("the orbit is unbound (v0 at or above escape speed), so it has no period");
      if (Number.isFinite(orbitPeriod(o)) && o.v0 < 0.2 * Math.sqrt(o.gm / o.r0)) out.push("v0 is so low that the body falls almost straight into the central mass");
      break;
    }
    case "sim-pendulum":
      if (assessmentId === "period" && !Number.isFinite(pendulumPeriod(s as PendulumSettings))) out.push("the damping is so heavy that the pendulum does not complete two swings");
      break;
    case "sim-projectile-drag":
      if (assessmentId === "terminal-speed" && (s as DragSettings).drag === 0) out.push("terminal speed needs a drag coefficient above 0");
      break;
    case "sim-recursion": {
      const r = s as RecursionSettings;
      if (r.function === "power" && r.base < 2) out.push("power needs a base of at least 2 to show anything");
      break;
    }
    case "sim-linked-list": {
      const l = s as ListSettings;
      if (l.operation === "insert-at" && l.index > l.values.length) out.push(`insert-at index must be at most the list length (${l.values.length})`);
      if (l.values.length + 1 > 9) out.push("the list is too long");
      break;
    }
    case "sim-graph-search": {
      const g = s as GraphSettings;
      const names = graphNodes(g);
      const seen = new Set<string>();
      g.edges.forEach((e, i) => {
        if (!names.includes(e.from) || !names.includes(e.to)) out.push(`edges[${i}] names a node outside ${names[0]}-${names[names.length - 1]}`);
        if (e.from === e.to) out.push(`edges[${i}] joins a node to itself`);
        if (seen.has(edgeKey(e))) out.push(`edges[${i}] repeats an edge`);
        seen.add(edgeKey(e));
      });
      if (!names.includes(g.start)) out.push("start must be one of the nodes in use");
      if (!names.includes(g.target)) out.push("target must be one of the nodes in use");
      if (!out.length) {
        const trace = traceGraph(g);
        if (trace.order.length < Math.min(3, names.length)) out.push("the start reaches fewer than 3 nodes");
        if (assessmentId === "distance") {
          if (g.algorithm === "dfs") out.push("depth-first search does not find shortest distances; ask for visit-order instead");
          else if (!(g.target in trace.dist)) out.push("the target cannot be reached from the start");
          else if (g.target === g.start) out.push("the target must differ from the start");
        }
      }
      break;
    }
  }
  return out;
}

/** Every problem with a lesson's settings, as validation errors under "settings". */
export function validateSimSettings(moduleId: string, assessmentId: string, settings: unknown): ValidationError[] {
  const t = simTemplate(moduleId);
  if (!t) return [{ path: "moduleId", message: "Unknown simulation template" }];
  const schemaErrors = validateJson(settings, settingsSchema(t), "settings");
  if (schemaErrors.length) return schemaErrors.map((e) => { const i = e.indexOf(": "); return { path: e.slice(0, i), message: e.slice(i + 2) }; });
  const s = settings as JsonObject;
  return [...senseChecks(t, assessmentId, s), ...dryRun(t, s)].map((message) => ({ path: "settings", message }));
}

/** The answer to a valid lesson's assessment, computed by the kit. */
export function simAnswer(lesson: Lesson): Json {
  const s = lesson.settings as unknown;
  switch (`${lesson.moduleId}/${lesson.assessmentId}`) {
    case "sim-oscillator/period": return oscillatorPeriod(s as OscillatorSettings);
    case "sim-oscillator/natural-frequency": { const o = s as OscillatorSettings; return Math.sqrt(o.k / o.mass); }
    case "sim-pendulum/period": return pendulumPeriod(s as PendulumSettings);
    case "sim-collisions/v1-after": return collisionResult(s as CollisionSettings).v1;
    case "sim-collisions/v2-after": return collisionResult(s as CollisionSettings).v2;
    case "sim-orbit/period": return orbitPeriod(s as OrbitSettings);
    case "sim-orbit/escape-speed": return escapeSpeed(s as OrbitSettings);
    case "sim-projectile-drag/range-no-drag": return rangeNoDrag(s as DragSettings);
    case "sim-projectile-drag/terminal-speed": return terminalSpeed(s as DragSettings);
    case "sim-recursion/result": return traceRecursion(s as RecursionSettings).result;
    case "sim-recursion/calls": return traceRecursion(s as RecursionSettings).calls;
    case "sim-recursion/max-depth": return traceRecursion(s as RecursionSettings).maxDepth;
    case "sim-linked-list/final-list": return traceList(s as ListSettings).final;
    case "sim-graph-search/visit-order": return traceGraph(s as GraphSettings).order;
    case "sim-graph-search/distance": { const g = s as GraphSettings; return traceGraph(g).dist[g.target]; }
  }
  throw new Error(`No answer for ${lesson.moduleId}/${lesson.assessmentId}`);
}

/** Whether a learner's answer matches: numbers within the assessment's relative tolerance, lists exactly. */
export function simMatches(lesson: Lesson, answer: Json): boolean {
  const expected = simAnswer(lesson);
  const tol = simTemplate(lesson.moduleId)?.assessments[lesson.assessmentId]?.tolerance ?? 0;
  if (typeof expected === "number") return typeof answer === "number" && Number.isFinite(answer) && Math.abs(answer - expected) <= Math.max(tol * Math.abs(expected), 1e-9);
  const norm = (v: Json): Json => (Array.isArray(v) ? v.map((x) => (typeof x === "string" ? x.trim().toUpperCase() : x)) : v);
  return JSON.stringify(norm(expected)) === JSON.stringify(norm(answer));
}

/** The template's question for a lesson, with its settings filled in. */
export function simQuestion(lesson: Lesson): string | null {
  const ask = simTemplate(lesson.moduleId)?.assessments[lesson.assessmentId]?.ask;
  if (!ask) return null;
  const s = lesson.settings;
  return ask.replace(/\{(\w+)\}/g, (all, k: string) => (k in s ? (Array.isArray(s[k]) ? (s[k] as Json[]).join(", ") : String(s[k])) : all));
}
