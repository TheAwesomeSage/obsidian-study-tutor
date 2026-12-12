// Simulated learners for testing the learner models (src/learner-model.ts, src/placement-model.ts)
// against a known ground truth. No model calls, no randomness that is not seeded.
//
// The simulated world is deliberately NOT the models' own assumptions, so a model cannot win just
// by matching its generator:
//   - prior knowledge comes from a "frontier depth" per learner with noise and random flips, not a
//     noisy-AND network;
//   - forgetting is exponential with a half-life that grows on spaced success, not FSRS's power law;
//   - multiple-choice guessers eliminate options (guess 0.25 to 0.45, not 1/options);
//   - slips, learning rates, skip habits and confidence calibration vary per learner and item.
// What it can show: whether a model extracts the information that is in the answers, and how it
// degrades when its assumptions are wrong. What it cannot show: that real people behave like this.

/* eslint-disable @typescript-eslint/no-explicit-any */
import { Attempt } from "../src/evidence";
import { rng } from "../src/placement-model";
import type { PlacementItem, PlacementOutcome, PlacementSkill, SelfRating } from "../src/placement-model";

export type Rand = () => number;
const DAY = 86_400_000;

export interface Course {
  skills: PlacementSkill[];
  depth: Record<number, number>;
}

/** A random course of `n` subskills in teaching order; each builds on up to three earlier ones. */
export function randomCourse(n: number, rand: Rand, density = 0.35): Course {
  const skills: PlacementSkill[] = [];
  const depth: Record<number, number> = {};
  for (let i = 1; i <= n; i++) {
    const prereqs: number[] = [];
    if (i > 1) {
      const window = Math.max(1, i - 5);
      for (let j = window; j < i; j++) if (rand() < density && prereqs.length < 3) prereqs.push(j);
      if (!prereqs.length && rand() < 0.85) prereqs.push(window + Math.floor(rand() * (i - window)));
    }
    skills.push({ n: i, prereqs });
    depth[i] = prereqs.length ? 1 + Math.max(...prereqs.map((p) => depth[p])) : 0;
  }
  return { skills, depth };
}

export interface World {
  name: string;
  /** Chance a prior-knowledge value is flipped at random (knowledge that ignores the graph). */
  flip: number;
  /** Prerequisites gate learning: an unknown prerequisite cuts the chance of learning to this factor. */
  gate: number;
  /** Half-life range in days after first learning; Infinity for no forgetting. */
  halfLife: [number, number];
  mcqShare: number;
  /** Confidence: "calibrated", "overconfident" or "noise". */
  confidence: "calibrated" | "overconfident" | "noise";
  /** Self-rating: "honest", "overconfident" or "noise". */
  selfRating: "honest" | "overconfident" | "noise";
}

export const WORLDS: World[] = [
  { name: "baseline", flip: 0.08, gate: 0.3, halfLife: [1.5, 5], mcqShare: 0.6, confidence: "calibrated", selfRating: "honest" },
  { name: "no forgetting", flip: 0.08, gate: 0.3, halfLife: [Infinity, Infinity], mcqShare: 0.6, confidence: "calibrated", selfRating: "honest" },
  { name: "fast forgetting", flip: 0.08, gate: 0.3, halfLife: [0.5, 1.5], mcqShare: 0.6, confidence: "calibrated", selfRating: "honest" },
  { name: "graph ignored", flip: 0.5, gate: 1, halfLife: [1.5, 5], mcqShare: 0.6, confidence: "calibrated", selfRating: "honest" },
  { name: "overconfident", flip: 0.08, gate: 0.3, halfLife: [1.5, 5], mcqShare: 0.6, confidence: "overconfident", selfRating: "overconfident" },
  { name: "short answers", flip: 0.08, gate: 0.3, halfLife: [1.5, 5], mcqShare: 0.1, confidence: "noise", selfRating: "noise" },
];

export interface Learner {
  known: Record<number, boolean>;
  /** Half-life in days and the last time the memory was refreshed (ms), per known subskill. */
  half: Record<number, number>;
  last: Record<number, number>;
  learnRate: number;
  slip: number;
  mcqGuess: number;
  skipHabit: number;
  h0: number;
}

/** A learner's prior knowledge: subskills shallower than a personal frontier, with noise and flips. */
export function makeLearner(course: Course, world: World, rand: Rand, start: number): Learner {
  const maxDepth = Math.max(...Object.values(course.depth));
  const frontier = rand() * (maxDepth + 1.5) - 0.5;
  const [lo, hi] = world.halfLife;
  const h0 = Number.isFinite(lo) ? lo + rand() * (hi - lo) : Infinity;
  const l: Learner = { known: {}, half: {}, last: {}, learnRate: 0.2 + rand() * 0.35, slip: 0.03 + rand() * 0.12, mcqGuess: 0.25 + rand() * 0.2, skipHabit: 0.1 + rand() * 0.5, h0 };
  for (const s of course.skills) {
    let k = course.depth[s.n] + gauss(rand) * 0.6 < frontier;
    if (rand() < world.flip) k = rand() < 0.5;
    l.known[s.n] = k;
    if (k) {
      // Learned some time ago, well consolidated.
      l.half[s.n] = Number.isFinite(h0) ? h0 * (3 + rand() * 8) : Infinity;
      l.last[s.n] = start - rand() * 30 * DAY;
    }
  }
  return l;
}

function gauss(rand: Rand): number {
  const u = Math.max(1e-9, rand());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
}

/** The chance the learner can bring a subskill back at `t`: zero when not known. */
export function recallProb(l: Learner, n: number, t: number): number {
  if (!l.known[n]) return 0;
  const h = l.half[n];
  if (!Number.isFinite(h)) return 1;
  return Math.pow(0.5, Math.max(0, t - l.last[n]) / DAY / h);
}

export interface Response {
  outcome: PlacementOutcome;
  confidence: number;
}

/** How the learner answers one question at `t`. Does not change the learner. */
export function respond(l: Learner, n: number, options: number, t: number, world: World, rand: Rand, mayskip = true): Response {
  const recalled = rand() < recallProb(l, n, t);
  let outcome: PlacementOutcome;
  if (recalled) outcome = rand() < l.slip ? "incorrect" : mayskip && rand() < 0.02 ? "skipped" : "correct";
  else if (mayskip && rand() < l.skipHabit) outcome = "skipped";
  else outcome = rand() < (options >= 2 ? l.mcqGuess : 0.02) ? "correct" : "incorrect";
  // Confidence tracks recall only moderately, as item-level confidence does in people.
  const base = world.confidence === "noise" ? rand() : (recalled ? 0.68 : 0.42) + gauss(rand) * 0.22;
  const confidence = Math.min(1, Math.max(0, world.confidence === "overconfident" ? base + 0.25 : base));
  return { outcome, confidence };
}

/**
 * A self-rating before placement. Self-assessment correlates only modestly with performance in
 * people (around r = 0.3 in meta-analyses), so the rating is a noisy reading of recall.
 */
export function selfRate(l: Learner, n: number, world: World, rand: Rand, t: number): SelfRating {
  if (world.selfRating === "noise") return Math.floor(rand() * 4) as SelfRating;
  const r = recallProb(l, n, t);
  let v = (r > 0.5 ? 2.1 : l.known[n] ? 1.6 : 1.0) + gauss(rand) * 0.9;
  if (world.selfRating === "overconfident") v += 1;
  return Math.max(0, Math.min(3, Math.round(v))) as SelfRating;
}

/** What placement should find: the subskill can be brought back now (recall at least 0.5). */
export const availableNow = (l: Learner, n: number, t: number): boolean => recallProb(l, n, t) >= 0.5;

/** Placement question bank: three per subskill, multiple choice (four options) or short answer. */
export function placementBank(course: Course, world: World, rand: Rand): PlacementItem[] {
  return course.skills.flatMap((s) => [0, 1, 2].map((k) => ({ id: `P${s.n}.${k}`, skill: s.n, options: rand() < world.mcqShare ? 4 : 0, family: `f${s.n}.${k}` })));
}

// ---------- study histories ----------

let seq = 0;
function attempt(skill: number, t: number, correct: boolean, o: { assisted?: boolean; options: number; confidence: number | null; activity: string }): Attempt {
  seq++;
  return {
    id: `sim-${seq}`,
    v: 2,
    skill,
    concept: `c${skill}`,
    questionId: `Q${skill}-${seq}`,
    question: "simulated",
    answer: "",
    activity: o.activity,
    mode: "adaptive",
    difficulty: null,
    result: correct ? "correct" : "incorrect",
    errorType: "",
    note: "",
    confidence: o.confidence,
    assisted: !!o.assisted,
    assistance: o.assisted ? ["hint"] : [],
    answerExposed: false,
    transfer: false,
    seconds: null,
    timestamp: new Date(t).toISOString(),
    grading: "deterministic",
    verification: "unverified",
    assumptions: "",
  };
}

/** Refreshes memory after the learner used or was shown the idea at `t`. Success after a gap grows the half-life. */
function touch(l: Learner, n: number, t: number, success: boolean, pRecallBefore: number): void {
  if (!l.known[n]) return;
  if (Number.isFinite(l.half[n])) {
    if (success) l.half[n] *= 1 + 1.5 * (1 - pRecallBefore) + 0.1;
    else l.half[n] = Math.max(0.3, l.half[n] * 0.7);
  }
  l.last[n] = t;
}

/** A learning opportunity: an unknown subskill may become known, less likely while a prerequisite is not available. */
function learn(l: Learner, course: Course, n: number, t: number, strength: number, world: World, rand: Rand): void {
  if (l.known[n]) return;
  const ready = course.skills.find((s) => s.n === n)!.prereqs.every((p) => recallProb(l, p, t) > 0.5);
  if (rand() < l.learnRate * strength * (ready ? 1 : world.gate)) {
    l.known[n] = true;
    l.half[n] = l.h0;
    l.last[n] = t;
  }
}

export interface History {
  attempts: Attempt[];
  taught: Record<number, string>;
  options: Record<string, number>;
}

/**
 * Runs a learner through `sessions` study sessions. Each works on the first subskill not yet
 * passed (two unaided successes in a row): a lesson the first time, one or two helped answers,
 * two or three unaided ones, then a spaced review of earlier subskills. Gaps of 0 to 9 days.
 */
export function studyHistory(course: Course, l: Learner, world: World, rand: Rand, start: number, sessions = 24): History {
  const attempts: Attempt[] = [];
  const taught: Record<number, string> = {};
  const options: Record<string, number> = {};
  const streak: Record<number, number> = {};
  let t = start;
  const ask = (n: number, assisted: boolean, activity: string): boolean => {
    const opts = rand() < world.mcqShare ? 4 : 0;
    const before = recallProb(l, n, t);
    const r = respond(l, n, opts, t, world, rand, false);
    let ok = r.outcome === "correct";
    if (assisted) {
      // A hint gives the idea for this answer: learning chance, and an easier answer.
      learn(l, course, n, t, 0.8, world, rand);
      if (!ok && l.known[n] && rand() < 0.6) ok = true;
    }
    const a = attempt(n, t, ok, { assisted, options: opts, confidence: assisted ? null : r.confidence, activity });
    if (opts) options[a.questionId] = opts;
    attempts.push(a);
    touch(l, n, t, ok, before);
    // Feedback after marking is a smaller learning chance.
    if (!ok) learn(l, course, n, t, 0.4, world, rand);
    t += 3 * 60_000;
    return ok;
  };
  for (let s = 0; s < sessions; s++) {
    const focus = course.skills.find((k) => (streak[k.n] ?? 0) < 2)?.n;
    if (focus !== undefined) {
      if (!taught[focus]) {
        taught[focus] = new Date(t).toISOString();
        learn(l, course, focus, t, 1, world, rand);
        if (l.known[focus]) l.last[focus] = t;
        t += 10 * 60_000;
      }
      const helped = 1 + Math.floor(rand() * 2);
      for (let i = 0; i < helped; i++) ask(focus, true, "guided-practice");
      const unaided = 2 + Math.floor(rand() * 2);
      for (let i = 0; i < unaided; i++) streak[focus] = ask(focus, false, "independent-practice") ? (streak[focus] ?? 0) + 1 : 0;
    }
    const earlier = course.skills.filter((k) => k.n !== focus && taught[k.n]);
    const reviews = Math.min(earlier.length, 1 + Math.floor(rand() * 3));
    for (let i = 0; i < reviews; i++) ask(earlier[Math.floor(rand() * earlier.length)].n, false, "retrieval");
    t += Math.floor(rand() * 10) * DAY + Math.floor(rand() * 6) * 3_600_000;
  }
  return { attempts, taught, options };
}

export { rng };
export const SIM_START = Date.parse("2026-01-05T09:00:00.000Z");
