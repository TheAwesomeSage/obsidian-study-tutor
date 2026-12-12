// A memory-and-knowledge model of the learner, in shadow mode like bkt.ts. Nothing reads it to
// choose a step or move a level: it is traced over the same unaided answers as BKT and the plain
// estimate, and scored against what happened next, so it can be judged before anything relies on it.
//
// It separates two things the other numbers run together:
//   knowing    P(known): the idea has been learned at all (BKT's latent state).
//   retrieving R: the chance a learned idea can be brought back now, after a gap. It falls with
//              the days since the idea was last used, at a rate set by a stability S, as in FSRS:
//              R = (1 + days / (9 S))^-1, so R is 0.9 when days = S.
// An answer is right when the idea is known and retrieved (less a slip), or by a guess.
//
// Three further sources of information, each one switchable for ablation:
//   - Help teaches. A helped answer, a shown answer or a lesson is not an observation, but it is a
//     chance to learn (BKT ignores it), and it refreshes the memory clock.
//   - Spacing. A success after a longer gap (lower R) grows stability more than one on the same day.
//   - Prerequisites. A concept met for the first time starts from a prior set by how well its
//     prerequisites are known now, or from a placement estimate when there is one.
//
// It is a behavioural model fitted to nothing: answers, help and timestamps are all it sees, and the
// parameters below are fixed starting values. "Memory" and "knowing" are names for two latent
// numbers, not measurements of a brain. Pure functions, no Obsidian imports.

import { Attempt, skillEvidence } from "./evidence";
import { baseQuestionId } from "./families";

export interface MemoryParams {
  /** Prior P(known) for a concept with no prerequisites, before anything is observed. */
  pInit: number;
  /** Prior P(known) bounds for a concept with prerequisites: low when they are unknown, high when known. */
  pInitPrereqLow: number;
  pInitPrereqHigh: number;
  /** Chance an unknown concept becomes known from marked feedback on an unaided answer. */
  pLearn: number;
  /** Chance it becomes known from help: a helped answer, a shown answer or a lesson. */
  pLearnHelp: number;
  pSlip: number;
  /** Guess for open answers; multiple choice uses at least 1/options. */
  pGuess: number;
  /** Stability, in days, after the first learning event. */
  stability0: number;
  /** Stability growth on a success: S × (1 + growth × (1 − R)). Zero growth on the same day, more after a gap. */
  growth: number;
  /** Stability multiplier after a lapse (a wrong unaided answer). */
  lapse: number;
  /** Switches, for ablation. */
  decay: boolean;
  learnFromHelp: boolean;
  prereqPrior: boolean;
}

/** Fixed starting values, not fitted to anyone. The BKT-shared ones match BKT_DEFAULTS. */
export const MEMORY_DEFAULTS: MemoryParams = {
  pInit: 0.3,
  pInitPrereqLow: 0.1,
  pInitPrereqHigh: 0.45,
  pLearn: 0.15,
  pLearnHelp: 0.2,
  pSlip: 0.1,
  pGuess: 0.2,
  stability0: 2,
  growth: 4,
  lapse: 0.5,
  decay: true,
  learnFromHelp: true,
  prereqPrior: true,
};

export const MEMORY_LABEL = "Memory model (shadow, not used for decisions)";

const DAY = 86_400_000;
const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));

/** FSRS-style retrievability after `days` at stability `s`. */
export const retrievability = (days: number, s: number): number => (days <= 0 ? 1 : 1 / (1 + days / (9 * Math.max(0.01, s))));

export interface ConceptMemory {
  pKnown: number;
  stability: number;
  /** When the memory was last refreshed, or null when it never was here (knowledge from before). */
  last: string | null;
  started: boolean;
}

export interface MemoryStepRecord {
  skill: number;
  attempt: string;
  at: string;
  correct: boolean;
  guess: number;
  /** Before the answer: P(known), R, and the predicted chance of a fully correct answer. */
  pKnown: number;
  retrievability: number;
  pCorrect: number;
  confidence: number | null;
}

export interface MemoryReplay {
  params: MemoryParams;
  steps: MemoryStepRecord[];
  /** State after the last event, per subskill. */
  concepts: Record<number, ConceptMemory>;
}

export interface MemoryInputs {
  params?: Partial<MemoryParams>;
  /** Option counts of multiple-choice questions by id (bkt.ts mcqOptions). */
  options?: Record<string, number>;
  /** Direct prerequisites per subskill (formats.ts prereqMap). */
  prereqs?: Record<number, number[]>;
  /** The day a lesson on each subskill was first delivered: a learning event. */
  taught?: Record<number, string>;
  /** P(known) from an adaptive placement, used as the starting prior where given. */
  placement?: Record<number, number>;
  /** Predict at this time when reading the state out. Defaults to the last event. */
  now?: string;
}

const byTime = (a: { at: string }, b: { at: string }): number => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0);

/**
 * The attempt ids that are independent data points, exactly as skillEvidence counts them (the
 * same test bkt.ts uses). Everything else on the subskill is help, exposure or not evidence.
 */
export function observationIds(attempts: Attempt[], skill: number): Set<string> {
  const mine = attempts.filter((a) => a.skill === skill && !a.probe).sort((a, b) => (a.timestamp < b.timestamp ? -1 : a.timestamp > b.timestamp ? 1 : 0));
  const out = new Set<string>();
  let prev = 0;
  for (let i = 0; i < mine.length; i++) {
    const n = skillEvidence(mine.slice(0, i + 1), skill).independent;
    if (n > prev) out.add(mine[i].id);
    prev = n;
  }
  return out;
}

/** Days between two ISO timestamps (0 when either is missing or the order is reversed). */
const daysBetween = (from: string | null, to: string): number => (from ? Math.max(0, (Date.parse(to) - Date.parse(from)) / DAY) : 0);

/** P(known) and R of one concept at `at`. Untouched concepts count as fully retrievable: nothing says when they were learned. */
function readOut(c: ConceptMemory, at: string, p: MemoryParams): { pKnown: number; r: number } {
  return { pKnown: c.pKnown, r: p.decay && c.last ? retrievability(daysBetween(c.last, at), c.stability) : 1 };
}

/** The predicted chance of a fully correct unaided answer now. */
export function predictCorrect(c: ConceptMemory, at: string, p: MemoryParams, guess = p.pGuess): number {
  const { pKnown, r } = readOut(c, at, p);
  const avail = pKnown * r;
  return avail * (1 - p.pSlip) + (1 - avail) * guess;
}

/**
 * Replays every subskill's attempts together in time order, so a concept's starting prior can read
 * its prerequisites as they stood when it was first met. Probes, disputed and unmarked answers
 * change nothing; independent answers are predicted, then observed; other marked answers, and
 * lessons, are learning events.
 */
export function memoryReplay(attempts: Attempt[], inputs: MemoryInputs = {}): MemoryReplay {
  const p: MemoryParams = { ...MEMORY_DEFAULTS, ...inputs.params };
  const skills = [...new Set(attempts.map((a) => a.skill).filter((n) => n > 0))];
  for (const k of Object.keys(inputs.taught ?? {})) if (!skills.includes(Number(k))) skills.push(Number(k));
  const observed = new Set<string>();
  for (const n of skills) for (const id of observationIds(attempts, n)) observed.add(id);
  type Event = { at: string; skill: number; kind: "obs" | "help"; a?: Attempt };
  const events: Event[] = [];
  for (const a of attempts) {
    if (a.skill <= 0 || a.probe || a.verification === "disputed") continue;
    if (observed.has(a.id)) events.push({ at: a.timestamp, skill: a.skill, kind: "obs", a });
    else if (a.result !== "ungraded" || a.answerExposed || a.assisted) events.push({ at: a.timestamp, skill: a.skill, kind: "help", a });
  }
  for (const [k, d] of Object.entries(inputs.taught ?? {})) if (d) events.push({ at: d.length === 10 ? `${d}T00:00:00.000Z` : d, skill: Number(k), kind: "help" });
  events.sort(byTime);

  const concepts: Record<number, ConceptMemory> = {};
  const get = (n: number, at: string): ConceptMemory => {
    let c = concepts[n];
    if (!c) {
      c = concepts[n] = { pKnown: prior(n, at), stability: p.stability0, last: null, started: false };
    }
    return c;
  };
  const prior = (n: number, at: string): number => {
    const placed = inputs.placement?.[n];
    if (typeof placed === "number" && Number.isFinite(placed)) return clamp01(placed);
    const pre = p.prereqPrior ? (inputs.prereqs?.[n] ?? []).filter((x) => x !== n) : [];
    if (!pre.length) return p.pInit;
    // The weakest prerequisite, as available now, bounds what can be built on it.
    const weakest = Math.min(...pre.map((x) => {
      const c = concepts[x];
      if (!c) return inputs.placement?.[x] ?? p.pInit;
      const o = readOut(c, at, p);
      return o.pKnown * o.r;
    }));
    return p.pInitPrereqLow + (p.pInitPrereqHigh - p.pInitPrereqLow) * clamp01(weakest);
  };
  const refresh = (c: ConceptMemory, at: string): void => {
    if (!c.started) c.stability = p.stability0;
    c.started = true;
    c.last = at;
  };

  const steps: MemoryStepRecord[] = [];
  for (const e of events) {
    const c = get(e.skill, e.at);
    if (e.kind === "help") {
      if (p.learnFromHelp) {
        c.pKnown += (1 - c.pKnown) * p.pLearnHelp;
        refresh(c, e.at);
      }
      continue;
    }
    const a = e.a!;
    const correct = a.result === "correct";
    const options = inputs.options?.[baseQuestionId(a.questionId)] ?? 0;
    const guess = options >= 2 ? Math.max(p.pGuess, 1 / options) : p.pGuess;
    const { pKnown, r } = readOut(c, e.at, p);
    const pCorrect = pKnown * r * (1 - p.pSlip) + (1 - pKnown * r) * guess;
    steps.push({ skill: e.skill, attempt: a.id, at: e.at, correct, guess, pKnown, retrievability: r, pCorrect, confidence: a.confidence });
    // Three states before the answer: known and retrieved, known but not retrieved, not known.
    const kr = pKnown * r * (correct ? 1 - p.pSlip : p.pSlip);
    const kf = pKnown * (1 - r) * (correct ? guess : 1 - guess);
    const u = (1 - pKnown) * (correct ? guess : 1 - guess);
    const z = kr + kf + u;
    const known = z > 0 ? (kr + kf) / z : pKnown;
    c.pKnown = known + (1 - known) * p.pLearn;
    if (c.started) c.stability = correct ? c.stability * (1 + p.growth * (1 - r)) : Math.max(0.25, c.stability * p.lapse);
    refresh(c, e.at);
  }
  return { params: p, steps, concepts };
}

/** P(known), R and P(correct) for every traced subskill at `at`. */
export function memoryNow(replay: MemoryReplay, at: string): Record<number, { pKnown: number; retrievability: number; pCorrect: number }> {
  const out: Record<number, { pKnown: number; retrievability: number; pCorrect: number }> = {};
  for (const [k, c] of Object.entries(replay.concepts)) {
    const o = readOut(c, at, replay.params);
    out[Number(k)] = { pKnown: o.pKnown, retrievability: o.r, pCorrect: predictCorrect(c, at, replay.params) };
  }
  return out;
}

const brier = (xs: { p: number; y: boolean }[]): number | null => (xs.length ? xs.reduce((s, x) => s + (x.p - (x.y ? 1 : 0)) ** 2, 0) / xs.length : null);

/** Brier score of the memory model's predictions over its own observations. */
export const memoryBrier = (r: MemoryReplay): number | null => brier(r.steps.map((s) => ({ p: s.pCorrect, y: s.correct })));

/** "Memory model (shadow, not used for decisions): P(known) 0.82, recall now 0.71". */
export function memoryLine(r: MemoryReplay, skill: number, at: string): string {
  const c = r.concepts[skill];
  if (!c) return `${MEMORY_LABEL}: no answers or lessons yet`;
  const o = readOut(c, at, r.params);
  return `${MEMORY_LABEL}: P(known) ${o.pKnown.toFixed(2)}, recall now ${(o.pKnown * o.r).toFixed(2)}`;
}
