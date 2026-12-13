// The maths kit: Riemann sums, Newton's method, Taylor polynomials, 2×2 linear maps and dice
// probability. Each scene steps through a sequence (more rectangles, another iteration, a higher
// degree, more rolls) and uses the same drawing as the physics kit. Pure, deterministic, no DOM.

import { fmt, vec, type Scene, type Shape, type Vec2 } from "./physics";

const curve = (f: (x: number) => number, a: number, b: number, n = 200): Vec2[] =>
  Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n).map((x) => vec(x, f(x))).filter((p) => Number.isFinite(p.y));
const axes = (view: [number, number, number, number]): Shape => ({ kind: "axes", x: [view[0], view[2]], y: [view[1], view[3]] });
const fit = (ys: number[], pad = 0.15): [number, number] => {
  const ok = ys.filter(Number.isFinite);
  let lo = Math.min(0, ...ok), hi = Math.max(0, ...ok);
  if (hi - lo < 1e-9) { hi += 1; lo -= 1; }
  const p = (hi - lo) * pad;
  return [lo - p, hi + p];
};

// ----- Riemann sums -----
export type RiemannFunction = "x^2" | "sin(x)" | "exp(x)" | "1/x" | "sqrt(x)";
export type RiemannRule = "left" | "right" | "midpoint" | "trapezoid";
export interface RiemannSettings { function: RiemannFunction; a: number; b: number; n: number; rule: RiemannRule }
export const RIEMANN: Record<RiemannFunction, { f: (x: number) => number; F: (x: number) => number }> = {
  "x^2": { f: (x) => x * x, F: (x) => (x * x * x) / 3 },
  "sin(x)": { f: Math.sin, F: (x) => -Math.cos(x) },
  "exp(x)": { f: Math.exp, F: Math.exp },
  "1/x": { f: (x) => 1 / x, F: Math.log },
  "sqrt(x)": { f: Math.sqrt, F: (x) => (2 / 3) * x ** 1.5 },
};
export function riemannSum(s: Omit<RiemannSettings, "n">, n: number): number {
  const { f } = RIEMANN[s.function], h = (s.b - s.a) / n;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const x0 = s.a + i * h, x1 = x0 + h;
    sum += s.rule === "left" ? f(x0) : s.rule === "right" ? f(x1) : s.rule === "midpoint" ? f((x0 + x1) / 2) : (f(x0) + f(x1)) / 2;
  }
  return sum * h;
}
export const exactIntegral = (s: Pick<RiemannSettings, "function" | "a" | "b">) => RIEMANN[s.function].F(s.b) - RIEMANN[s.function].F(s.a);
export function riemannScene(s: RiemannSettings): Scene {
  const { f } = RIEMANN[s.function];
  const ns = Array.from({ length: s.n }, (_, i) => i + 1), sums = ns.map((n) => riemannSum(s, n)), exact = exactIntegral(s);
  const pts = curve(f, s.a, s.b);
  const [lo, hi] = fit(pts.map((p) => p.y));
  const w = s.b - s.a, view: [number, number, number, number] = [s.a - w * 0.08, lo, s.b + w * 0.08, hi];
  return {
    fill: true,
    t: ns, tLabel: "number of strips n", view, assumptions: `${s.rule} rule on [${s.a}, ${s.b}]; the exact integral is ${fmt(exact)}. Shaded strips count as negative below the axis.`,
    frame: (i) => {
      const n = ns[i], h = w / n, out: Shape[] = [axes(view)];
      for (let k = 0; k < n; k++) {
        const x0 = s.a + k * h, x1 = x0 + h;
        if (s.rule === "trapezoid") out.push({ kind: "polygon", points: [vec(x0, 0), vec(x0, f(x0)), vec(x1, f(x1)), vec(x1, 0)], tone: 0 });
        else { const y = s.rule === "left" ? f(x0) : s.rule === "right" ? f(x1) : f((x0 + x1) / 2); out.push({ kind: "rect", from: vec(x0, 0), to: vec(x1, y), tone: 0 }); }
      }
      out.push({ kind: "path", points: pts, tone: 2 });
      return out;
    },
    series: {
      sum: [{ name: "Approximation", unit: "", values: sums, tone: 0 }, { name: "Exact", unit: "", values: ns.map(() => exact), tone: 2 }],
      error: [{ name: "Approximation − exact", unit: "", values: sums.map((x) => x - exact), tone: 1 }],
    },
    readouts: (i) => [["Strips", String(ns[i])], ["Approximation", fmt(sums[i])], ["Exact", fmt(exact)], ["Error", fmt(sums[i] - exact)]],
  };
}

// ----- Newton's method -----
export type NewtonFunction = "x^2 - c" | "x^3 - x - c" | "cos(x) - x" | "exp(x) - c";
export interface NewtonSettings { function: NewtonFunction; c: number; x0: number; iterations: number }
export const NEWTON: Record<NewtonFunction, { f: (x: number, c: number) => number; d: (x: number, c: number) => number }> = {
  "x^2 - c": { f: (x, c) => x * x - c, d: (x) => 2 * x },
  "x^3 - x - c": { f: (x, c) => x ** 3 - x - c, d: (x) => 3 * x * x - 1 },
  "cos(x) - x": { f: (x) => Math.cos(x) - x, d: (x) => -Math.sin(x) - 1 },
  "exp(x) - c": { f: (x, c) => Math.exp(x) - c, d: (x) => Math.exp(x) },
};
/** x0, x1, …, x_iterations; stops early (with NaN) where the derivative vanishes. */
export function newtonIterates(s: NewtonSettings, count = s.iterations): number[] {
  const { f, d } = NEWTON[s.function], xs = [s.x0];
  for (let i = 0; i < count; i++) {
    const x = xs[i], dx = d(x, s.c);
    xs.push(Math.abs(dx) < 1e-12 ? NaN : x - f(x, s.c) / dx);
    if (!Number.isFinite(xs[i + 1])) break;
  }
  return xs;
}
/** The root Newton's method converges to from x0, or NaN if it has not settled within 60 steps. */
export function newtonRoot(s: NewtonSettings): number {
  const xs = newtonIterates(s, 60), last = xs[xs.length - 1];
  return Number.isFinite(last) && Math.abs(NEWTON[s.function].f(last, s.c)) < 1e-10 ? last : NaN;
}
export function newtonScene(s: NewtonSettings): Scene {
  const { f, d } = NEWTON[s.function], xs = newtonIterates(s);
  const ok = xs.filter(Number.isFinite), lo = Math.min(...ok), hi = Math.max(...ok), w = Math.max(hi - lo, 1);
  const a = lo - w * 0.4, b = hi + w * 0.4, pts = curve((x) => f(x, s.c), a, b);
  const [ylo, yhi] = fit(pts.map((p) => p.y), 0.1), view: [number, number, number, number] = [a, ylo, b, yhi];
  const steps = xs.map((_, i) => i);
  return {
    fill: true,
    t: steps, tLabel: "iteration", view, assumptions: `f(x) = ${s.function.replace("c", String(s.c))}. Each step follows the tangent at x down to where it meets the axis: x ← x − f(x)/f′(x).`,
    frame: (i) => {
      const out: Shape[] = [axes(view), { kind: "path", points: pts, tone: 2 }];
      for (let k = 0; k <= i && k < xs.length; k++) {
        const x = xs[k];
        if (!Number.isFinite(x)) break;
        out.push({ kind: "path", points: [vec(x, 0), vec(x, f(x, s.c))], tone: 1, dashed: true });
        if (k < i && Number.isFinite(xs[k + 1])) out.push({ kind: "path", points: [vec(x, f(x, s.c)), vec(xs[k + 1], 0)], tone: 0 });
        out.push({ kind: "ball", at: vec(x, 0), r: w * 0.012, tone: k === i ? 0 : 1, label: "" });
      }
      return out;
    },
    series: {
      x: [{ name: "x after each step", unit: "", values: xs, tone: 0 }],
      residual: [{ name: "|f(x)|", unit: "", values: xs.map((x) => Math.abs(f(x, s.c))), tone: 1 }],
    },
    readouts: (i) => [["Step", String(i)], ["x", fmt(xs[i])], ["f(x)", fmt(f(xs[i], s.c))], ["f′(x)", fmt(d(xs[i], s.c))]],
  };
}

// ----- Taylor polynomials -----
export type TaylorFunction = "sin(x)" | "cos(x)" | "exp(x)" | "ln(1+x)";
export interface TaylorSettings { function: TaylorFunction; degree: number; x: number }
const FN: Record<TaylorFunction, (x: number) => number> = { "sin(x)": Math.sin, "cos(x)": Math.cos, "exp(x)": Math.exp, "ln(1+x)": (x) => Math.log(1 + x) };
/** The k-th Maclaurin coefficient. */
export function taylorCoefficient(fn: TaylorFunction, k: number): number {
  let fact = 1; for (let i = 2; i <= k; i++) fact *= i;
  switch (fn) {
    case "sin(x)": return k % 2 === 1 ? (k % 4 === 1 ? 1 : -1) / fact : 0;
    case "cos(x)": return k % 2 === 0 ? (k % 4 === 0 ? 1 : -1) / fact : 0;
    case "exp(x)": return 1 / fact;
    case "ln(1+x)": return k === 0 ? 0 : (k % 2 === 1 ? 1 : -1) / k;
  }
}
export const taylorValue = (fn: TaylorFunction, degree: number, x: number) => { let sum = 0; for (let k = 0; k <= degree; k++) sum += taylorCoefficient(fn, k) * x ** k; return sum; };
export function taylorScene(s: TaylorSettings): Scene {
  const f = FN[s.function], degrees = Array.from({ length: s.degree + 1 }, (_, i) => i);
  const a = s.function === "ln(1+x)" ? -0.95 : -Math.max(4, Math.abs(s.x) * 1.3), b = s.function === "ln(1+x)" ? Math.max(2, s.x * 1.2) : -a;
  const pts = curve(f, a, b);
  const [lo, hi] = fit(pts.map((p) => p.y), 0.4), view: [number, number, number, number] = [a, lo, b, hi];
  const clip = (ys: Vec2[]) => ys.filter((p) => p.y > lo - (hi - lo) && p.y < hi + (hi - lo));
  const values = degrees.map((n) => taylorValue(s.function, n, s.x));
  return {
    fill: true,
    t: degrees, tLabel: "degree", view, assumptions: `Maclaurin polynomials (centred at 0) of ${s.function}, compared at x = ${s.x} where the function is ${fmt(f(s.x))}.`,
    frame: (i) => [
      axes(view), { kind: "path", points: pts, tone: 2 },
      { kind: "path", points: clip(curve((x) => taylorValue(s.function, degrees[i], x), a, b)), tone: 0 },
      { kind: "path", points: [vec(s.x, lo), vec(s.x, hi)], tone: 1, dashed: true },
      { kind: "ball", at: vec(s.x, values[i]), r: (b - a) * 0.008, tone: 0 },
    ],
    series: {
      value: [{ name: "Polynomial at x", unit: "", values, tone: 0 }, { name: "Function at x", unit: "", values: degrees.map(() => f(s.x)), tone: 2 }],
      error: [{ name: "|error| at x", unit: "", values: values.map((v) => Math.abs(v - f(s.x))), tone: 1 }],
    },
    readouts: (i) => [["Degree", String(degrees[i])], ["Polynomial at x", fmt(values[i])], ["Function at x", fmt(f(s.x))], ["Error", fmt(values[i] - f(s.x))]],
  };
}

// ----- 2×2 linear maps -----
export interface MatrixSettings { a: number; b: number; c: number; d: number }
export const determinant = (m: MatrixSettings) => m.a * m.d - m.b * m.c;
export function matrixScene(m: MatrixSettings): Scene {
  const n = 60, t = Array.from({ length: n + 1 }, (_, i) => i / n);
  const at = (k: number, p: Vec2): Vec2 => { const s = t[k]; return vec(p.x * (1 - s + s * m.a) + p.y * s * m.b, p.x * s * m.c + p.y * (1 - s + s * m.d)); };
  const corners = [vec(0, 0), vec(1, 0), vec(1, 1), vec(0, 1)];
  const all = t.flatMap((_, k) => corners.map((p) => at(k, p)));
  const R = Math.max(2, ...all.map((p) => Math.max(Math.abs(p.x), Math.abs(p.y)))) * 1.15;
  const view: [number, number, number, number] = [-R, -R, R, R];
  const det = t.map((_, k) => { const A = at(k, vec(1, 0)), B = at(k, vec(0, 1)); return A.x * B.y - A.y * B.x; });
  return {
    t, tLabel: "from identity (0) to the matrix (1)", view, assumptions: `M = [[${m.a}, ${m.b}], [${m.c}, ${m.d}]] moves the unit square smoothly from the identity. The signed area of the image is det M = ${fmt(determinant(m))}.`,
    frame: (k) => {
      const out: Shape[] = [axes(view)];
      for (let g = -3; g <= 3; g++) {
        out.push({ kind: "path", points: [at(k, vec(g, -3)), at(k, vec(g, 3))], tone: 2, dashed: true });
        out.push({ kind: "path", points: [at(k, vec(-3, g)), at(k, vec(3, g))], tone: 2, dashed: true });
      }
      out.push({ kind: "polygon", points: corners.map((p) => at(k, p)), tone: 0 });
      out.push({ kind: "arrow", from: vec(0, 0), to: at(k, vec(1, 0)), label: "Mî", tone: 0 });
      out.push({ kind: "arrow", from: vec(0, 0), to: at(k, vec(0, 1)), label: "Mĵ", tone: 1 });
      return out;
    },
    series: { area: [{ name: "Signed area of the image", unit: "", values: det, tone: 0 }] },
    readouts: (k) => { const A = at(k, vec(1, 0)), B = at(k, vec(0, 1)); return [["Progress", fmt(t[k])], ["Image of (1, 0)", `${fmt(A.x)}, ${fmt(A.y)}`], ["Image of (0, 1)", `${fmt(B.x)}, ${fmt(B.y)}`], ["Signed area", fmt(det[k])]]; },
  };
}

// ----- Dice probability -----
export interface DiceSettings { dice: number; sides: number; rolls: number; target: number; seed: number }
/** Exact distribution of the sum of `dice` fair dice with `sides` faces, by convolution. */
export function diceDistribution(s: Pick<DiceSettings, "dice" | "sides">): number[] {
  let dist = [1];
  for (let k = 0; k < s.dice; k++) {
    const next = new Array(dist.length + s.sides).fill(0);
    dist.forEach((p, i) => { for (let f = 1; f <= s.sides; f++) next[i + f] += p / s.sides; });
    dist = next;
  }
  return dist;
}
export const diceProbability = (s: DiceSettings) => diceDistribution(s)[s.target] ?? 0;
/** A small seeded generator (mulberry32), so the same seed rolls the same dice everywhere. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export function diceRolls(s: DiceSettings): number[] {
  const r = mulberry32(s.seed), out: number[] = [];
  for (let i = 0; i < s.rolls; i++) { let sum = 0; for (let k = 0; k < s.dice; k++) sum += 1 + Math.floor(r() * s.sides); out.push(sum); }
  return out;
}
export function diceScene(s: DiceSettings): Scene {
  const rolls = diceRolls(s), dist = diceDistribution(s), lo = s.dice, hi = s.dice * s.sides;
  const frames = Math.min(200, s.rolls), at = Array.from({ length: frames + 1 }, (_, i) => Math.round((s.rolls * i) / frames));
  const counts: number[][] = []; const c = new Array(hi + 1).fill(0); let j = 0;
  for (const n of at) { while (j < n) c[rolls[j++]]++; counts.push(c.slice()); }
  const top = Math.max(...dist) * 1.6;
  const view: [number, number, number, number] = [lo - 1, -top * 0.08, hi + 1, top];
  const share = counts.map((cs, i) => (at[i] ? cs[s.target] / at[i] : 0));
  return {
    fill: true,
    t: at, tLabel: "rolls", view, assumptions: `${s.dice} fair ${s.sides}-sided ${s.dice === 1 ? "die" : "dice"}, rolled by a seeded generator (seed ${s.seed}). Bars: share of rolls so far; dashes: the exact probabilities.`,
    frame: (i) => {
      const out: Shape[] = [axes(view)];
      for (let v = lo; v <= hi; v++) {
        out.push({ kind: "rect", from: vec(v - 0.4, 0), to: vec(v + 0.4, at[i] ? counts[i][v] / at[i] : 0), tone: v === s.target ? 1 : 0 });
        out.push({ kind: "path", points: [vec(v - 0.45, dist[v]), vec(v + 0.45, dist[v])], tone: 2 });
      }
      return out;
    },
    series: {
      "target-share": [{ name: `Share of rolls summing to ${s.target}`, unit: "", values: share, tone: 1 }, { name: "Exact probability", unit: "", values: at.map(() => dist[s.target] ?? 0), tone: 2 }],
    },
    readouts: (i) => [["Rolls", String(at[i])], [`Sum ${s.target} so far`, `${counts[i][s.target]} (${fmt(share[i])})`], ["Exact probability", fmt(dist[s.target] ?? 0)], ["Expected sum", fmt((s.dice * (s.sides + 1)) / 2)]],
  };
}
