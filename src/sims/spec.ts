// Scene specs: a template id plus the settings a model chose. This file checks a spec before
// anything is shown (schema, then sense, then a dry run of the kit), computes each assessment's
// answer with the kit's own code, and marks a learner's answer against it. Pure, no DOM.

import type { Json, JsonObject, ValidationError, VisualLesson } from "../visuals/contracts";
import { validateJson } from "../jsonschema";
import { settingsSchema, simTemplate, type Edge, type SimTemplate } from "./template";
import { chargeScene, fieldAt, forceBetween, inclineAcceleration, inclineScene, rcScene, rcTau, rcVoltage, waveScene, waveSpeed, type ChargeSettings, type InclineSettings, type RcSettings, type WaveSettings } from "./physics";
import { determinant, diceProbability, diceScene, exactIntegral, matrixScene, newtonIterates, newtonRoot, newtonScene, riemannScene, riemannSum, taylorScene, taylorValue, type DiceSettings, type MatrixSettings, type NewtonSettings, type RiemannSettings, type TaylorSettings } from "./maths";
import { collisionResult, collisionScene, dragScene, escapeSpeed, oscillatorPeriod, oscillatorScene, orbitPeriod, orbitScene, pendulumPeriod, pendulumScene, rangeNoDrag, terminalSpeed, type CollisionSettings, type DragSettings, type OrbitSettings, type OscillatorSettings, type PendulumSettings, type Scene } from "./physics";
import { EXPLORE, GENERIC_ID, genericAnswer, genericScene, readGeneric, validateGeneric } from "./generic";
import { graphNodes, traceBst, traceDp, traceGraph, traceHash, traceList, traceRecursion, traceSort, type BstSettings, type DpSettings, type GraphSettings, type HashSettings, type ListSettings, type RecursionSettings, type SortSettings } from "./code";

type Lesson = Pick<VisualLesson, "moduleId" | "assessmentId" | "settings">;

/** The scene for valid physics or maths settings. */
export function physicsScene(moduleId: string, settings: JsonObject): Scene {
  const s = settings as unknown;
  if (moduleId === GENERIC_ID) {
    const g = readGeneric(settings);
    if (!g) throw new Error("A generated simulation needs its blueprint");
    return genericScene(g.bp, g.values, g.show);
  }
  switch (moduleId) {
    case "sim-oscillator": return oscillatorScene(s as OscillatorSettings);
    case "sim-pendulum": return pendulumScene(s as PendulumSettings);
    case "sim-collisions": return collisionScene(s as CollisionSettings);
    case "sim-orbit": return orbitScene(s as OrbitSettings);
    case "sim-projectile-drag": return dragScene(s as DragSettings);
    case "sim-rc-circuit": return rcScene(s as RcSettings);
    case "sim-waves": return waveScene(s as WaveSettings);
    case "sim-charges": return chargeScene(s as ChargeSettings);
    case "sim-incline": return inclineScene(s as InclineSettings);
    case "sim-riemann": return riemannScene(s as RiemannSettings);
    case "sim-newton": return newtonScene(s as NewtonSettings);
    case "sim-taylor": return taylorScene(s as TaylorSettings);
    case "sim-matrix": return matrixScene(s as MatrixSettings);
    case "sim-dice": return diceScene(s as DiceSettings);
  }
  throw new Error(`No physics scene for ${moduleId}`);
}

/** Every number in a scene must be finite, and the energy of an undamped, undriven system must hold steady. */
function dryRun(t: SimTemplate, settings: JsonObject): string[] {
  const out: string[] = [];
  if (t.kit === "code") return out;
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
    case "sim-waves": {
      const w = s as WaveSettings;
      if (w.probe > 2 * w.wavelength) out.push("the probe must lie on the string shown, within two wavelengths of the start");
      if (assessmentId === "node-spacing" && (w.direction2 !== "opposite" || w.amplitude1 !== w.amplitude2 || w.amplitude1 === 0)) out.push("nodes need two equal waves travelling in opposite directions");
      break;
    }
    case "sim-charges": {
      const c = s as ChargeSettings;
      if (c.q1 === 0 || c.q2 === 0) out.push("both charges must be non-zero");
      break;
    }
    case "sim-incline": {
      const c = s as InclineSettings;
      if (c.muKinetic > c.muStatic) out.push("kinetic friction cannot exceed static friction");
      break;
    }
    case "sim-riemann": {
      const r = s as RiemannSettings;
      if (r.a >= r.b) out.push("the lower limit a must be below the upper limit b");
      if (r.function === "1/x" && r.a <= 0 && r.b >= 0) out.push("1/x is undefined at 0, so [a, b] must not contain 0");
      if (r.function === "sqrt(x)" && r.a < 0) out.push("sqrt(x) needs a ≥ 0");
      break;
    }
    case "sim-newton": {
      const n = s as NewtonSettings, xs = newtonIterates(n);
      if (xs.length < n.iterations + 1 || !xs.every((x) => Number.isFinite(x) && Math.abs(x) < 1e6)) out.push("the iteration breaks down from this x0 (a flat tangent or runaway values); choose another starting guess");
      else if (assessmentId === "root" && !Number.isFinite(newtonRoot(n))) out.push("Newton's method does not settle on a root from this x0");
      break;
    }
    case "sim-taylor":
      if ((s as TaylorSettings).function === "ln(1+x)" && (s as TaylorSettings).x <= -1) out.push("ln(1+x) needs x > -1");
      break;
    case "sim-dice": {
      const d = s as DiceSettings;
      if (d.target < d.dice || d.target > d.dice * d.sides) out.push(`the target must be a possible sum, ${d.dice} to ${d.dice * d.sides}`);
      break;
    }
    case "sim-sorting":
      if (assessmentId === "swaps" && (s as SortSettings).algorithm === "merge") out.push("merge sort writes values rather than swapping them; ask for comparisons instead");
      break;
    case "sim-bst":
      if (new Set((s as BstSettings).keys).size !== (s as BstSettings).keys.length) out.push("keys must be distinct");
      break;
    case "sim-hash-table": {
      const h = s as HashSettings;
      if (new Set(h.keys).size !== h.keys.length) out.push("keys must be distinct");
      if (h.method === "linear-probing" && h.keys.length > h.size) out.push("linear probing needs at least as many slots as keys");
      break;
    }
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
  // A generated simulation: its blueprint, its values, a dry run, and a marked question's closed form.
  if (moduleId === GENERIC_ID) return validateGeneric(assessmentId, settings).map((message) => ({ path: "settings", message }));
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
  if (lesson.moduleId === GENERIC_ID) return genericAnswer(lesson.assessmentId, lesson.settings);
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
    case "sim-rc-circuit/time-constant": return rcTau(s as RcSettings);
    case "sim-rc-circuit/voltage-at-tau": return rcVoltage(s as RcSettings, rcTau(s as RcSettings));
    case "sim-waves/wave-speed": return waveSpeed(s as WaveSettings);
    case "sim-waves/node-spacing": return (s as WaveSettings).wavelength / 2;
    case "sim-charges/force-between": return forceBetween(s as ChargeSettings);
    case "sim-charges/field-at-midpoint": { const E = fieldAt(s as ChargeSettings, { x: 0, y: 0 }); return Math.hypot(E.x, E.y); }
    case "sim-incline/acceleration": return inclineAcceleration(s as InclineSettings);
    case "sim-riemann/sum": return riemannSum(s as RiemannSettings, (s as RiemannSettings).n);
    case "sim-riemann/exact-integral": return exactIntegral(s as RiemannSettings);
    case "sim-newton/x1": return newtonIterates(s as NewtonSettings, 1)[1];
    case "sim-newton/root": return newtonRoot(s as NewtonSettings);
    case "sim-taylor/approximation": { const t = s as TaylorSettings; return taylorValue(t.function, t.degree, t.x); }
    case "sim-matrix/determinant": return determinant(s as MatrixSettings);
    case "sim-dice/probability": return diceProbability(s as DiceSettings);
    case "sim-dice/expected-sum": { const d = s as DiceSettings; return (d.dice * (d.sides + 1)) / 2; }
    case "sim-sorting/comparisons": return traceSort(s as SortSettings).comparisons;
    case "sim-sorting/swaps": return traceSort(s as SortSettings).swaps;
    case "sim-bst/traversal": return traceBst(s as BstSettings).order;
    case "sim-bst/height": return traceBst(s as BstSettings).height;
    case "sim-hash-table/slot-of-last": { const h = s as HashSettings; return traceHash(h).slotOf[h.keys[h.keys.length - 1]]; }
    case "sim-hash-table/collisions": return traceHash(s as HashSettings).collisions;
    case "sim-dp/answer": return traceDp(s as DpSettings).answer;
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
  if (lesson.moduleId === GENERIC_ID && lesson.assessmentId === EXPLORE) return false;
  const expected = simAnswer(lesson);
  const tol = simTemplate(lesson.moduleId, lesson.settings)?.assessments[lesson.assessmentId]?.tolerance ?? 0;
  if (typeof expected === "number") return typeof answer === "number" && Number.isFinite(answer) && Math.abs(answer - expected) <= Math.max(tol * Math.abs(expected), 1e-9);
  const norm = (v: Json): Json => (Array.isArray(v) ? v.map((x) => (typeof x === "string" ? x.trim().toUpperCase() : x)) : v);
  return JSON.stringify(norm(expected)) === JSON.stringify(norm(answer));
}

/** The template's question for a lesson, with its settings filled in. */
export function simQuestion(lesson: Lesson): string | null {
  const ask = simTemplate(lesson.moduleId, lesson.settings)?.assessments[lesson.assessmentId]?.ask;
  if (!ask) return null;
  const s = lesson.settings;
  return ask.replace(/\{(\w+)\}/g, (all, k: string) => (k in s ? (Array.isArray(s[k]) ? (s[k] as Json[]).join(", ") : String(s[k])) : all));
}
