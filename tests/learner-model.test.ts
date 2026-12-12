// The memory-and-knowledge model (src/learner-model.ts) and adaptive placement
// (src/placement-model.ts): hand-checked behaviour, an exact-enumeration check of the sampler,
// and small simulations with fixed seeds (tests/learner-sim.ts). No model calls.
// The larger simulation is `npm run bench:learner`.

import { test } from "node:test";
import assert from "node:assert/strict";
import { Attempt } from "../src/evidence";
import { bktTrace } from "../src/bkt";
import { MEMORY_DEFAULTS, memoryLine, memoryNow, memoryReplay, retrievability } from "../src/learner-model";
import { PLACEMENT_DEFAULTS, PlacementItem, PlacementObs, PlacementSkill, answerLikelihood, expectedGain, nextPlacementItem, placementPosterior, placementStart } from "../src/placement-model";
import { scoreLearning, scorePlacement } from "./learner-eval";
import { WORLDS } from "./learner-sim";

let k = 0;
const at = (day: number, minute = 0): string => new Date(Date.parse("2026-03-01T09:00:00.000Z") + day * 86_400_000 + minute * 60_000).toISOString();
const A = (skill: number, when: string, result: "correct" | "incorrect", o: Partial<Attempt> = {}): Attempt => ({
  id: `a${++k}`,
  v: 2,
  skill,
  concept: `c${skill}`,
  questionId: `Q${k}`,
  question: "q",
  answer: "",
  activity: "independent-practice",
  mode: "adaptive",
  difficulty: null,
  result,
  errorType: "",
  note: "",
  confidence: null,
  assisted: false,
  assistance: [],
  answerExposed: false,
  transfer: false,
  seconds: null,
  timestamp: when,
  grading: "deterministic",
  verification: "unverified",
  assumptions: "",
  ...o,
});
const close = (a: number, b: number, eps = 1e-9): void => assert.ok(Math.abs(a - b) <= eps, `${a} ≉ ${b}`);
const off = { decay: false, learnFromHelp: false, prereqPrior: false };

// ---------- memory model ----------

test("memory model: with decay, help and prerequisites switched off it is exactly BKT", () => {
  const xs = [A(1, at(0), "incorrect"), A(1, at(0, 5), "correct", { assisted: true }), A(1, at(1), "correct"), A(1, at(3), "incorrect"), A(1, at(9), "correct"), A(1, at(9, 4), "correct")];
  const bkt = bktTrace(xs, 1);
  const mem = memoryReplay(xs, { params: off });
  assert.equal(mem.steps.length, bkt.steps.length);
  mem.steps.forEach((s, i) => close(s.pCorrect, bkt.steps[i].pCorrect));
  close(mem.concepts[1].pKnown, bkt.pKnown);
});

test("memory model: recall falls with the gap, at 0.9 after one stability", () => {
  close(retrievability(0, 5), 1);
  close(retrievability(5, 5), 0.9);
  assert.ok(retrievability(30, 5) < retrievability(10, 5));
  const xs = [A(1, at(0), "correct"), A(1, at(0, 3), "correct")];
  const r = memoryReplay(xs);
  const soon = memoryNow(r, at(1))[1];
  const late = memoryNow(r, at(60))[1];
  assert.ok(late.pCorrect < soon.pCorrect - 0.2, "two months later the predicted chance of a right answer is much lower");
  close(late.pKnown, soon.pKnown);
  assert.match(memoryLine(r, 1, at(60)), /^Memory model \(shadow, not used for decisions\): P\(known\) 0\.\d\d, recall now 0\.\d\d$/);
});

test("memory model: a success after a gap grows stability more than one on the same day", () => {
  const spaced = memoryReplay([A(1, at(0), "correct"), A(1, at(6), "correct")]);
  const massed = memoryReplay([A(1, at(0), "correct"), A(1, at(0, 4), "correct")]);
  assert.ok(spaced.concepts[1].stability > massed.concepts[1].stability * 1.5, `${spaced.concepts[1].stability} vs ${massed.concepts[1].stability}`);
});

test("memory model: help is a chance to learn but not an observation", () => {
  const xs = [A(1, at(0), "correct", { assisted: true }), A(1, at(0, 2), "correct", { assisted: true }), A(1, at(0, 4), "correct")];
  const withHelp = memoryReplay(xs);
  const noHelp = memoryReplay(xs, { params: { learnFromHelp: false } });
  assert.equal(withHelp.steps.length, 1, "only the unaided answer is predicted and scored");
  assert.ok(withHelp.steps[0].pKnown > noHelp.steps[0].pKnown);
  close(noHelp.steps[0].pKnown, MEMORY_DEFAULTS.pInit);
  // A lesson day is a learning event too.
  const taught = memoryReplay([A(2, at(1), "correct")], { taught: { 2: at(0) }, params: { decay: false } });
  assert.ok(taught.steps[0].pKnown > MEMORY_DEFAULTS.pInit);
});

test("memory model: probes and disputed marks change nothing", () => {
  const base = [A(1, at(0), "correct"), A(1, at(2), "correct")];
  const noisy = [...base, A(1, at(1), "incorrect", { probe: true }), A(1, at(1, 5), "incorrect", { verification: "disputed" })];
  const a = memoryReplay(base);
  const b = memoryReplay(noisy);
  assert.equal(b.steps.length, a.steps.length);
  close(b.concepts[1].pKnown, a.concepts[1].pKnown);
});

test("memory model: a concept starts from how well its prerequisites are known", () => {
  const strongBase = [A(1, at(0), "correct"), A(1, at(1), "correct"), A(1, at(3), "correct"), A(2, at(3, 10), "correct")];
  const weakBase = [A(1, at(0), "incorrect"), A(1, at(1), "incorrect"), A(1, at(3), "incorrect"), A(2, at(3, 10), "correct")];
  const prereqs = { 2: [1] };
  const strong = memoryReplay(strongBase, { prereqs }).steps.find((s) => s.skill === 2)!;
  const weak = memoryReplay(weakBase, { prereqs }).steps.find((s) => s.skill === 2)!;
  assert.ok(strong.pKnown > weak.pKnown + 0.15, `${strong.pKnown} vs ${weak.pKnown}`);
  const placed = memoryReplay([A(3, at(0), "correct")], { placement: { 3: 0.8 } }).steps[0];
  close(placed.pKnown, 0.8);
});

// ---------- placement ----------

const DAG: PlacementSkill[] = [
  { n: 1, prereqs: [] },
  { n: 2, prereqs: [1] },
  { n: 3, prereqs: [1] },
  { n: 4, prereqs: [2, 3] },
  { n: 5, prereqs: [4] },
  { n: 6, prereqs: [] },
];

function exact(skills: PlacementSkill[], obs: PlacementObs[]): number[] {
  const p = PLACEMENT_DEFAULTS;
  const n = skills.length;
  const m = new Array<number>(n).fill(0);
  let z = 0;
  for (let s = 0; s < 1 << n; s++) {
    const x = skills.map((_, i) => (s >> i) & 1);
    let w = 1;
    skills.forEach((sk, i) => {
      const pa = sk.prereqs.map((q) => x[q - 1]);
      const pk = !pa.length ? p.pRoot : pa.every((v) => v) ? p.pReady : p.pLeak;
      w *= x[i] ? pk : 1 - pk;
    });
    for (const o of obs) w *= answerLikelihood(o, !!x[o.skill - 1], p);
    z += w;
    x.forEach((v, i) => (m[i] += v ? w : 0));
  }
  return m.map((v) => v / z);
}

test("placement: the sampled posterior matches exact enumeration", () => {
  const obs: PlacementObs[] = [
    { itemId: "a", skill: 4, outcome: "correct", options: 4 },
    { itemId: "b", skill: 2, outcome: "incorrect", options: 0 },
    { itemId: "c", skill: 6, outcome: "skipped", options: 4 },
  ];
  const want = exact(DAG, obs);
  const got = placementPosterior(DAG, obs, { params: { samples: 6000 } }).marginals;
  DAG.forEach((s, i) => close(got[s.n], want[i], 0.03));
});

test("placement: an answer moves what it is connected to, and only that", () => {
  const prior = placementPosterior(DAG, []).marginals;
  const advanced = placementPosterior(DAG, [{ itemId: "x", skill: 5, outcome: "correct", options: 0 }]).marginals;
  assert.ok(advanced[1] > prior[1] + 0.1 && advanced[4] > prior[4] + 0.3, "a right short answer on 5 implies its prerequisites");
  close(advanced[6], prior[6], 0.05);
  const basic = placementPosterior(DAG, [{ itemId: "y", skill: 1, outcome: "skipped", options: 4 }]).marginals;
  assert.ok(basic[4] < prior[4] && basic[5] < prior[5], "not knowing 1 lowers what builds on it");
  // A skip is stronger evidence of not knowing than a wrong multiple-choice answer.
  assert.ok(answerLikelihood({ outcome: "skipped", options: 4 }, false, PLACEMENT_DEFAULTS) / answerLikelihood({ outcome: "skipped", options: 4 }, true, PLACEMENT_DEFAULTS) > answerLikelihood({ outcome: "incorrect", options: 4 }, false, PLACEMENT_DEFAULTS) / answerLikelihood({ outcome: "incorrect", options: 4 }, true, PLACEMENT_DEFAULTS));
});

const CHAIN: PlacementSkill[] = [1, 2, 3, 4, 5, 6, 7].map((n) => ({ n, prereqs: n > 1 ? [n - 1] : [] }));
const ITEMS: PlacementItem[] = CHAIN.flatMap((s) => [0, 1, 2].map((j) => ({ id: `I${s.n}.${j}`, skill: s.n, options: 0, family: `F${s.n}.${j}` })));

test("placement: the first question on a chain is in its middle, not at either end", () => {
  const c = nextPlacementItem(CHAIN, ITEMS, []);
  assert.ok(c.item && c.item.skill > 1 && c.item.skill < 7, `asked ${c.item?.skill}`);
  assert.ok(c.gain > 0);
  const gains = CHAIN.map((s) => expectedGain(c.posterior, ITEMS.find((it) => it.skill === s.n)!));
  assert.ok(gains[0] < Math.max(...gains) && gains[6] < Math.max(...gains));
});

test("placement: never repeats an item, keeps to the per-subskill limit and the budget, and says why it stopped", () => {
  const obs: PlacementObs[] = [];
  for (let i = 0; i < 40; i++) {
    const c = nextPlacementItem(CHAIN, ITEMS, obs, { params: { budget: 6, perSkill: 2 } });
    if (!c.item) {
      assert.match(c.reason, /settled|most questions|tell little|no unasked/);
      break;
    }
    assert.ok(!obs.some((o) => o.itemId === c.item!.id));
    // A learner who knows 1 to 3 only.
    obs.push({ itemId: c.item.id, skill: c.item.skill, outcome: c.item.skill <= 3 ? "correct" : "skipped", options: 0 });
  }
  assert.ok(obs.length <= 6);
  for (const s of CHAIN) assert.ok(obs.filter((o) => o.skill === s.n).length <= 2);
  const m = placementPosterior(CHAIN, obs).marginals;
  assert.equal(placementStart(CHAIN, m), 4);
});

test("placement: the start is the first subskill not known whose prerequisites are", () => {
  assert.equal(placementStart(DAG, { 1: 0.9, 2: 0.9, 3: 0.2, 4: 0.1, 5: 0.1, 6: 0.9 }), 3);
  assert.equal(placementStart(DAG, { 1: 0.1, 2: 0.1, 3: 0.1, 4: 0.1, 5: 0.1, 6: 0.1 }), 1);
  assert.equal(placementStart(DAG, { 1: 0.9, 2: 0.9, 3: 0.9, 4: 0.9, 5: 0.9, 6: 0.9 }), null);
});

// ---------- simulated learners (small; npm run bench:learner runs the full set) ----------

test("simulation: the memory model predicts unaided answers better than BKT and the estimate when people forget", () => {
  const r = scoreLearning(WORLDS[0], 40, 11);
  const o = r.overall;
  assert.ok(o.estimate.n > 1000, `${o.estimate.n} answers`);
  assert.ok(o["memory model"].brier < o.BKT.brier - 0.02, `memory ${o["memory model"].brier} vs BKT ${o.BKT.brier}`);
  assert.ok(o["memory model"].brier < o.estimate.brier - 0.02, `memory ${o["memory model"].brier} vs estimate ${o.estimate.brier}`);
  assert.ok(o["memory model"].auc > o.BKT.auc + 0.05);
});

test("simulation: when nobody forgets, decay is the wrong assumption and costs accuracy", () => {
  const r = scoreLearning(WORLDS[1], 40, 12);
  assert.equal(WORLDS[1].name, "no forgetting");
  assert.ok(r.overall["memory, no decay"].brier < r.overall["memory model"].brier, "the model without decay wins in a world without forgetting");
});

test("simulation: adaptive placement with the graph classifies better than one question per subskill", () => {
  const r = scorePlacement(WORLDS[1], 30, 21, 8, {}, ["adaptive, answers only"]);
  const cur = r.strategies["one per subskill (current)"];
  const ad = r.strategies["adaptive, answers only"];
  assert.ok(ad.accuracy > cur.accuracy, `adaptive ${ad.accuracy} vs current ${cur.accuracy}`);
  assert.ok(ad.brier < cur.brier);
  assert.ok(ad.questions <= 20);
});
