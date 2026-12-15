// Simulations generated on request: the arithmetic language, the generic scene, its checks, the
// registry and player contract, the Python export, and the engine's generate-save-reuse path.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkFormula, compile, parseExpr } from "../src/sims/expr";
import { EXPLORE, GENERIC_ID, GENERIC_VERSION, checkBlueprint, genericAnswer, genericDefaults, genericScene, verifyBlueprint, type GenericBlueprint } from "../src/sims/generic";
import { EXAMPLE_BLUEPRINT, findReusable, readGeneration, type GeneratedSim } from "../src/sims/generate";
import { simTemplate } from "../src/sims/template";
import { assessLesson, validateLesson } from "../src/visuals/registry";
import * as registry from "../src/visuals/registry";
import { adaptRegistry } from "../src/visualcontract";
import { contentHash } from "../src/formats";
import * as F from "../src/formats";
import type { VisualLesson } from "../src/visuals/contracts";
import { Engine } from "../src/engine";
import { Store } from "../src/store";
import { MemFS } from "./memfs";

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

/** A sweep with no state: exponential decay, asked for the amount left after one half-life. */
const DECAY: GenericBlueprint = {
  title: "Radioactive decay", section: "physics", teaches: ["Half-life: the amount halves in equal times"], summary: "an exponentially decaying amount", assumptions: "A large number of nuclei, each decaying independently.",
  params: { n0: { label: "Starting amount", unit: "g", min: 1, max: 100, default: 40, control: true }, lam: { label: "Decay constant", unit: "1/s", min: 0.05, max: 2, default: 0.3, control: true } },
  state: {}, rates: {}, duration: "5/lam",
  observables: { amount: { label: "Amount left", unit: "g", expr: "n0*exp(-lam*t)" } },
  shapes: [{ kind: "axes" }, { kind: "trace", x: "t", y: "n0*exp(-lam*t)", tone: 1 }], fill: true,
  assessments: { a1: { ask: "How much is left after one half-life?", unit: "g", tolerance: 0.02, measure: { kind: "value-at", of: "amount", at: "log(2)/lam" }, closedForm: "n0/2" } },
};

const lessonOf = (bp: GenericBlueprint, assessmentId: string, values: Record<string, number> = {}): VisualLesson => {
  const excerpt = bp.summary;
  return { schemaVersion: 1, moduleId: GENERIC_ID, moduleVersion: GENERIC_VERSION, objective: bp.teaches[0], sourceRefs: [{ path: "x.md", contentHash: contentHash(excerpt), excerpt }], settings: { ...genericDefaults(bp), ...values }, assetIds: [], assessmentId, predictionQuestion: "?", hint: "h" };
};

test("the arithmetic language reads formulas and nothing else", () => {
  assert.equal(compile("2*pi*sqrt(m/k)")({ m: 1, k: 4 }), Math.PI);
  assert.equal(compile("-a^2")({ a: 3 }), -9, "power binds tighter than negation");
  assert.equal(compile("2^3^2")({}), 512, "power is right-associative");
  assert.equal(compile("clamp(x, 0, 1) + step(-1)")({ x: 5 }), 1);
  assert.ok(Number.isNaN(compile("undefinedName + 1")({})));
  assert.ok(Number.isNaN(compile("constructor")({})), "an object's inherited properties are not variables");
  assert.ok(Number.isNaN(compile("__proto__ + toString")({})));
  assert.throws(() => parseExpr("constructor(1)"), /not one of the allowed functions/);
  for (const bad of ["require(1)", "eval(1)", "process.exit()", "a = 1", "a; b", "x => x", "`1`", "a[0]", "Function('x')", "1 ? 2 : 3", "a.b", "sin(1, 2)", "((1)", "1 +"]) assert.throws(() => parseExpr(bad), Error, bad);
  assert.throws(() => parseExpr("1+".repeat(200) + "1"), /longer than|too long/);
  assert.deepEqual(checkFormula("m*g", new Set(["m"]), "f"), ['f: "g" is not defined here']);
  assert.deepEqual(checkFormula("m*9.81", new Set(["m"]), "f"), []);
});

test("a well-made blueprint passes every check, and each question is marked only when its closed form agrees", () => {
  const spring = verifyBlueprint(EXAMPLE_BLUEPRINT);
  assert.deepEqual(spring.errors, []);
  assert.deepEqual(spring.checked, ["a1", "a2"]);
  const decay = verifyBlueprint(DECAY);
  assert.deepEqual([decay.errors, decay.checked], [[], ["a1"]]);

  const wrong = clone(EXAMPLE_BLUEPRINT);
  wrong.assessments.a1!.closedForm = "2*pi*sqrt(k/m)";
  delete wrong.assessments.a2!.closedForm;
  const r = verifyBlueprint(wrong);
  assert.deepEqual(r.checked, []);
  assert.match(r.unchecked.a1, /disagree/);
  assert.match(r.unchecked.a2, /no closed form/);
});

test("blueprints with bad structure, unknown names, drifting energy or a broken run are refused", () => {
  const bad = (edit: (b: any) => void) => { const b = clone(EXAMPLE_BLUEPRINT) as any; edit(b); return verifyBlueprint(b).errors.join(" | "); };
  assert.match(bad((b) => (b.rates.vel = "-k/m*pos - g")), /"g" is not defined/);
  assert.match(bad((b) => (b.rates.vel = "require('fs')")), /not one of the allowed functions/);
  assert.match(bad((b) => (b.params.t = b.params.m)), /a name must be/);
  assert.match(bad((b) => (b.params.m.min = 20)), /min < max/);
  assert.match(bad((b) => delete b.rates.vel), /one formula for each state variable/);
  assert.match(bad((b) => (b.rates.vel = "-k/m*pos - 0.5*vel")), /conserved drifts/, "damping removes energy the blueprint says is kept");
  assert.match(bad((b) => (b.rates.vel = "k/m*pos*exp(pos*1000)")), /not finite/);
  assert.match(bad((b) => (b.shapes = [{ kind: "script", src: "x" }])), /not a shape the kit draws/);
  assert.match(bad((b) => (b.assessments.a4 = b.assessments.a1)), /use a1, a2 or a3/);
  assert.deepEqual(checkBlueprint(null), ["the blueprint must be an object"]);
});

test("the scene draws from the run, and the answer is measured from the run, not taken from the formula", () => {
  const values = { m: 2, k: 50, a: 0.4 };
  const scene = genericScene(EXAMPLE_BLUEPRINT, values);
  assert.equal(scene.t.length, 401);
  assert.deepEqual(Object.keys(scene.series), ["position", "velocity", "energy"]);
  assert.equal(scene.frame(0).length, 3);
  assert.ok(scene.view[0] < -1.5 && scene.view[2] > 0.4);
  const period = genericAnswer("a1", { ...genericDefaults(EXAMPLE_BLUEPRINT), ...values });
  assert.ok(Math.abs(period - 2 * Math.PI * Math.sqrt(2 / 50)) < 0.005);
  const left = genericAnswer("a1", genericDefaults(DECAY));
  assert.ok(Math.abs(left - 20) < 0.01);
});

test("generated lessons go through the registry: marked by the run, exploring is never marked, and a tampered closed form is refused", () => {
  const lesson = lessonOf(EXAMPLE_BLUEPRINT, "a1");
  assert.ok(validateLesson(lesson).valid);
  assert.equal(simTemplate(GENERIC_ID, lesson.settings)?.title, "Mass on a spring");
  const want = genericAnswer("a1", lesson.settings);
  assert.equal(assessLesson(lesson, { answer: Number(want.toFixed(3)) }).status, "correct");
  assert.equal(assessLesson(lesson, { answer: want * 1.2 }).status, "incorrect");
  // A learner's slider move is re-run and re-checked.
  assert.equal(assessLesson(lesson, { answer: 2 * Math.PI * Math.sqrt(1 / 80), settings: { k: 80 } }).status, "correct");
  assert.equal(assessLesson(lesson, { answer: 1, settings: { k: 9999 } }).status, "invalid");
  assert.equal(assessLesson(lessonOf(EXAMPLE_BLUEPRINT, EXPLORE), { answer: 1 }).status, "ungraded");
  const tampered = clone(lesson);
  ((tampered.settings.blueprint as any).assessments.a1).closedForm = "1";
  assert.equal(validateLesson(tampered).valid, false);
  const unknown = lessonOf(EXAMPLE_BLUEPRINT, "a3");
  assert.equal(validateLesson(unknown).valid, false);
  assert.equal(validateLesson({ ...lesson, settings: { ...lesson.settings, extra: 1 } }).valid, false);
});

test("a saved base is found again for a similar request", () => {
  const base = (objective: string, teaches: string): GeneratedSim => ({ id: "b", v: 1, status: "draft", createdAt: "2026-12-01T00:00:00Z", model: "m", promptVersion: 1, request: { objective, reason: "", topic: "", concept: "" }, blueprint: { ...EXAMPLE_BLUEPRINT, teaches: [teaches] }, checked: [], unchecked: {}, calls: 1 });
  const saved = [base("radioactive decay and half-life", "Half-life of a decaying sample"), base("mass on a spring oscillation", "Simple harmonic motion")];
  assert.equal(findReusable("Half-life of radioactive decay", saved)?.request.objective, "radioactive decay and half-life");
  assert.equal(findReusable("Kirchhoff's voltage law in a loop", saved), null);
  assert.deepEqual(readGeneration({ unsupported: "not a time evolution" }), { unsupported: "not a time evolution" });
  assert.ok("errors" in readGeneration({ blueprint: { title: "x" } }));
});

test("the Python export of a generated simulation runs on its own and gives the plugin's answers", async (t) => {
  const { spawnSync } = await import("node:child_process");
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const { pythonExport } = await import("../src/sims/export");
  if (spawnSync("python3", ["--version"]).status !== 0) { t.skip("python3 is not installed"); return; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sim-generic-"));
  try {
    for (const lesson of [lessonOf(EXAMPLE_BLUEPRINT, "a1"), lessonOf(EXAMPLE_BLUEPRINT, "a2", { m: 3, k: 120 }), lessonOf(DECAY, "a1", { lam: 1.1 })]) {
      for (const f of pythonExport(lesson)) fs.writeFileSync(path.join(dir, f.name), f.text);
      const run = spawnSync("python3", ["sim.py", "--answers"], { cwd: dir, encoding: "utf8" });
      assert.equal(run.status, 0, run.stderr);
      const got = (JSON.parse(run.stdout) as { answers: Record<string, number> }).answers[lesson.assessmentId];
      const want = genericAnswer(lesson.assessmentId, lesson.settings);
      assert.ok(Math.abs(got - want) <= 1e-6 * Math.abs(want), `${lesson.objective}: Python ${got} vs plugin ${want}`);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---------- the engine: generate once, save, reuse ----------

const CARD = ["# Nuclear physics", "", "## Overview", "Decay.", "", "## Subskills", "", "### 1. Half-life", "prerequisites: none", "- The amount halves in each half-life ([[Decay notes]]).", ""].join("\n");

async function setup(settings: Record<string, unknown> = {}) {
  const fs = new MemFS();
  const day = "2026-12-15";
  const store = new Store(fs, "Tutor", () => day);
  const s: any = { claudePath: "", chatModel: "sonnet", compileModel: "sonnet", utilityModel: "haiku", effort: "low", targetLevel: 4, maxChatWords: 6000, maxTopicWords: 4000, singlePassWords: 6000, smartRouting: false, hardEffort: "high", bankQuiz: true, codePlacement: false, localActivities: false, ...settings };
  const engine = new Engine(store, () => s, () => day);
  engine.visuals = adaptRegistry(registry as unknown as Record<string, unknown>);
  engine.readSource = async () => ({ path: "Physics/Decay notes.md", text: "A radioactive sample decays exponentially. After one half-life half of it is left, after two a quarter, and so on." });
  const dir = await store.saveCompiled({ title: "Nuclear physics", fm: { subject: "none" }, topicBody: CARD, questionsBody: "", target: 4 });
  const calls: any[] = [];
  const replies: unknown[] = [];
  (engine as any).call = async (x: any) => {
    // Only generation calls are counted here; a tutor reply after a declined request is not.
    if (!/You write data only/.test(x.system ?? "")) return { text: "ok", usage: { input: 1, cacheRead: 0, cacheWrite: 0, output: 1, costUsd: 0, calls: 1 } };
    calls.push(x);
    const next = replies.shift();
    return { text: typeof next === "string" ? next : "", structured: typeof next === "object" ? next : undefined, usage: { input: 100, cacheRead: 0, cacheWrite: 0, output: 400, costUsd: 0.01, calls: 1 } };
  };
  const st = await store.loadState(dir, 4);
  st.focus = 1;
  await store.saveState(dir, st);
  return { store, engine, dir, calls, replies, chat: () => store.newChat(dir, "Nuclear physics", "tutor", new Date(2026, 11, 15, 9, 0)) };
}

test("in the engine: a simulation no template covers is generated once, checked, saved and reused", async () => {
  const t = await setup();
  t.replies.push({ blueprint: DECAY });
  const chat = await t.chat();
  const r = await t.engine.study(t.dir, chat, "show me a simulation of radioactive decay and half-life");
  assert.equal(t.calls.length, 1);
  assert.match(t.calls[0].system, /You write data only\. Never write code/);
  assert.ok(r.presentation?.lesson, r.reply);
  assert.equal(r.presentation!.lesson!.moduleId, GENERIC_ID);
  assert.equal(r.presentation!.lesson!.assessmentId, "a1");
  assert.match(r.reply, /made for it by the AI model and checked by the plugin's own code/);
  assert.equal(r.usage.calls, 1, "the generation call is counted");
  const saved = await t.store.listGeneratedSims();
  assert.equal(saved.length, 1);
  assert.deepEqual([saved[0].status, saved[0].checked, saved[0].blueprint.title], ["draft", ["a1"], "Radioactive decay"]);
  assert.match(saved[0].id, /^radioactive-decay-/);

  // Asked again, in another chat: the saved base is reused, with no model call.
  const again = await t.engine.study(t.dir, await t.chat(), "show me a simulation of half-life decay");
  assert.equal(t.calls.length, 1);
  assert.match(again.reply, /made earlier for a similar request, reused at no cost/);
});

test("in the engine: a blueprint that fails its checks is repaired once, then the request is remembered as failed", async () => {
  const t = await setup();
  const broken = clone(DECAY) as any;
  broken.observables.amount.expr = "n0*exp(-lambda*t)";
  t.replies.push({ blueprint: broken }, { blueprint: broken });
  const r = await t.engine.study(t.dir, await t.chat(), "show me a simulation of radioactive decay");
  assert.equal(t.calls.length, 2, "one call and one repair");
  assert.match(t.calls[1].input, /lambda.{0,4} is not defined/);
  assert.equal(r.presentation?.lesson ?? null, null);
  assert.match(r.reply, /No simulation for this yet[\s\S]*failed its checks/);
  assert.equal((await t.store.listGeneratedSims()).length, 0);
  await t.engine.study(t.dir, await t.chat(), "show me a simulation of radioactive decay");
  assert.equal(t.calls.length, 2, "the same request is not paid for twice");
});

test("in the engine: a repaired blueprint is used, the daily limit holds, and the setting switches generation off", async () => {
  const t = await setup({ generatedSimsPerDay: 1 });
  const broken = clone(DECAY) as any;
  broken.duration = "5/lambda";
  t.replies.push({ blueprint: broken }, { blueprint: DECAY });
  const r = await t.engine.study(t.dir, await t.chat(), "show me a simulation of radioactive decay");
  assert.ok(r.presentation?.lesson);
  assert.equal((await t.store.listGeneratedSims())[0].calls, 2);
  // A similar request on the same concept reuses it; a new one past the day's limit is not made.
  await t.engine.study(t.dir, await t.chat(), "show me a simulation of this");
  assert.equal(t.calls.length, 2);
  const none = await setup({ generatedSimsPerDay: 0 });
  const capped = await none.engine.study(none.dir, await none.chat(), "show me a simulation of radioactive decay");
  assert.equal(none.calls.length, 0);
  assert.match(capped.reply, /limit for new simulations/);
  const off = await setup({ generateSims: false });
  await off.engine.study(off.dir, await off.chat(), "show me a simulation of radioactive decay");
  assert.equal(off.calls.length, 0);
});
