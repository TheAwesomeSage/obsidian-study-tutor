import { test } from "node:test";
import assert from "node:assert/strict";
import { SIM_TEMPLATES, SIM_DESCRIPTORS, defaultSettings, settingsSchema, simTemplate } from "../src/sims/template";
import { simAnswer, simMatches, simQuestion, validateSimSettings, physicsScene } from "../src/sims/spec";
import { collisionResult, dragRun, escapeSpeed, integrate, orbitPeriod, orbitRun, oscillatorPeriod, pendulumPeriod, rangeNoDrag, rangeWithDrag, rk4, terminalSpeed, upwardCrossings } from "../src/sims/physics";
import { traceGraph, traceList, traceRecursion } from "../src/sims/code";
import { assessLesson, listModuleDescriptors, questionFor, validateLesson } from "../src/visuals/registry";
import { FIXTURES } from "../src/visuals/fixtures";
import { ollamaSchema, validateJson } from "../src/jsonschema";
import type { JsonObject, VisualLesson } from "../src/visuals/contracts";

const near = (a: number, b: number, rel: number, what = "") => assert.ok(Math.abs(a - b) <= rel * Math.abs(b), `${what} ${a} != ${b} within ${rel * 100}%`);
const settings = (id: string, over: JsonObject = {}): JsonObject => ({ ...defaultSettings(simTemplate(id)!), ...over });

test("every template is well formed, and its defaults pass every check for every assessment", () => {
  assert.equal(SIM_TEMPLATES.length, 8);
  for (const t of SIM_TEMPLATES) {
    assert.match(t.id, /^sim-[a-z-]+$/);
    assert.ok(t.observables.length && Object.keys(t.assessments).length && t.teaches.length, t.id);
    for (const [k, p] of Object.entries(t.params)) {
      if (p.type === "number" || p.type === "integer") assert.ok(p.min <= p.default && p.default <= p.max, `${t.id}.${k} default outside its range`);
      if (p.type === "enum") assert.ok(p.values.includes(p.default), `${t.id}.${k}`);
    }
    assert.deepEqual(validateJson(defaultSettings(t), settingsSchema(t)), [], t.id);
    for (const a of Object.keys(t.assessments)) assert.deepEqual(validateSimSettings(t.id, a, defaultSettings(t)), [], `${t.id}/${a}`);
    for (const a of Object.values(t.assessments)) assert.doesNotMatch(a.ask.replace(/\{(\w+)\}/g, (_, k) => (k in t.params ? "" : `{${k}}`)), /\{\w+\}/, `${t.id} asks about an unknown setting`);
  }
});

test("simulation descriptors join the catalogue with schemas the local model can be held to", () => {
  const ids = listModuleDescriptors().map((d) => d.id);
  for (const d of SIM_DESCRIPTORS) {
    assert.ok(ids.includes(d.id));
    assert.deepEqual(d.kinds, ["simulation"]);
    assert.ok(ollamaSchema(d.settingsSchema));
    assert.deepEqual(Object.keys(d.questionTemplates ?? {}), d.assessmentIds);
  }
  const listed = listModuleDescriptors().find((d) => d.id === "sim-oscillator")!;
  assert.equal(listed.questionTemplates?.period, simTemplate("sim-oscillator")!.assessments.period.ask, "the registry keeps the template's own question");
});

test("all simulation fixtures validate and ask the template's own question", () => {
  const sims = Object.values(FIXTURES).filter((l) => l.moduleId.startsWith("sim-"));
  assert.equal(sims.length, 8);
  for (const l of sims) {
    assert.deepEqual(validateLesson(l), { valid: true, lesson: l });
    assert.equal(questionFor(l), simQuestion(l));
    assert.doesNotMatch(l.predictionQuestion, /\{\w+\}/);
  }
  assert.match(FIXTURES.simOscillator.predictionQuestion, /mass 1 kg and spring constant 20 N\/m/);
});

test("RK4 integrates simple harmonic motion to high accuracy", () => {
  const run = integrate((_t, [x, v]) => [v, -x], [1, 0], 2 * Math.PI, 0.01);
  const last = run.y[run.y.length - 1];
  assert.ok(Math.abs(last[0] - 1) < 1e-8 && Math.abs(last[1]) < 1e-8);
  assert.equal(run.t[run.t.length - 1].toFixed(9), (2 * Math.PI).toFixed(9));
  const cross = upwardCrossings([0, 1, 2], [-1, 1, 3]);
  assert.deepEqual(cross, [0.5]);
  assert.ok(rk4((_t, y) => y, 0, [1], 0.1)[0] > 1.105);
});

test("oscillator: the simulated period matches 2π√(m/k), and energy is conserved without damping", () => {
  const s = settings("sim-oscillator", { mass: 2, k: 50, damping: 0, duration: 10 });
  const scene = physicsScene("sim-oscillator", s);
  const x = scene.series.position[0].values;
  const ups = upwardCrossings(scene.t, x);
  near(ups[1] - ups[0], oscillatorPeriod({ mass: 2, k: 50 }), 0.002, "period");
  const total = scene.series.energy.find((e) => e.name === "Total")!.values;
  near(Math.max(...total), Math.min(...total), 1e-4, "energy");
  const damped = physicsScene("sim-oscillator", { ...s, damping: 2 }).series.energy.find((e) => e.name === "Total")!.values;
  assert.ok(damped[damped.length - 1] < damped[0] * 0.5, "damping removes energy");
});

test("pendulum: small swings match 2π√(L/g), large ones run slow by the exact elliptic factor", () => {
  const small = settings("sim-pendulum", { length: 2, gravity: 9.81, angle0: 2, damping: 0 });
  near(pendulumPeriod(small as never), 2 * Math.PI * Math.sqrt(2 / 9.81), 0.001, "small angle");
  // T(90°) / T0 = 2K(sin 45°)/π = 1.18034060
  near(pendulumPeriod({ ...small, angle0: 90 } as never), 1.1803406 * 2 * Math.PI * Math.sqrt(2 / 9.81), 0.002, "90 degrees");
  assert.ok(!Number.isFinite(pendulumPeriod({ ...small, length: 20, damping: 2 } as never)), "overdamped has no period");
  assert.match(validateSimSettings("sim-pendulum", "period", { ...small, length: 20, damping: 2 }).map((e) => e.message).join(), /does not complete two swings/);
});

test("collisions conserve momentum; elastic keeps kinetic energy, perfectly inelastic moves together", () => {
  const c = { m1: 1.5, m2: 3, u1: 4, u2: -2, restitution: 1 };
  const r = collisionResult(c);
  assert.ok(Math.abs(1.5 * r.v1 + 3 * r.v2 - (1.5 * 4 + 3 * -2)) < 1e-12, "momentum");
  near(0.5 * 1.5 * r.v1 ** 2 + 0.5 * 3 * r.v2 ** 2, 0.5 * 1.5 * 16 + 0.5 * 3 * 4, 1e-12, "KE");
  const stick = collisionResult({ ...c, restitution: 0 });
  assert.ok(Math.abs(stick.v1 - stick.v2) < 1e-12, "moves together");
  near(r.v2 - r.v1, -(c.u2 - c.u1), 1e-12, "separation speed");
  const scene = physicsScene("sim-collisions", c as never);
  const p = scene.series.momentum.find((s) => s.name === "Total")!.values;
  assert.ok(p.every((v) => Math.abs(v - p[0]) < 1e-9));
  assert.match(validateSimSettings("sim-collisions", "v1-after", { ...c, u1: -1, u2: 2, show: "velocity" }).map((e) => e.message).join(), /never collide/);
});

test("orbits: a circular launch keeps its radius and Kepler's period; escape speed is √(2GM/r)", () => {
  const s = { gm: 100, r0: 10, v0: Math.sqrt(10), duration: 40 };
  near(orbitPeriod(s), 2 * Math.PI * Math.sqrt(1000 / 100), 1e-12, "Kepler");
  const run = orbitRun(s);
  for (const y of run.y) near(Math.hypot(y[0], y[1]), 10, 1e-4, "radius");
  near(escapeSpeed(s), Math.sqrt(20), 1e-12);
  // An elliptical orbit returns to its start after one Kepler period.
  const e = { ...s, v0: 3.8 };
  const T = orbitPeriod(e), back = orbitRun({ ...e, duration: T }, T).y.at(-1)!;
  assert.ok(Math.hypot(back[0] - 10, back[1]) < 1e-3, `returned to ${back[0]}, ${back[1]}`);
  assert.match(validateSimSettings("sim-orbit", "period", { ...s, v0: 4.5, show: "distance" }).map((x) => x.message).join(), /unbound/);
  assert.deepEqual(validateSimSettings("sim-orbit", "escape-speed", { ...s, v0: 4.5, show: "distance" }), []);
});

test("projectile with drag: no drag reproduces the textbook range, drag shortens it", () => {
  const s = { speed: 20, angle: 45, gravity: 9.81, drag: 0 };
  near(rangeWithDrag(s), rangeNoDrag(s), 1e-4, "no drag");
  const withDrag = rangeWithDrag({ ...s, drag: 0.05 });
  assert.ok(withDrag < rangeNoDrag(s) * 0.8, `${withDrag}`);
  assert.equal(dragRun({ ...s, drag: 0.05 }).y.at(-1)![1], 0, "lands exactly on the ground");
  near(terminalSpeed({ gravity: 9.81, drag: 0.04 }), Math.sqrt(9.81 / 0.04), 1e-12);
  assert.match(validateSimSettings("sim-projectile-drag", "terminal-speed", settings("sim-projectile-drag", { drag: 0 })).map((x) => x.message).join(), /drag coefficient/);
});

test("recursion traces count calls, depth and results, with the stack matching the calls in flight", () => {
  const fib = traceRecursion({ function: "fibonacci", n: 6, base: 2 });
  assert.deepEqual([fib.result, fib.calls, fib.maxDepth], [8, 25, 6]);
  const fact = traceRecursion({ function: "factorial", n: 5, base: 2 });
  assert.deepEqual([fact.result, fact.calls, fact.maxDepth], [120, 5, 5]);
  assert.equal(traceRecursion({ function: "power", n: 4, base: 3 }).result, 81);
  assert.equal(traceRecursion({ function: "sum-to-n", n: 4, base: 2 }).result, 10);
  assert.equal(fib.frames.length, 2 * fib.calls);
  assert.ok(fib.frames.every((f) => f.stack.length <= fib.maxDepth));
  assert.deepEqual(fib.frames.at(-1)!.stack, []);
});

test("linked list operations move pointers to the expected list", () => {
  const base = { values: [3, 7, 1, 9], value: 5, index: 2 };
  assert.deepEqual(traceList({ ...base, operation: "reverse" }).final, [9, 1, 7, 3]);
  assert.deepEqual(traceList({ ...base, operation: "insert-head" }).final, [5, 3, 7, 1, 9]);
  assert.deepEqual(traceList({ ...base, operation: "insert-at" }).final, [3, 7, 5, 1, 9]);
  assert.deepEqual(traceList({ ...base, operation: "insert-at", index: 4 }).final, [3, 7, 1, 9, 5]);
  assert.deepEqual(traceList({ ...base, operation: "delete-value", value: 1 }).final, [3, 7, 9]);
  assert.deepEqual(traceList({ ...base, operation: "delete-value", value: 3 }).final, [7, 1, 9]);
  const missing = traceList({ ...base, operation: "delete-value", value: 42 });
  assert.deepEqual([missing.final, missing.found], [[3, 7, 1, 9], false]);
  assert.match(validateSimSettings("sim-linked-list", "final-list", settings("sim-linked-list", { operation: "insert-at", index: 6 })).map((e) => e.message).join(), /at most the list length/);
});

test("graph search: BFS, DFS and Dijkstra orders and distances on the default graph", () => {
  const g = settings("sim-graph-search") as never as Parameters<typeof traceGraph>[0];
  assert.deepEqual(traceGraph(g).order, ["A", "B", "C", "D", "E", "F"]);
  assert.deepEqual(traceGraph(g).dist, { A: 0, B: 1, C: 1, D: 2, E: 2, F: 3 });
  assert.deepEqual(traceGraph({ ...g, algorithm: "dfs" }).order, ["A", "B", "C", "E", "F", "D"]);
  const d = traceGraph({ ...g, algorithm: "dijkstra" });
  assert.deepEqual(d.order, ["A", "C", "B", "D", "E", "F"], "E and F tie at 9; ties settle alphabetically");
  assert.equal(d.dist.F, 9);
  const bad = (over: JsonObject, a = "visit-order") => validateSimSettings("sim-graph-search", a, settings("sim-graph-search", over)).map((e) => e.message).join("; ");
  assert.match(bad({ edges: [{ from: "A", to: "A", weight: 1 }, { from: "A", to: "B", weight: 1 }] }), /itself/);
  assert.match(bad({ edges: [{ from: "A", to: "B", weight: 1 }, { from: "B", to: "A", weight: 2 }] }), /repeats/);
  assert.match(bad({ nodes: 3 }), /outside A-C/);
  assert.match(bad({ algorithm: "dfs" }, "distance"), /depth-first/);
});

test("the checks reject settings outside the template, and marking uses the kit's answer and tolerance", () => {
  const l = FIXTURES.simOscillator;
  assert.equal(validateLesson({ ...l, settings: { ...l.settings, mass: 500 } }).valid, false);
  assert.equal(validateLesson({ ...l, settings: { ...l.settings, code: "x" } }).valid, false);
  assert.equal(validateLesson({ ...l, assessmentId: "range" }).valid, false);
  const T = simAnswer(l) as number;
  near(T, 2 * Math.PI * Math.sqrt(1 / 20), 1e-12);
  const mark = (lesson: VisualLesson, answer: unknown, settingsOver?: JsonObject) => assessLesson(lesson, { answer: answer as never, settings: settingsOver ? { ...lesson.settings, ...settingsOver } : undefined }).status;
  assert.equal(mark(l, T * 1.02), "correct");
  assert.equal(mark(l, T * 1.05), "incorrect");
  assert.equal(mark(l, T * Math.sqrt(20 / 40), { k: 40 }), "correct", "a learner control (k) may change");
  assert.equal(mark(l, T, { mass: 4 }), "invalid", "mass is not a learner control");
  assert.equal(mark(FIXTURES.simList, [9, 1, 7, 3]), "correct");
  assert.equal(mark(FIXTURES.simGraph, ["a", "b", "c", "d", "e", "f"]), "correct");
  assert.equal(mark(FIXTURES.simRecursion, 4), "correct", "factorial(4) makes 4 calls");
  assert.equal(mark(FIXTURES.simRecursion, 5), "incorrect");
  assert.ok(simMatches(FIXTURES.simCollisions, collisionResult(FIXTURES.simCollisions.settings as never).v1));
  assert.equal(assessLesson(l, { answer: T }).independentMastery, false);
});

test("every physics scene stays finite across the edges of its ranges", () => {
  for (const t of SIM_TEMPLATES.filter((x) => x.kit === "physics")) {
    for (const edge of ["min", "max"] as const) {
      const s = defaultSettings(t);
      for (const [k, p] of Object.entries(t.params)) if (p.type === "number") s[k] = p[edge];
      if (t.id === "sim-collisions") { s.u1 = 10; s.u2 = -10; }
      if (t.id === "sim-orbit") s.v0 = Math.sqrt(Number(s.gm) / Number(s.r0));
      const errors = validateSimSettings(t.id, Object.keys(t.assessments).at(-1)!, s);
      // The checks may refuse an extreme scene, but never by crashing, and never with non-finite numbers shown.
      assert.ok(Array.isArray(errors), t.id);
      if (!errors.length) for (const list of Object.values(physicsScene(t.id, s).series)) for (const ser of list) assert.ok(ser.values.every(Number.isFinite), `${t.id} ${edge}`);
    }
  }
});
