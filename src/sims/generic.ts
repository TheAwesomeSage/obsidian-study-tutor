// The generic scene: a simulation described entirely as data, for ideas no built-in template
// covers. A blueprint names its settings (with limits), its state variables and the formulas for
// how they change, what to draw, what to graph and what to ask. The kit does the rest with the
// same RK4 integrator as the physics scenes, and the formulas go through the small arithmetic
// language in expr.ts, never through a code runner.
//
// Blueprints are written by a model on request (generate.ts) and checked here before anything is
// shown: structure, every formula, a dry run at the default settings and at sampled ones, an
// optional conserved quantity, and for each question an independent closed form that must agree
// with the simulation. A question without one that agrees is never marked. Pure, no DOM.

import type { Json, JsonObject } from "../visuals/contracts";
import { RESERVED, checkFormula, compile, type Env } from "./expr";
import { fmt, integrate, rk4, upwardCrossings, vec, type Scene, type Series, type Shape, type Vec2 } from "./physics";

export const GENERIC_ID = "sim-generic";
export const GENERIC_VERSION = "1.0.0";
/** Assessment ids a blueprint may use, and the one that only explores. */
export const GENERIC_ASSESSMENTS = ["a1", "a2", "a3"] as const;
export const EXPLORE = "explore";

export interface GenericParam { label: string; unit: string; min: number; max: number; default: number; control?: boolean }
export interface GenericObservable { label: string; unit: string; expr: string }
export type GenericShape =
  | { kind: "ball"; x: string; y: string; r?: number; label?: string; tone?: number }
  | { kind: "box"; x: string; y: string; w: number; h: number; label?: string; tone?: number }
  | { kind: "rod" | "spring" | "wall"; x1: string; y1: string; x2: string; y2: string }
  | { kind: "arrow"; x1: string; y1: string; x2: string; y2: string; label?: string; tone?: number }
  | { kind: "anchor"; x: string; y: string }
  /** The path a point has followed so far. */
  | { kind: "trace"; x: string; y: string; tone?: number }
  /** A fixed curve y = f(x) for x from `from` to `to`, written with the variable x. */
  | { kind: "curve"; y: string; from: string; to: string; tone?: number }
  | { kind: "axes" };
export type MeasureKind = "final" | "max" | "min" | "value-at" | "period" | "first-crossing";
export interface GenericAssessment {
  ask: string; unit: string; tolerance: number;
  measure: { kind: MeasureKind; of: string; at?: string };
  /** The same quantity from a formula in the settings alone, worked out independently of the run. */
  closedForm?: string;
}
export interface GenericBlueprint {
  title: string; section: "physics" | "maths"; teaches: string[]; summary: string; assumptions: string;
  params: Record<string, GenericParam>;
  /** State variables, each with its starting value as a formula in the settings. Empty for a sweep over t. */
  state: Record<string, { initial: string; unit: string }>;
  /** d(state)/dt for each state variable, in t, the settings and the state. */
  rates: Record<string, string>;
  /** How long the run lasts (or how far a sweep goes), as a formula in the settings. */
  duration: string;
  /** What the horizontal axis of the graph counts, when it is not time in seconds. */
  tLabel?: string;
  observables: Record<string, GenericObservable>;
  shapes: GenericShape[];
  /** A quantity that must stay constant (total energy, say), held to 1%. */
  conserved?: string;
  /** Stretch the picture to fill the stage, as for a graph. */
  fill?: boolean;
  assessments: Partial<Record<(typeof GENERIC_ASSESSMENTS)[number], GenericAssessment>>;
}

const NAME = /^[a-z][A-Za-z0-9]{0,11}$/;
const STEPS = 2000;
const KEEP = 400;
const LIMITS = { params: 8, state: 6, observables: 6, shapes: 14, text: 300 };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, max = LIMITS.text): v is string => typeof v === "string" && v.trim().length > 0 && v.length <= max;
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Structural problems with a blueprint and every formula in it. Empty when it is well formed. */
export function checkBlueprint(raw: unknown): string[] {
  const out: string[] = [];
  if (!isObj(raw)) return ["the blueprint must be an object"];
  const b = raw as Partial<GenericBlueprint> & Record<string, unknown>;
  for (const k of ["title", "summary", "assumptions"] as const) if (!str(b[k])) out.push(`${k}: short text is needed`);
  if (b.section !== "physics" && b.section !== "maths") out.push("section: physics or maths");
  if (!Array.isArray(b.teaches) || !b.teaches.length || b.teaches.length > 4 || !b.teaches.every((x) => str(x, 200))) out.push("teaches: one to four short lines");
  if (b.tLabel !== undefined && !str(b.tLabel, 60)) out.push("tLabel: short text");
  if (b.fill !== undefined && typeof b.fill !== "boolean") out.push("fill: true or false");
  const params = isObj(b.params) ? (b.params as Record<string, GenericParam>) : {};
  const state = isObj(b.state) ? (b.state as Record<string, { initial: string; unit: string }>) : {};
  if (!isObj(b.params) || !Object.keys(params).length || Object.keys(params).length > LIMITS.params) out.push(`params: one to ${LIMITS.params} settings`);
  if (!isObj(b.state) || Object.keys(state).length > LIMITS.state) out.push(`state: at most ${LIMITS.state} variables`);
  const seen = new Set<string>();
  for (const name of [...Object.keys(params), ...Object.keys(state)]) {
    if (!NAME.test(name) || RESERVED.has(name)) out.push(`"${name}": a name must be a short word starting with a lower-case letter, and not t, x, pi, e or a function`);
    if (seen.has(name)) out.push(`"${name}" is used twice`);
    seen.add(name);
  }
  for (const [k, p] of Object.entries(params)) {
    if (!isObj(p) || !str(p.label, 80) || typeof p.unit !== "string" || p.unit.length > 20 || !finite(p.min) || !finite(p.max) || !finite(p.default) || p.min >= p.max || p.default < p.min || p.default > p.max || (p.control !== undefined && typeof p.control !== "boolean")) out.push(`params.${k}: label, unit, min < max and a default between them`);
  }
  const paramNames = new Set(Object.keys(params));
  const all = new Set([...paramNames, ...Object.keys(state), "t"]);
  for (const [k, s] of Object.entries(state)) {
    if (!isObj(s) || typeof s.unit !== "string") { out.push(`state.${k}: initial and unit`); continue; }
    out.push(...checkFormula(s.initial, paramNames, `state.${k}.initial`));
  }
  const rates = isObj(b.rates) ? (b.rates as Record<string, string>) : {};
  if (!isObj(b.rates) || Object.keys(rates).sort().join() !== Object.keys(state).sort().join()) out.push("rates: one formula for each state variable, and no others");
  for (const [k, f] of Object.entries(rates)) out.push(...checkFormula(f, all, `rates.${k}`));
  out.push(...checkFormula(b.duration, paramNames, "duration"));
  const obs = isObj(b.observables) ? (b.observables as Record<string, GenericObservable>) : {};
  if (!isObj(b.observables) || !Object.keys(obs).length || Object.keys(obs).length > LIMITS.observables) out.push(`observables: one to ${LIMITS.observables}`);
  for (const [k, o] of Object.entries(obs)) {
    if (!NAME.test(k)) out.push(`observables.${k}: a short lower-case name`);
    if (!isObj(o) || !str(o.label, 80) || typeof o.unit !== "string") out.push(`observables.${k}: label, unit and expr`);
    else out.push(...checkFormula(o.expr, all, `observables.${k}.expr`));
  }
  if (!Array.isArray(b.shapes) || b.shapes.length > LIMITS.shapes) out.push(`shapes: at most ${LIMITS.shapes}`);
  else b.shapes.forEach((sh, i) => out.push(...checkShape(sh, all, paramNames, `shapes[${i}]`)));
  if (b.conserved !== undefined) out.push(...checkFormula(b.conserved, all, "conserved"));
  const asks = isObj(b.assessments) ? (b.assessments as Record<string, GenericAssessment>) : {};
  if (!isObj(b.assessments)) out.push("assessments: an object, which may be empty");
  for (const [k, a] of Object.entries(asks)) {
    if (!(GENERIC_ASSESSMENTS as readonly string[]).includes(k)) { out.push(`assessments.${k}: use a1, a2 or a3`); continue; }
    if (!isObj(a) || !str(a.ask, 400) || typeof a.unit !== "string" || !finite(a.tolerance) || a.tolerance < 0.005 || a.tolerance > 0.2) { out.push(`assessments.${k}: ask, unit and a tolerance from 0.005 to 0.2`); continue; }
    const m = a.measure;
    if (!isObj(m) || !["final", "max", "min", "value-at", "period", "first-crossing"].includes(m.kind as string) || !(String(m.of) in obs)) out.push(`assessments.${k}.measure: a kind and one of the observables`);
    else if (m.kind === "value-at") out.push(...checkFormula(m.at, paramNames, `assessments.${k}.measure.at`));
    if (a.closedForm !== undefined) out.push(...checkFormula(a.closedForm, paramNames, `assessments.${k}.closedForm`));
  }
  return out;
}

function checkShape(sh: unknown, all: Set<string>, params: Set<string>, where: string): string[] {
  if (!isObj(sh)) return [`${where}: a shape object`];
  const f = (k: string, names = all) => checkFormula(sh[k], names, `${where}.${k}`);
  const tone = sh.tone === undefined || (Number.isInteger(sh.tone) && (sh.tone as number) >= 0 && (sh.tone as number) <= 3) ? [] : [`${where}.tone: 0 to 3`];
  const label = sh.label === undefined || str(sh.label, 12) ? [] : [`${where}.label: at most 12 characters`];
  switch (sh.kind) {
    case "ball": return [...f("x"), ...f("y"), ...(sh.r === undefined || (finite(sh.r) && sh.r > 0) ? [] : [`${where}.r: positive`]), ...tone, ...label];
    case "box": return [...f("x"), ...f("y"), ...(finite(sh.w) && finite(sh.h) && sh.w > 0 && sh.h > 0 ? [] : [`${where}: w and h positive`]), ...tone, ...label];
    case "rod": case "spring": case "wall": case "arrow": return [...f("x1"), ...f("y1"), ...f("x2"), ...f("y2"), ...tone, ...label];
    case "anchor": return [...f("x"), ...f("y")];
    case "trace": return [...f("x"), ...f("y"), ...tone];
    case "curve": return [...f("y", new Set([...params, "x"])), ...f("from", params), ...f("to", params), ...tone];
    case "axes": return [];
  }
  return [`${where}.kind: not a shape the kit draws`];
}

/** A blueprint's settings: its parameters' values. */
export type GenericValues = Record<string, number>;

/** The blueprint and values a generic lesson's settings carry. */
export function readGeneric(settings: unknown): { bp: GenericBlueprint; values: GenericValues; show: string } | null {
  if (!isObj(settings) || !isObj(settings.blueprint)) return null;
  const bp = settings.blueprint as unknown as GenericBlueprint;
  const values: GenericValues = {};
  for (const k of Object.keys(isObj(bp.params) ? bp.params : {})) values[k] = settings[k] as number;
  return { bp, values, show: String(settings.show) };
}

export function genericDefaults(bp: GenericBlueprint): JsonObject {
  const out: JsonObject = { blueprint: bp as unknown as Json };
  for (const [k, p] of Object.entries(bp.params)) out[k] = p.default;
  out.show = Object.keys(bp.observables)[0];
  return out;
}

/** Problems with a set of values for a blueprint's parameters. */
export function checkValues(bp: GenericBlueprint, settings: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const [k, p] of Object.entries(bp.params)) {
    const v = settings[k];
    if (!finite(v) || v < p.min || v > p.max) out.push(`${k}: must be from ${p.min} to ${p.max}`);
  }
  for (const k of Object.keys(settings)) if (k !== "blueprint" && k !== "show" && !(k in bp.params)) out.push(`${k}: not a setting of this simulation`);
  if (!(String(settings.show) in bp.observables)) out.push("show: one of the observables");
  return out;
}

/** The run: sample times, and every variable's value at each. */
export interface GenericRun { t: number[]; envs: Env[]; series: Record<string, number[]> }

export function runGeneric(bp: GenericBlueprint, values: GenericValues): GenericRun {
  const env0: Env = { ...values };
  const duration = compile(bp.duration)(env0);
  if (!(duration > 0) || duration > 1e6) throw new Error("the duration must be a positive number of reasonable size");
  const names = Object.keys(bp.state);
  const envs: Env[] = [];
  const t: number[] = [];
  if (names.length) {
    const rates = names.map((k) => compile(bp.rates[k]));
    const y0 = names.map((k) => compile(bp.state[k].initial)(env0));
    const at = (tt: number, y: number[]): Env => { const e: Env = { ...values, t: tt }; names.forEach((k, i) => (e[k] = y[i])); return e; };
    const run = integrate((tt, y) => { const e = at(tt, y); return rates.map((r) => r(e)); }, y0, duration, duration / STEPS, STEPS / KEEP, rk4);
    run.t.forEach((tt, i) => { t.push(tt); envs.push(at(tt, run.y[i])); });
  } else {
    for (let i = 0; i <= KEEP; i++) { const tt = (duration * i) / KEEP; t.push(tt); envs.push({ ...values, t: tt }); }
  }
  const series: Record<string, number[]> = {};
  for (const [k, o] of Object.entries(bp.observables)) { const f = compile(o.expr); series[k] = envs.map(f); }
  return { t, envs, series };
}

/** A measured quantity from a run. NaN when the run does not show it (no oscillation, no crossing). */
export function measure(bp: GenericBlueprint, values: GenericValues, run: GenericRun, a: GenericAssessment): number {
  const s = run.series[a.measure.of] ?? [];
  switch (a.measure.kind) {
    case "final": return s[s.length - 1];
    case "max": return Math.max(...s);
    case "min": return Math.min(...s);
    case "value-at": {
      const at = compile(a.measure.at ?? "0")({ ...values });
      if (!(at >= run.t[0] && at <= run.t[run.t.length - 1])) return NaN;
      const i = Math.max(1, run.t.findIndex((tt) => tt >= at));
      const [t0, t1] = [run.t[i - 1], run.t[i]];
      return t1 === t0 ? s[i] : s[i - 1] + ((s[i] - s[i - 1]) * (at - t0)) / (t1 - t0);
    }
    case "period": {
      const mean = s.reduce((x, y) => x + y, 0) / s.length;
      const up = upwardCrossings(run.t, s.map((v) => v - mean));
      return up.length >= 3 ? (up[up.length - 1] - up[0]) / (up.length - 1) : NaN;
    }
    case "first-crossing": {
      for (let i = 1; i < s.length; i++) if ((s[i - 1] < 0 && s[i] >= 0) || (s[i - 1] > 0 && s[i] <= 0)) return run.t[i - 1] + ((run.t[i] - run.t[i - 1]) * -s[i - 1]) / (s[i] - s[i - 1]);
      return NaN;
    }
  }
}

const agrees = (a: number, b: number, tol: number) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= Math.max(tol * Math.abs(b), 1e-6);

/** Dry-run problems at these values: non-finite numbers, too short a run, a conserved quantity that drifts. */
export function dryRunGeneric(bp: GenericBlueprint, values: GenericValues): string[] {
  let run: GenericRun;
  try { run = runGeneric(bp, values); } catch (e) { return [`the run could not be made: ${(e as Error).message}`]; }
  const out: string[] = [];
  if (run.t.length < 2) out.push("the run is too short to show");
  for (const [k, s] of Object.entries(run.series)) if (!s.every(Number.isFinite)) out.push(`${k} is not finite somewhere in the run`);
  if (bp.conserved) {
    const c = run.envs.map(compile(bp.conserved));
    const ref = Math.max(...c.map(Math.abs), 1e-9);
    if (!c.every(Number.isFinite) || (Math.max(...c) - Math.min(...c)) / ref > 0.01) out.push("the quantity said to be conserved drifts by more than 1%");
  }
  if (!out.length) {
    try { genericScene(bp, values, Object.keys(bp.observables)[0]); } catch (e) { out.push(`the picture could not be drawn: ${(e as Error).message}`); }
  }
  return out;
}

/** Seeded points across the parameter ranges, for checking more than the defaults. */
export function samplePoints(bp: GenericBlueprint, n: number, seed = 1): GenericValues[] {
  let x = seed >>> 0;
  const rand = () => { x = (x + 0x6d2b79f5) >>> 0; let r = Math.imul(x ^ (x >>> 15), 1 | x); r ^= r + Math.imul(r ^ (r >>> 7), 61 | r); return ((r ^ (r >>> 14)) >>> 0) / 4294967296; };
  const pts: GenericValues[] = [];
  for (let i = 0; i < n; i++) {
    const v: GenericValues = {};
    // The middle half of each range: extremes are allowed to the learner, but a check should not hinge on them.
    for (const [k, p] of Object.entries(bp.params)) v[k] = p.min + (p.max - p.min) * (0.25 + 0.5 * rand());
    pts.push(v);
  }
  return pts;
}

export const defaultValues = (bp: GenericBlueprint): GenericValues => Object.fromEntries(Object.entries(bp.params).map(([k, p]) => [k, p.default]));

export interface BlueprintReport {
  /** Problems that stop the blueprint being used at all. */
  errors: string[];
  /** Questions whose closed form agreed with the simulation at the defaults and every sample. Only these may be marked. */
  checked: string[];
  /** Why each other question cannot be marked. */
  unchecked: Record<string, string>;
}

/**
 * Everything checked before a generated blueprint is saved: structure and formulas, a dry run at
 * the defaults and at sampled settings, and each question's closed form against the run.
 */
export function verifyBlueprint(raw: unknown, samples = 4): BlueprintReport {
  const errors = checkBlueprint(raw);
  const report: BlueprintReport = { errors, checked: [], unchecked: {} };
  if (errors.length) return report;
  const bp = raw as GenericBlueprint;
  const points = [defaultValues(bp), ...samplePoints(bp, samples)];
  for (const [i, v] of points.entries()) {
    const bad = dryRunGeneric(bp, v);
    if (bad.length) { errors.push(...bad.map((m) => (i === 0 ? `at the default settings, ${m}` : `at sampled settings ${JSON.stringify(v)}, ${m}`))); return report; }
  }
  for (const [id, a] of Object.entries(bp.assessments)) {
    if (!a) continue;
    if (!a.closedForm) { report.unchecked[id] = "no closed form to check it against"; continue; }
    const f = compile(a.closedForm);
    const miss = points.find((v) => !agrees(measure(bp, v, runGeneric(bp, v), a), f(v), Math.max(a.tolerance, 0.01)));
    if (miss) report.unchecked[id] = `the closed form and the simulation disagree at ${JSON.stringify(miss)}`;
    else report.checked.push(id);
  }
  return report;
}

/** Problems with a generic lesson: the blueprint, the values, a dry run, and for a marked question, its closed form at these values. */
export function validateGeneric(assessmentId: string, settings: unknown): string[] {
  const g = readGeneric(settings);
  if (!g) return ["settings: a generic simulation needs its blueprint"];
  const structural = checkBlueprint(g.bp);
  if (structural.length) return structural;
  const values = checkValues(g.bp, settings as Record<string, unknown>);
  if (values.length) return values;
  const run = dryRunGeneric(g.bp, g.values);
  if (run.length) return run;
  if (assessmentId === EXPLORE) return [];
  const a = g.bp.assessments[assessmentId as (typeof GENERIC_ASSESSMENTS)[number]];
  if (!a) return [`${assessmentId}: not a question of this simulation`];
  if (!a.closedForm) return [`${assessmentId}: a generated question needs a closed form before it can be marked`];
  const m = measure(g.bp, g.values, runGeneric(g.bp, g.values), a);
  return agrees(m, compile(a.closedForm)(g.values), Math.max(a.tolerance, 0.01)) ? [] : [`${assessmentId}: the simulation and the closed form disagree at these settings`];
}

/** The answer to a generic lesson's question: measured from the run, never taken from the model's formula. */
export function genericAnswer(assessmentId: string, settings: unknown): number {
  const g = readGeneric(settings);
  const a = g?.bp.assessments[assessmentId as (typeof GENERIC_ASSESSMENTS)[number]];
  if (!g || !a) throw new Error(`No answer for ${GENERIC_ID}/${assessmentId}`);
  return measure(g.bp, g.values, runGeneric(g.bp, g.values), a);
}

/** The scene the player draws, in the same form as the physics scenes. */
export function genericScene(bp: GenericBlueprint, values: GenericValues, show?: string): Scene {
  const run = runGeneric(bp, values);
  const n = run.t.length;
  const drawn = bp.shapes.map((sh) => compileShape(sh, values));
  const base = (i: number): Shape[] => drawn.flatMap((d) => d(run.envs, i));
  // The camera fits everything drawn over the run, with a margin.
  const xs: number[] = [], ys: number[] = [];
  for (let i = 0; i < n; i += Math.max(1, Math.floor(n / 60))) for (const sh of base(i)) points(sh).forEach((p) => { if (Number.isFinite(p.x) && Number.isFinite(p.y)) { xs.push(p.x); ys.push(p.y); } });
  for (const sh of base(n - 1)) points(sh).forEach((p) => { if (Number.isFinite(p.x) && Number.isFinite(p.y)) { xs.push(p.x); ys.push(p.y); } });
  if (!xs.length) { xs.push(-1, 1); ys.push(-1, 1); }
  let [l, r, b, top] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  if (r - l < 1e-6) { l -= 1; r += 1; }
  if (top - b < 1e-6) { b -= 1; top += 1; }
  const mx = (r - l) * 0.1, my = (top - b) * 0.1;
  const axes: Shape[] = bp.shapes.some((sh) => sh.kind === "axes") ? [{ kind: "axes", x: [l, r], y: [b, top] }] : [];
  const frame = (i: number): Shape[] => [...axes, ...base(i)];
  const series: Record<string, Series[]> = {};
  Object.entries(bp.observables).forEach(([k, o], j) => (series[k] = [{ name: o.label, unit: o.unit, values: run.series[k], tone: j % 4 }]));
  void show;
  return {
    t: run.t,
    view: [l - mx, b - my, r + mx, top + my],
    frame,
    series,
    readouts: (i) => Object.entries(bp.observables).map(([k, o]) => [o.label, fmt(run.series[k][i], o.unit)] as [string, string]),
    assumptions: `${bp.assumptions} Generated from a description and checked by the plugin's own code.`,
    ...(bp.tLabel ? { tLabel: bp.tLabel } : {}),
    ...(bp.fill ? { fill: true } : {}),
  };
}

function points(sh: Shape): Vec2[] {
  switch (sh.kind) {
    case "ball": case "box": case "anchor": case "text": return [sh.at];
    case "spring": case "rod": case "wall": case "arrow": case "rect": return [sh.from, sh.to];
    case "path": case "polygon": return sh.points;
    case "axes": return [vec(sh.x[0], sh.y[0]), vec(sh.x[1], sh.y[1])];
  }
}

/** One blueprint shape as a function from the run and a frame to the kit's shapes. */
function compileShape(sh: GenericShape, values: GenericValues): (envs: Env[], i: number) => Shape[] {
  const c = (src: string) => compile(src);
  const tone = (t?: number) => t ?? 0;
  switch (sh.kind) {
    case "ball": { const [x, y] = [c(sh.x), c(sh.y)]; return (e, i) => [{ kind: "ball", at: vec(x(e[i]), y(e[i])), r: sh.r ?? 0.1, tone: tone(sh.tone), ...(sh.label ? { label: sh.label } : {}) }]; }
    case "box": { const [x, y] = [c(sh.x), c(sh.y)]; return (e, i) => [{ kind: "box", at: vec(x(e[i]), y(e[i])), w: sh.w, h: sh.h, tone: tone(sh.tone), ...(sh.label ? { label: sh.label } : {}) }]; }
    case "rod": case "spring": case "wall": { const [x1, y1, x2, y2] = [c(sh.x1), c(sh.y1), c(sh.x2), c(sh.y2)]; return (e, i) => [{ kind: sh.kind, from: vec(x1(e[i]), y1(e[i])), to: vec(x2(e[i]), y2(e[i])) }]; }
    case "arrow": { const [x1, y1, x2, y2] = [c(sh.x1), c(sh.y1), c(sh.x2), c(sh.y2)]; return (e, i) => [{ kind: "arrow", from: vec(x1(e[i]), y1(e[i])), to: vec(x2(e[i]), y2(e[i])), label: sh.label ?? "", tone: tone(sh.tone) }]; }
    case "anchor": { const [x, y] = [c(sh.x), c(sh.y)]; return (e, i) => [{ kind: "anchor", at: vec(x(e[i]), y(e[i])) }]; }
    case "trace": {
      const [x, y] = [c(sh.x), c(sh.y)];
      let pts: Vec2[] | null = null;
      return (e, i) => { pts ??= e.map((en) => vec(x(en), y(en))); return [{ kind: "path", points: pts.slice(0, i + 1), tone: tone(sh.tone) }]; };
    }
    case "curve": {
      const y = c(sh.y), lo = c(sh.from)({ ...values }), hi = c(sh.to)({ ...values });
      const pts: Vec2[] = [];
      for (let j = 0; j <= 120; j++) { const xv = lo + ((hi - lo) * j) / 120; const yv = y({ ...values, x: xv }); if (Number.isFinite(yv)) pts.push(vec(xv, yv)); }
      return () => [{ kind: "path", points: pts, tone: tone(sh.tone) }];
    }
    case "axes": return () => [];
  }
}
