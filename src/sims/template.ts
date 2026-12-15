// Simulation templates, in three sections (physics, maths, code tracing): data files that say which kit a simulation uses, which settings a model
// may choose and within what limits, what it can graph, and what it can ask. A model fills in a
// template's settings (a scene spec); it never writes code. The answers are always computed by
// the kits' own code (src/sims/spec.ts). Pure, no DOM.

import type { JsonObject, ModuleDescriptor } from "../visuals/contracts";
import { EXPLORE, GENERIC_ID, GENERIC_VERSION, readGeneric } from "./generic";
import bstTemplate from "./templates/bst.json";
import chargesTemplate from "./templates/charges.json";
import collisionsTemplate from "./templates/collisions.json";
import diceTemplate from "./templates/dice.json";
import dpTemplate from "./templates/dp.json";
import graphSearchTemplate from "./templates/graph-search.json";
import hashTableTemplate from "./templates/hash-table.json";
import inclineTemplate from "./templates/incline.json";
import linkedListTemplate from "./templates/linked-list.json";
import matrixTemplate from "./templates/matrix.json";
import newtonTemplate from "./templates/newton.json";
import orbitTemplate from "./templates/orbit.json";
import oscillatorTemplate from "./templates/oscillator.json";
import pendulumTemplate from "./templates/pendulum.json";
import projectileDragTemplate from "./templates/projectile-drag.json";
import rcCircuitTemplate from "./templates/rc-circuit.json";
import recursionTemplate from "./templates/recursion.json";
import riemannTemplate from "./templates/riemann.json";
import sortingTemplate from "./templates/sorting.json";
import taylorTemplate from "./templates/taylor.json";
import wavesTemplate from "./templates/waves.json";

export type ParamDef =
  | { type: "number" | "integer"; unit: string; min: number; max: number; default: number; label: string; control?: boolean }
  | { type: "enum"; values: string[]; default: string; label: string; control?: boolean }
  | { type: "intArray"; min: number; max: number; minItems: number; maxItems: number; default: number[]; label: string; control?: boolean }
  | { type: "edges"; minItems: number; maxItems: number; default: Edge[]; label: string; control?: boolean }
  | { type: "word"; minLength: number; maxLength: number; default: string; label: string; control?: boolean };
export type SimSection = "physics" | "maths" | "code";
export const SECTION_TITLES: Record<SimSection, string> = { physics: "Physics", maths: "Maths", code: "Code tracing" };
export interface Edge { from: string; to: string; weight: number }
export interface AssessmentDef { ask: string; unit: string; tolerance: number }
export interface SimTemplate {
  id: string; version: string; kit: "physics" | "maths" | "code"; section: SimSection; title: string; teaches: string[]; summary: string;
  params: Record<string, ParamDef>; observables: string[]; assessments: Record<string, AssessmentDef>; export: string[];
}

export const NODE_IDS = ["A", "B", "C", "D", "E", "F", "G", "H"];

export const SIM_TEMPLATES: SimTemplate[] = [oscillatorTemplate, pendulumTemplate, collisionsTemplate, orbitTemplate, projectileDragTemplate, inclineTemplate, rcCircuitTemplate, wavesTemplate, chargesTemplate, riemannTemplate, newtonTemplate, taylorTemplate, matrixTemplate, diceTemplate, recursionTemplate, linkedListTemplate, graphSearchTemplate, sortingTemplate, bstTemplate, hashTableTemplate, dpTemplate] as SimTemplate[];
const byId = new Map(SIM_TEMPLATES.map((t) => [t.id, t]));
/**
 * A simulation's template. A generated simulation (generic.ts) carries its blueprint in its
 * settings, so its template is read from them; built-in ones are looked up by id.
 */
export const simTemplate = (id: string, settings?: unknown): SimTemplate | undefined => (id === GENERIC_ID ? genericTemplate(settings) : byId.get(id));
export const isSimModule = (id: string): boolean => id === GENERIC_ID || byId.has(id);

/** The template view of a generated blueprint: its settings as sliders, its observables, and the questions that may be marked. */
function genericTemplate(settings: unknown): SimTemplate | undefined {
  const g = readGeneric(settings);
  if (!g || typeof g.bp.params !== "object" || !g.bp.params) return undefined;
  const params: Record<string, ParamDef> = {};
  for (const [k, p] of Object.entries(g.bp.params)) params[k] = { type: "number", unit: p.unit, min: p.min, max: p.max, default: p.default, label: p.label, control: p.control !== false };
  const assessments: Record<string, AssessmentDef> = { [EXPLORE]: { ask: "Explore: change one setting at a time and say what changes and why.", unit: "", tolerance: 0 } };
  for (const [k, a] of Object.entries(g.bp.assessments ?? {})) if (a?.closedForm) assessments[k] = { ask: a.ask, unit: a.unit, tolerance: a.tolerance };
  return {
    id: GENERIC_ID, version: GENERIC_VERSION, kit: g.bp.section === "maths" ? "maths" : "physics", section: g.bp.section === "maths" ? "maths" : "physics",
    title: g.bp.title, teaches: g.bp.teaches ?? [], summary: g.bp.summary, params, observables: Object.keys(g.bp.observables ?? {}), assessments, export: ["python"],
  };
}

/** The JSON Schema for one parameter: the limits a model is held to while it writes and when it is checked. */
function paramSchema(p: ParamDef): JsonObject {
  const describe = (extra: string) => `${p.label}${extra}`;
  switch (p.type) {
    case "number":
    case "integer":
      return { type: p.type, minimum: p.min, maximum: p.max, description: describe(p.unit ? ` in ${p.unit}` : "") };
    case "enum":
      return { enum: p.values, description: describe("") };
    case "intArray":
      return { type: "array", items: { type: "integer", minimum: p.min, maximum: p.max }, minItems: p.minItems, maxItems: p.maxItems, description: describe("") };
    case "word":
      return { type: "string", pattern: "^[A-Z]+$", minLength: p.minLength, maxLength: p.maxLength, description: describe(", uppercase letters only") };
    case "edges":
      return {
        type: "array", minItems: p.minItems, maxItems: p.maxItems, description: describe(": undirected, between the node names in use, each with a positive integer weight"),
        items: { type: "object", additionalProperties: false, required: ["from", "to", "weight"], properties: { from: { enum: NODE_IDS }, to: { enum: NODE_IDS }, weight: { type: "integer", minimum: 1, maximum: 99 } } },
      };
  }
}

/** The settings schema: every parameter plus the observable to graph. All are required. */
export function settingsSchema(t: SimTemplate): JsonObject {
  const properties: JsonObject = {};
  for (const [k, p] of Object.entries(t.params)) properties[k] = paramSchema(p);
  properties.show = { enum: t.observables, description: "What to graph or show alongside the animation" };
  return { type: "object", additionalProperties: false, required: Object.keys(properties), properties };
}

/** Default settings: a valid starting scene for every template. */
export function defaultSettings(t: SimTemplate): JsonObject {
  const out: JsonObject = {};
  for (const [k, p] of Object.entries(t.params)) out[k] = JSON.parse(JSON.stringify(p.default));
  out.show = t.observables[0];
  return out;
}

/** Parameters the learner may move in the player. */
export const controlsOf = (t: SimTemplate): string[] => Object.entries(t.params).filter(([, p]) => p.control).map(([k]) => k);

export function simDescriptor(t: SimTemplate): ModuleDescriptor {
  const questionTemplates: Record<string, string> = {};
  for (const [id, a] of Object.entries(t.assessments)) questionTemplates[id] = a.ask;
  return {
    id: t.id, version: t.version, kinds: ["simulation"], assetTags: [], assessmentIds: Object.keys(t.assessments),
    supportedObjectives: [...t.teaches], summary: t.summary, settingsSchema: settingsSchema(t), questionTemplates,
    outputTokens: t.kit === "code" && "edges" in t.params ? 700 : 400,
  };
}
export const SIM_DESCRIPTORS: ModuleDescriptor[] = SIM_TEMPLATES.map(simDescriptor);
