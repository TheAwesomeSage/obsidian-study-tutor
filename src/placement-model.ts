// Adaptive placement: which question to ask next, and what the answers so far imply about every
// subskill, not only the one asked about.
//
// The course's prerequisite graph is read as a Bayesian network over "known" / "not known":
// a subskill with no prerequisites is known with probability pRoot; one whose prerequisites are all
// known, with pReady; one with any prerequisite unknown, only with pLeak (people do pick up
// advanced ideas out of order, so it is never zero). Each answer is evidence about its own subskill
// through a slip/guess likelihood (a skip says more than a wrong answer; multiple choice guesses at
// 1/options). Optional weaker evidence: the confidence given with an answer, and a self-rating per
// subskill before placement starts. The posterior is sampled by Gibbs sampling with a fixed seed,
// so the same answers always give the same result.
//
// A right answer on an advanced subskill then raises its prerequisites; a wrong one on a basic
// subskill lowers what builds on it. The next question is the one whose answer is expected to
// remove the most uncertainty over the whole graph, so placement asks where it learns most (often
// the middle of a chain) and stops when every subskill is settled or the budget is spent.
//
// This is knowledge-space-style placement in a small form. Its output is an estimate for choosing
// where to start: it is not evidence of mastery, and nothing here sets a level. Pure functions.

export interface PlacementSkill {
  n: number;
  prereqs: number[];
}

export interface PlacementItem {
  id: string;
  skill: number;
  /** Number of options for multiple choice; 0 for a short answer. */
  options: number;
  family?: string;
}

export type PlacementOutcome = "correct" | "incorrect" | "skipped";

export interface PlacementObs {
  itemId: string;
  skill: number;
  outcome: PlacementOutcome;
  /** Confidence from 0 to 1 given with the answer, or null. */
  confidence?: number | null;
  /** Options of the item answered (0 for short answer). */
  options: number;
}

/** A self-rating before placement: 0 never met it, 1 heard of it, 2 can use it with help, 3 confident. */
export type SelfRating = 0 | 1 | 2 | 3;

export interface PlacementParams {
  pRoot: number;
  pReady: number;
  pLeak: number;
  pSlip: number;
  /** Guess on a short answer. */
  pGuessShort: number;
  /** Guess on multiple choice: at least 1/options, and at least this, since people rule options out. */
  pGuessMcq: number;
  /** A learner who knows it says "skip" this often; one who does not, this often. */
  pSkipKnown: number;
  pSkipUnknown: number;
  useConfidence: boolean;
  useSelfRating: boolean;
  /** Stop once every subskill's P(known) is outside [settledLow, settledHigh]. */
  settledLow: number;
  settledHigh: number;
  /** At most this many questions on one subskill. */
  perSkill: number;
  /** At most this many questions in all. */
  budget: number;
  /** Stop when the best question is expected to remove less than this many bits. */
  minGain: number;
  samples: number;
  seed: number;
}

export const PLACEMENT_DEFAULTS: PlacementParams = {
  pRoot: 0.5,
  pReady: 0.6,
  pLeak: 0.05,
  pSlip: 0.1,
  pGuessShort: 0.05,
  pGuessMcq: 0.3,
  pSkipKnown: 0.03,
  pSkipUnknown: 0.4,
  useConfidence: true,
  useSelfRating: true,
  settledLow: 0.1,
  settledHigh: 0.9,
  perSkill: 3,
  budget: 20,
  minGain: 0.02,
  samples: 1500,
  seed: 1,
};

/** Confidence and self-ratings are weak, often miscalibrated signals: likelihoods are kept close. */
const CONF_LIK = { high: { known: 0.55, unknown: 0.3 }, low: { known: 0.15, unknown: 0.35 } };
const SELF_LIK: Record<SelfRating, { known: number; unknown: number }> = {
  0: { known: 0.08, unknown: 0.4 },
  1: { known: 0.2, unknown: 0.3 },
  2: { known: 0.35, unknown: 0.2 },
  3: { known: 0.37, unknown: 0.1 },
};

const guessOf = (p: PlacementParams, options: number): number => (options >= 2 ? Math.max(1 / options, p.pGuessMcq) : p.pGuessShort);

/** Likelihood of an answer given known (k = true) or not. */
export function answerLikelihood(o: Pick<PlacementObs, "outcome" | "options" | "confidence">, known: boolean, p: PlacementParams): number {
  const g = guessOf(p, o.options);
  const skip = known ? p.pSkipKnown : p.pSkipUnknown;
  let lik: number;
  if (o.outcome === "skipped") lik = skip;
  else if (known) lik = (1 - skip) * (o.outcome === "correct" ? 1 - p.pSlip : p.pSlip);
  else lik = (1 - skip) * (o.outcome === "correct" ? g : 1 - g);
  const c = o.confidence;
  if (p.useConfidence && o.outcome !== "skipped" && typeof c === "number") {
    if (c >= 0.75) lik *= known ? CONF_LIK.high.known : CONF_LIK.high.unknown;
    else if (c <= 0.25) lik *= known ? CONF_LIK.low.known : CONF_LIK.low.unknown;
  }
  return lik;
}

/** A small seeded generator (mulberry32), so sampling is repeatable. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Net {
  ns: number[];
  index: Map<number, number>;
  parents: number[][];
  children: number[][];
}

function net(skills: PlacementSkill[]): Net {
  const ns = skills.map((s) => s.n);
  const index = new Map(ns.map((n, i) => [n, i]));
  const parents = skills.map((s) => [...new Set(s.prereqs)].filter((x) => x !== s.n && index.has(x)).map((x) => index.get(x)!));
  const children: number[][] = ns.map(() => []);
  parents.forEach((ps, i) => ps.forEach((j) => children[j].push(i)));
  return { ns, index, parents, children };
}

/** P(x_i = 1 | parents) under the network. */
const condKnown = (g: Net, x: Uint8Array, i: number, p: PlacementParams): number => (g.parents[i].length === 0 ? p.pRoot : g.parents[i].every((j) => x[j] === 1) ? p.pReady : p.pLeak);

export interface PlacementPosterior {
  /** P(known) per subskill. */
  marginals: Record<number, number>;
  /** The joint samples (one row per sample, 0/1 per subskill in `order`), for computing expected gains. */
  samples: Uint8Array[];
  order: number[];
  /** Pair counts, filled in on first use by expectedGain. */
  pairs?: Float64Array;
}

/** Log-likelihood ratio, known vs not, of everything observed about each subskill. */
function evidenceLlr(g: Net, obs: PlacementObs[], self: Record<number, SelfRating> | undefined, p: PlacementParams): Float64Array {
  const llr = new Float64Array(g.ns.length);
  for (const o of obs) {
    const i = g.index.get(o.skill);
    if (i === undefined) continue;
    llr[i] += Math.log(answerLikelihood(o, true, p)) - Math.log(answerLikelihood(o, false, p));
  }
  if (p.useSelfRating && self) {
    for (const [k, r] of Object.entries(self)) {
      const i = g.index.get(Number(k));
      const l = SELF_LIK[r as SelfRating];
      if (i !== undefined && l) llr[i] += Math.log(l.known) - Math.log(l.unknown);
    }
  }
  return llr;
}

/** Samples the posterior over which subskills are known, given the answers so far. */
export function placementPosterior(skills: PlacementSkill[], obs: PlacementObs[], opts: { params?: Partial<PlacementParams>; selfRatings?: Record<number, SelfRating> } = {}): PlacementPosterior {
  const p: PlacementParams = { ...PLACEMENT_DEFAULTS, ...opts.params };
  const g = net(skills);
  const n = g.ns.length;
  const llr = evidenceLlr(g, obs, opts.selfRatings, p);
  const rand = rng(p.seed);
  const chains = 6;
  const burn = 40;
  const per = Math.ceil(p.samples / chains);
  const samples: Uint8Array[] = [];
  const logit = (q: number): number => Math.log(q) - Math.log(1 - q);
  for (let c = 0; c < chains; c++) {
    const x = new Uint8Array(n);
    for (let i = 0; i < n; i++) x[i] = rand() < 0.5 ? 1 : 0;
    for (let sweep = 0; sweep < burn + per; sweep++) {
      for (let i = 0; i < n; i++) {
        // Log-odds of x_i = 1 given everything else: its own prior, its children's factors, its evidence.
        x[i] = 1;
        let lo = logit(condKnown(g, x, i, p)) + llr[i];
        let on = 0;
        let off = 0;
        for (const ch of g.children[i]) {
          const q1 = condKnown(g, x, ch, p);
          on += Math.log(x[ch] ? q1 : 1 - q1);
        }
        x[i] = 0;
        for (const ch of g.children[i]) {
          const q0 = condKnown(g, x, ch, p);
          off += Math.log(x[ch] ? q0 : 1 - q0);
        }
        lo += on - off;
        x[i] = rand() < 1 / (1 + Math.exp(-lo)) ? 1 : 0;
      }
      if (sweep >= burn) samples.push(x.slice());
    }
  }
  const marginals: Record<number, number> = {};
  g.ns.forEach((k, i) => (marginals[k] = samples.reduce((s, row) => s + row[i], 0) / samples.length));
  return { marginals, samples, order: g.ns };
}

const h2 = (q: number): number => (q <= 0 || q >= 1 ? 0 : -(q * Math.log2(q) + (1 - q) * Math.log2(1 - q)));

/** Total uncertainty, in bits, summed over subskills. */
export const totalEntropy = (marginals: Record<number, number>): number => Object.values(marginals).reduce((s, q) => s + h2(q), 0);

/**
 * How often each pair of subskills is known together across the samples: entry i*n+j counts the
 * samples with both i and j known (the diagonal counts i alone). Computed once per posterior, it
 * makes the expected gain of every candidate question cheap.
 */
function cooccurrence(post: PlacementPosterior): Float64Array {
  if (post.pairs) return post.pairs;
  const n = post.order.length;
  const c = new Float64Array(n * n);
  for (const row of post.samples) {
    for (let i = 0; i < n; i++) {
      if (!row[i]) continue;
      const base = i * n;
      for (let j = 0; j < n; j++) if (row[j]) c[base + j] += 1;
    }
  }
  post.pairs = c;
  return c;
}

/**
 * The expected drop in total uncertainty from asking `item`, by reweighting the current samples
 * for each possible answer (right, wrong, skipped): samples where its subskill is known take the
 * "known" likelihood, the rest the "not known" one.
 */
export function expectedGain(post: PlacementPosterior, item: PlacementItem, params: Partial<PlacementParams> = {}): number {
  const p: PlacementParams = { ...PLACEMENT_DEFAULTS, ...params, useConfidence: false };
  const i = post.order.indexOf(item.skill);
  const total = post.samples.length;
  if (i < 0 || !total) return 0;
  const n = post.order.length;
  const pairs = cooccurrence(post);
  const ones = pairs[i * n + i];
  const zeros = total - ones;
  const before = totalEntropy(post.marginals);
  let after = 0;
  for (const outcome of ["correct", "incorrect", "skipped"] as PlacementOutcome[]) {
    const o = { outcome, options: item.options, confidence: null };
    const lk = answerLikelihood(o, true, p);
    const lu = answerLikelihood(o, false, p);
    const wsum = lk * ones + lu * zeros;
    if (wsum <= 0) continue;
    let hy = 0;
    for (let j = 0; j < n; j++) {
      const both = pairs[i * n + j];
      const known = pairs[j * n + j];
      // Samples with j known: those with i known too, and those with i not known.
      hy += h2((lk * both + lu * (known - both)) / wsum);
    }
    after += (wsum / total) * hy;
  }
  return Math.max(0, before - after);
}

export interface PlacementChoice {
  item: PlacementItem | null;
  /** Why placement continues or stops, in a sentence. */
  reason: string;
  gain: number;
  posterior: PlacementPosterior;
}

/**
 * The next question to ask, or null with the reason placement is done. Items already asked are
 * not asked again; a subskill is asked at most `perSkill` times, preferring a family not yet used.
 */
export function nextPlacementItem(skills: PlacementSkill[], items: PlacementItem[], obs: PlacementObs[], opts: { params?: Partial<PlacementParams>; selfRatings?: Record<number, SelfRating> } = {}): PlacementChoice {
  const p: PlacementParams = { ...PLACEMENT_DEFAULTS, ...opts.params };
  const posterior = placementPosterior(skills, obs, opts);
  const done = (reason: string): PlacementChoice => ({ item: null, reason, gain: 0, posterior });
  if (obs.length >= p.budget) return done(`asked the most questions placement allows (${p.budget})`);
  if (Object.values(posterior.marginals).every((q) => q <= p.settledLow || q >= p.settledHigh)) return done("every subskill is settled one way or the other");
  const asked = new Set(obs.map((o) => o.itemId));
  const perSkill = new Map<number, number>();
  for (const o of obs) perSkill.set(o.skill, (perSkill.get(o.skill) ?? 0) + 1);
  const usedFamilies = new Set(obs.map((o) => items.find((it) => it.id === o.itemId)?.family).filter((f): f is string => !!f));
  let best: PlacementItem | null = null;
  let bestGain = -1;
  const seenSkill = new Set<number>();
  // One candidate per subskill: an unasked item, from an unused family where there is one.
  const ordered = [...items].sort((a, b) => Number(!!a.family && usedFamilies.has(a.family)) - Number(!!b.family && usedFamilies.has(b.family)));
  for (const it of ordered) {
    if (asked.has(it.id) || seenSkill.has(it.skill) || (perSkill.get(it.skill) ?? 0) >= p.perSkill) continue;
    const q = posterior.marginals[it.skill];
    if (q === undefined || q <= p.settledLow || q >= p.settledHigh) continue;
    seenSkill.add(it.skill);
    const gain = expectedGain(posterior, it, p);
    if (gain > bestGain) {
      best = it;
      bestGain = gain;
    }
  }
  if (!best) return done("no unasked question is left on an unsettled subskill");
  if (bestGain < p.minGain) return done(`the best remaining question would tell little (${bestGain.toFixed(2)} bits)`);
  return { item: best, reason: `expected to remove ${bestGain.toFixed(2)} bits of uncertainty`, gain: bestGain, posterior };
}

/**
 * Where to start: the first subskill, in prerequisite order, that is probably not known while
 * every prerequisite probably is (the outer fringe of what is known). Null when all look known.
 */
export function placementStart(skills: PlacementSkill[], marginals: Record<number, number>, threshold = 0.5): number | null {
  const known = (n: number): boolean => (marginals[n] ?? 0) >= threshold;
  const fringe = skills.filter((s) => !known(s.n) && s.prereqs.every((x) => x === s.n || !(x in marginals) || known(x)));
  // Card order is teaching order, so the earliest fringe subskill comes first.
  if (fringe.length) return fringe.sort((a, b) => a.n - b.n)[0].n;
  const unknown = skills.filter((s) => !known(s.n));
  return unknown.length ? unknown.sort((a, b) => a.n - b.n)[0].n : null;
}
