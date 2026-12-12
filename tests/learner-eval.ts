// Scores the learner models on simulated learners (tests/learner-sim.ts). Shared by the unit tests
// (small, fixed seeds) and `npm run bench:learner` (larger, writes a report). No model calls.

import { bktAll } from "../src/bkt";
import { MemoryParams, memoryReplay } from "../src/learner-model";
import { PlacementObs, PlacementParams, SelfRating, nextPlacementItem, placementPosterior, placementStart } from "../src/placement-model";
import { Course, SIM_START, World, availableNow, makeLearner, placementBank, randomCourse, respond, rng, selfRate, studyHistory } from "./learner-sim";

export interface Scores {
  n: number;
  brier: number;
  logLoss: number;
  auc: number;
}

export function score(ps: number[], ys: boolean[]): Scores {
  const n = ps.length;
  const eps = 1e-6;
  let brier = 0;
  let ll = 0;
  for (let i = 0; i < n; i++) {
    const p = Math.min(1 - eps, Math.max(eps, ps[i]));
    brier += (ps[i] - (ys[i] ? 1 : 0)) ** 2;
    ll += -(ys[i] ? Math.log(p) : Math.log(1 - p));
  }
  // AUC by rank: the chance a random right answer was predicted higher than a random wrong one.
  const idx = ps.map((p, i) => i).sort((a, b) => ps[a] - ps[b]);
  let rankSum = 0;
  let pos = 0;
  for (let r = 0; r < n; ) {
    let e = r;
    while (e + 1 < n && ps[idx[e + 1]] === ps[idx[r]]) e++;
    const avg = (r + e) / 2 + 1;
    for (let k = r; k <= e; k++) if (ys[idx[k]]) {
      rankSum += avg;
      pos++;
    }
    r = e + 1;
  }
  const neg = n - pos;
  const auc = pos && neg ? (rankSum - (pos * (pos + 1)) / 2) / (pos * neg) : 0.5;
  return { n, brier: n ? brier / n : 0, logLoss: n ? ll / n : 0, auc };
}

export const PREDICTORS = ["estimate", "BKT", "memory model", "memory, no decay", "memory, no help", "memory, no prerequisites"] as const;
export type Predictor = (typeof PREDICTORS)[number];
const VARIANTS: Record<string, Partial<MemoryParams>> = {
  "memory model": {},
  "memory, no decay": { decay: false },
  "memory, no help": { learnFromHelp: false },
  "memory, no prerequisites": { prereqPrior: false },
};
export const GAPS = ["first answer", "same day", "1-7 days", "over 7 days"] as const;

export interface LearningResult {
  world: string;
  learners: number;
  overall: Record<Predictor, Scores>;
  byGap: Record<(typeof GAPS)[number], Record<Predictor, Scores>>;
  /** Only the second half of each learner's answers, the predictions that come with a history. */
  later: Record<Predictor, Scores>;
}

/** Simulates `learners` study histories in `world` and scores every predictor on the same unaided answers. */
export function scoreLearning(world: World, learners: number, seed: number, skills = 8): LearningResult {
  const rand = rng(seed);
  const rows: { p: Record<Predictor, number>; y: boolean; gap: (typeof GAPS)[number]; later: boolean }[] = [];
  for (let k = 0; k < learners; k++) {
    const course = randomCourse(skills, rand);
    const l = makeLearner(course, world, rand, SIM_START);
    const h = studyHistory(course, l, world, rand, SIM_START);
    const prereqs = Object.fromEntries(course.skills.map((s) => [s.n, s.prereqs]));
    const bkt = new Map(bktAll(h.attempts, { options: h.options }).flatMap((t) => t.steps.map((s) => [s.attempt, s] as const)));
    const mem: Record<string, Map<string, number>> = {};
    for (const [name, params] of Object.entries(VARIANTS)) mem[name] = new Map(memoryReplay(h.attempts, { params, options: h.options, prereqs, taught: h.taught }).steps.map((s) => [s.attempt, s.pCorrect]));
    const obs = h.attempts.filter((a) => bkt.has(a.id));
    const prevOn: Record<number, number> = {};
    const lastAt = new Map<string, number>();
    for (const a of h.attempts) {
      lastAt.set(a.id, prevOn[a.skill] ?? -1);
      prevOn[a.skill] = Date.parse(a.timestamp);
    }
    obs.forEach((a, i) => {
      const s = bkt.get(a.id)!;
      const before = lastAt.get(a.id)!;
      const days = before < 0 ? -1 : (Date.parse(a.timestamp) - before) / 86_400_000;
      const gap = days < 0 ? "first answer" : days < 0.5 ? "same day" : days <= 7 ? "1-7 days" : "over 7 days";
      rows.push({
        p: { estimate: s.estimate, BKT: s.pCorrect, ...(Object.fromEntries(Object.keys(VARIANTS).map((v) => [v, mem[v].get(a.id)!])) as Record<string, number>) } as Record<Predictor, number>,
        y: s.correct,
        gap,
        later: i >= obs.length / 2,
      });
    });
  }
  const table = (rs: typeof rows): Record<Predictor, Scores> => Object.fromEntries(PREDICTORS.map((p) => [p, score(rs.map((r) => r.p[p]), rs.map((r) => r.y))])) as Record<Predictor, Scores>;
  return {
    world: world.name,
    learners,
    overall: table(rows),
    byGap: Object.fromEntries(GAPS.map((g) => [g, table(rows.filter((r) => r.gap === g))])) as LearningResult["byGap"],
    later: table(rows.filter((r) => r.later)),
  };
}

// ---------- placement ----------

export const STRATEGIES = ["one per subskill (current)", "one per subskill + graph", "adaptive, answers only", "adaptive + confidence", "adaptive + self-rating", "adaptive + both", "adaptive, half the questions"] as const;
export type Strategy = (typeof STRATEGIES)[number];

export interface PlacementScores {
  questions: number;
  /** Share of subskills classified right (P(known) ≥ 0.5 against the truth). */
  accuracy: number;
  brier: number;
  /** Share of learners whose start is right: truly not known, every prerequisite truly known. */
  start: number;
}

export interface PlacementResult {
  world: string;
  learners: number;
  skills: number;
  strategies: Record<Strategy, PlacementScores>;
}

/** Simulates placement for `learners` learners and scores each strategy against what they truly know. */
export function scorePlacement(world: World, learners: number, seed: number, skills = 10, params: Partial<PlacementParams> = {}, only?: Strategy[]): PlacementResult {
  const rand = rng(seed);
  const sums = Object.fromEntries(STRATEGIES.map((s) => [s, { questions: 0, accuracy: 0, brier: 0, start: 0 }])) as Record<Strategy, PlacementScores>;
  for (let k = 0; k < learners; k++) {
    const course: Course = randomCourse(skills, rand);
    const l = makeLearner(course, world, rand, SIM_START);
    const bank = placementBank(course, world, rand);
    const truth = Object.fromEntries(course.skills.map((s) => [s.n, availableNow(l, s.n, SIM_START)]));
    const self: Record<number, SelfRating> = Object.fromEntries(course.skills.map((s) => [s.n, selfRate(l, s.n, world, rand, SIM_START)]));
    // Answers are drawn once per item, so every strategy sees the same learner answering the same way.
    const answers = new Map(bank.map((it) => [it.id, respond(l, it.skill, it.options, SIM_START, world, rand)]));
    const obsOf = (id: string): PlacementObs => {
      const it = bank.find((b) => b.id === id)!;
      const r = answers.get(id)!;
      return { itemId: id, skill: it.skill, outcome: r.outcome, confidence: r.confidence, options: it.options };
    };
    const record = (s: Strategy, marg: Record<number, number>, asked: number): void => {
      const t = sums[s];
      t.questions += asked;
      let acc = 0;
      let br = 0;
      for (const sk of course.skills) {
        acc += Number(marg[sk.n] >= 0.5 === truth[sk.n]);
        br += (marg[sk.n] - (truth[sk.n] ? 1 : 0)) ** 2;
      }
      t.accuracy += acc / skills;
      t.brier += br / skills;
      const st = placementStart(course.skills, marg);
      const ok = st === null ? course.skills.every((sk) => truth[sk.n]) : !truth[st] && course.skills.find((sk) => sk.n === st)!.prereqs.every((p) => truth[p]);
      t.start += Number(ok);
    };
    // The current placement: the first question of each subskill, right means known.
    const firsts = course.skills.map((s) => obsOf(`P${s.n}.0`));
    record("one per subskill (current)", Object.fromEntries(firsts.map((o) => [o.skill, o.outcome === "correct" ? 1 : 0])), firsts.length);
    const noExtras = { ...params, useConfidence: false, useSelfRating: false };
    record("one per subskill + graph", placementPosterior(course.skills, firsts, { params: noExtras }).marginals, firsts.length);
    const adaptive = (s: Strategy, p: Partial<PlacementParams>, ratings?: Record<number, SelfRating>): void => {
      if (only && !only.includes(s)) return;
      const obs: PlacementObs[] = [];
      for (;;) {
        const c = nextPlacementItem(course.skills, bank, obs, { params: p, selfRatings: ratings });
        if (!c.item) {
          record(s, c.posterior.marginals, obs.length);
          return;
        }
        obs.push(obsOf(c.item.id));
      }
    };
    adaptive("adaptive, answers only", noExtras);
    adaptive("adaptive + confidence", { ...noExtras, useConfidence: true });
    adaptive("adaptive + self-rating", { ...noExtras, useSelfRating: true }, self);
    adaptive("adaptive + both", { ...params, useConfidence: true, useSelfRating: true }, self);
    adaptive("adaptive, half the questions", { ...noExtras, budget: Math.ceil(skills / 2) });
  }
  for (const s of STRATEGIES) for (const k of Object.keys(sums[s]) as (keyof PlacementScores)[]) sums[s][k] /= learners;
  return { world: world.name, learners, skills, strategies: sums };
}
