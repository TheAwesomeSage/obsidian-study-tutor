// The physics kit: integrators, forces and the scenes the physics templates are built from.
// Everything here is plain maths on numbers: no DOM, no model, no randomness, so the same
// settings always give the same trajectory. Each template's scene is a small function of its
// validated settings that returns sampled frames for the player and the numbers the checks use.

export interface Vec2 { x: number; y: number }
export const vec = (x = 0, y = 0): Vec2 => ({ x, y });
export const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
export const scale = (a: Vec2, k: number): Vec2 => ({ x: a.x * k, y: a.y * k });
export const len = (a: Vec2): number => Math.hypot(a.x, a.y);

/** dy/dt for a state vector. */
export type Deriv = (t: number, y: number[]) => number[];

/** One classic Runge-Kutta step. */
export function rk4(f: Deriv, t: number, y: number[], h: number): number[] {
  const k1 = f(t, y);
  const k2 = f(t + h / 2, y.map((v, i) => v + (h / 2) * k1[i]));
  const k3 = f(t + h / 2, y.map((v, i) => v + (h / 2) * k2[i]));
  const k4 = f(t + h, y.map((v, i) => v + h * k3[i]));
  return y.map((v, i) => v + (h / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]));
}
/** Semi-implicit (symplectic) Euler for a state laid out as [positions..., velocities...]. */
export function eulerSemiImplicit(f: Deriv, t: number, y: number[], h: number): number[] {
  const n = y.length / 2;
  const a = f(t, y).slice(n);
  const v = y.slice(n).map((vi, i) => vi + h * a[i]);
  return [...y.slice(0, n).map((xi, i) => xi + h * v[i]), ...v];
}
export type Integrator = typeof rk4;
export const INTEGRATORS: Record<string, Integrator> = { rk4, "semi-implicit-euler": eulerSemiImplicit };

/** Integrates from t = 0 to `duration` in steps of `h`, keeping every `every`th state (and the last). */
export function integrate(f: Deriv, y0: number[], duration: number, h: number, every = 1, step: Integrator = rk4, stop?: (t: number, y: number[]) => boolean): { t: number[]; y: number[][] } {
  const ts = [0], ys = [y0.slice()];
  let y = y0.slice(), t = 0, i = 0;
  const steps = Math.ceil(duration / h - 1e-9);
  while (i < steps) {
    const dt = Math.min(h, duration - t);
    y = step(f, t, y, dt); t += dt; i++;
    if (stop?.(t, y)) { ts.push(t); ys.push(y.slice()); break; }
    if (i % every === 0 || i === steps) { ts.push(t); ys.push(y.slice()); }
  }
  return { t: ts, y: ys };
}

/** Times at which a sampled signal crosses zero going upwards, linearly interpolated. */
export function upwardCrossings(t: number[], s: number[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < s.length; i++) if (s[i - 1] < 0 && s[i] >= 0) out.push(t[i - 1] + ((t[i] - t[i - 1]) * -s[i - 1]) / (s[i] - s[i - 1]));
  return out;
}

// ----- What the player draws -----

/** A drawable element of one frame, in world units. */
export type Shape =
  | { kind: "ball"; at: Vec2; r: number; label?: string; tone: number }
  | { kind: "box"; at: Vec2; w: number; h: number; label?: string; tone: number }
  | { kind: "spring"; from: Vec2; to: Vec2 }
  | { kind: "rod"; from: Vec2; to: Vec2 }
  | { kind: "anchor"; at: Vec2 }
  | { kind: "wall"; from: Vec2; to: Vec2 }
  | { kind: "path"; points: Vec2[]; tone: number; dashed?: boolean }
  | { kind: "arrow"; from: Vec2; to: Vec2; label: string; tone: number }
  /** A filled rectangle between two corners, drawn translucent. */
  | { kind: "rect"; from: Vec2; to: Vec2; tone: number }
  | { kind: "polygon"; points: Vec2[]; tone: number }
  | { kind: "text"; at: Vec2; text: string; tone: number }
  | { kind: "axes"; x: [number, number]; y: [number, number] };
export interface Series { name: string; unit: string; values: number[]; tone: number }
export interface Scene {
  /** Sample times, seconds. */
  t: number[];
  /** Shapes for frame i. */
  frame(i: number): Shape[];
  /** World rectangle the camera shows, fixed for the whole run: [left, bottom, right, top]. */
  view: [number, number, number, number];
  /** Graphs by observable id. */
  series: Record<string, Series[]>;
  /** Readouts for frame i: label and value with units. */
  readouts(i: number): [string, string][];
  /** One line on what the model assumes. */
  assumptions: string;
  /** What the graph's horizontal axis counts, when it is not time in seconds. */
  tLabel?: string;
  /** Stretch the view to fill the stage (a graph), instead of keeping one scale on both axes (a picture). */
  fill?: boolean;
}

const deg = Math.PI / 180;
const f3 = (n: number) => Number.isInteger(n) ? String(n) : (Math.abs(n) >= 1000 ? n.toFixed(0) : Math.abs(n) >= 100 ? n.toFixed(1) : n.toFixed(3).replace(/\.?0+$/, "") || "0");
export const fmt = (n: number, unit = "") => `${f3(n)}${unit ? " " + unit : ""}`;
/** Picks a step that keeps the number of samples modest for any duration. */
const samples = (duration: number, h: number) => Math.max(1, Math.round(duration / h / 400));

// ----- Oscillator -----
export interface OscillatorSettings { mass: number; k: number; damping: number; driveAmp: number; driveFreq: number; x0: number; duration: number }
export function oscillatorScene(s: OscillatorSettings): Scene {
  const w0 = Math.sqrt(s.k / s.mass);
  const h = Math.min(0.01, (2 * Math.PI) / Math.max(w0, s.driveFreq, 1e-9) / 200);
  const f: Deriv = (t, [x, v]) => [v, (-s.k * x - s.damping * v + s.driveAmp * Math.sin(s.driveFreq * t)) / s.mass];
  const run = integrate(f, [s.x0, 0], s.duration, h, samples(s.duration, h));
  const x = run.y.map((y) => y[0]), v = run.y.map((y) => y[1]);
  const ke = v.map((vi) => 0.5 * s.mass * vi * vi), pe = x.map((xi) => 0.5 * s.k * xi * xi);
  const reach = Math.max(0.2, ...x.map(Math.abs)) * 1.3;
  return {
    t: run.t, view: [-reach - 0.4, -reach * 0.6, reach + 0.2, reach * 0.6], assumptions: "Ideal massless spring, no friction except the linear damping, force F = F0·sin(ωt) when driven. The dashed line is the rest position.",
    frame: (i) => [
      { kind: "wall", from: vec(-reach - 0.3, -0.25), to: vec(-reach - 0.3, 0.25) },
      { kind: "spring", from: vec(-reach - 0.3, 0), to: vec(x[i] - 0.1, 0) },
      { kind: "box", at: vec(x[i], 0), w: 0.2, h: 0.2, label: "m", tone: 0 },
      { kind: "path", points: [vec(0, -0.3), vec(0, 0.3)], tone: 2, dashed: true },
    ],
    series: {
      position: [{ name: "x", unit: "m", values: x, tone: 0 }],
      velocity: [{ name: "v", unit: "m/s", values: v, tone: 1 }],
      energy: [{ name: "Kinetic", unit: "J", values: ke, tone: 1 }, { name: "Potential", unit: "J", values: pe, tone: 2 }, { name: "Total", unit: "J", values: ke.map((k, i) => k + pe[i]), tone: 0 }],
    },
    readouts: (i) => [["Time", fmt(run.t[i], "s")], ["Position", fmt(x[i], "m")], ["Velocity", fmt(v[i], "m/s")], ["Energy", fmt(ke[i] + pe[i], "J")]],
  };
}
export const oscillatorPeriod = (s: Pick<OscillatorSettings, "mass" | "k">) => 2 * Math.PI * Math.sqrt(s.mass / s.k);

// ----- Pendulum -----
export interface PendulumSettings { length: number; gravity: number; mass: number; angle0: number; damping: number; duration: number }
function pendulumRun(s: PendulumSettings, duration: number) {
  const w = Math.sqrt(s.gravity / s.length);
  const h = Math.min(0.005, (2 * Math.PI) / w / 400);
  const f: Deriv = (_t, [th, om]) => [om, -(s.gravity / s.length) * Math.sin(th) - s.damping * om];
  return integrate(f, [s.angle0 * deg, 0], duration, h, samples(duration, h));
}
/** The period of the swing as the model runs it, from the first two upward passes through the lowest point; NaN when it does not swing twice (heavy damping). */
export function pendulumPeriod(s: PendulumSettings): number {
  const small = 2 * Math.PI * Math.sqrt(s.length / s.gravity);
  const run = pendulumRun(s, small * 6);
  // The angle passes zero going upwards once per swing; the gap between two such passes is the period.
  const up = upwardCrossings(run.t, run.y.map((y) => y[0]));
  return up.length >= 2 ? up[1] - up[0] : NaN;
}
export function pendulumScene(s: PendulumSettings): Scene {
  const run = pendulumRun(s, s.duration);
  const th = run.y.map((y) => y[0]), om = run.y.map((y) => y[1]);
  const pos = th.map((a) => vec(s.length * Math.sin(a), -s.length * Math.cos(a)));
  const ke = om.map((o) => 0.5 * s.mass * (s.length * o) ** 2), pe = pos.map((p) => s.mass * s.gravity * (p.y + s.length));
  const L = s.length * 1.15;
  return {
    t: run.t, view: [-L, -L, L, s.angle0 > 90 ? L : L * 0.25], assumptions: "Point mass on a light rigid rod, no small-angle approximation, damping proportional to angular velocity.",
    frame: (i) => [
      { kind: "anchor", at: vec(0, 0) },
      { kind: "rod", from: vec(0, 0), to: pos[i] },
      { kind: "path", points: pos.slice(Math.max(0, i - 40), i + 1), tone: 0, dashed: true },
      { kind: "ball", at: pos[i], r: s.length * 0.06, label: "m", tone: 0 },
    ],
    series: {
      angle: [{ name: "θ", unit: "°", values: th.map((a) => a / deg), tone: 0 }],
      "angular-velocity": [{ name: "ω", unit: "rad/s", values: om, tone: 1 }],
      energy: [{ name: "Kinetic", unit: "J", values: ke, tone: 1 }, { name: "Potential", unit: "J", values: pe, tone: 2 }, { name: "Total", unit: "J", values: ke.map((k, i) => k + pe[i]), tone: 0 }],
    },
    readouts: (i) => [["Time", fmt(run.t[i], "s")], ["Angle", fmt(th[i] / deg, "°")], ["Angular velocity", fmt(om[i], "rad/s")], ["Small-angle period", fmt(2 * Math.PI * Math.sqrt(s.length / s.gravity), "s")]],
  };
}

// ----- Collisions -----
export interface CollisionSettings { m1: number; m2: number; u1: number; u2: number; restitution: number }
export function collisionResult(s: CollisionSettings): { v1: number; v2: number } {
  const M = s.m1 + s.m2, p = s.m1 * s.u1 + s.m2 * s.u2;
  return { v1: (p + s.m2 * s.restitution * (s.u2 - s.u1)) / M, v2: (p + s.m1 * s.restitution * (s.u1 - s.u2)) / M };
}
/** Carts start 4 m apart (A on the left); the collision happens only if they approach. */
export function collisionScene(s: CollisionSettings): Scene {
  const gap = 4, w1 = 0.3 + 0.1 * Math.cbrt(s.m1), w2 = 0.3 + 0.1 * Math.cbrt(s.m2);
  const closing = s.u1 - s.u2;
  const tc = closing > 0 ? gap / closing : Infinity;
  const { v1, v2 } = closing > 0 ? collisionResult(s) : { v1: s.u1, v2: s.u2 };
  const duration = Number.isFinite(tc) ? Math.min(tc * 2.2, 30) : 4;
  const n = 300, t = Array.from({ length: n + 1 }, (_, i) => (duration * i) / n);
  const x1 = t.map((ti) => -gap / 2 + (ti < tc ? s.u1 * ti : s.u1 * tc + v1 * (ti - tc)));
  const x2 = t.map((ti) => gap / 2 + (ti < tc ? s.u2 * ti : s.u2 * tc + v2 * (ti - tc)));
  const va = t.map((ti) => (ti < tc ? s.u1 : v1)), vb = t.map((ti) => (ti < tc ? s.u2 : v2));
  const lo = Math.min(...x1) - 0.6, hi = Math.max(...x2) + 0.6;
  return {
    t, view: [lo, -0.6, hi, 1], assumptions: "One dimension, frictionless track, an instantaneous collision with the given coefficient of restitution.",
    frame: (i) => [
      { kind: "wall", from: vec(lo, 0), to: vec(hi, 0) },
      { kind: "box", at: vec(x1[i] - w1 / 2, w1 / 2), w: w1, h: w1, label: "A", tone: 0 },
      { kind: "box", at: vec(x2[i] + w2 / 2, w2 / 2), w: w2, h: w2, label: "B", tone: 2 },
      { kind: "arrow", from: vec(x1[i] - w1 / 2, w1 + 0.15), to: vec(x1[i] - w1 / 2 + va[i] * 0.15, w1 + 0.15), label: "vA", tone: 0 },
      { kind: "arrow", from: vec(x2[i] + w2 / 2, w2 + 0.15), to: vec(x2[i] + w2 / 2 + vb[i] * 0.15, w2 + 0.15), label: "vB", tone: 2 },
    ],
    series: {
      velocity: [{ name: "vA", unit: "m/s", values: va, tone: 0 }, { name: "vB", unit: "m/s", values: vb, tone: 2 }],
      momentum: [{ name: "pA", unit: "kg·m/s", values: va.map((v) => s.m1 * v), tone: 0 }, { name: "pB", unit: "kg·m/s", values: vb.map((v) => s.m2 * v), tone: 2 }, { name: "Total", unit: "kg·m/s", values: va.map((v, i) => s.m1 * v + s.m2 * vb[i]), tone: 1 }],
      energy: [{ name: "Total kinetic", unit: "J", values: va.map((v, i) => 0.5 * s.m1 * v * v + 0.5 * s.m2 * vb[i] ** 2), tone: 1 }],
    },
    readouts: (i) => [["Time", fmt(t[i], "s")], ["vA / vB", `${fmt(va[i])} / ${fmt(vb[i])} m/s`], ["Momentum", fmt(s.m1 * va[i] + s.m2 * vb[i], "kg·m/s")], ["Kinetic energy", fmt(0.5 * s.m1 * va[i] ** 2 + 0.5 * s.m2 * vb[i] ** 2, "J")]],
  };
}

// ----- Orbit -----
export interface OrbitSettings { gm: number; r0: number; v0: number; duration: number }
export const escapeSpeed = (s: Pick<OrbitSettings, "gm" | "r0">) => Math.sqrt((2 * s.gm) / s.r0);
/** Kepler's third law from the vis-viva semi-major axis; Infinity for an unbound orbit. */
export function orbitPeriod(s: OrbitSettings): number {
  const inv = 2 / s.r0 - (s.v0 * s.v0) / s.gm;
  if (inv <= 0) return Infinity;
  const a = 1 / inv;
  return 2 * Math.PI * Math.sqrt(a ** 3 / s.gm);
}
export function orbitRun(s: OrbitSettings, duration = s.duration) {
  const tCirc = 2 * Math.PI * Math.sqrt(s.r0 ** 3 / s.gm);
  const h = tCirc / 4000;
  const f: Deriv = (_t, [x, y, vx, vy]) => { const r3 = Math.hypot(x, y) ** 3; return [vx, vy, (-s.gm * x) / r3, (-s.gm * y) / r3]; };
  return integrate(f, [s.r0, 0, 0, s.v0], duration, h, samples(duration, h), rk4, (_t, [x, y]) => Math.hypot(x, y) < s.r0 * 0.02 || Math.hypot(x, y) > s.r0 * 60);
}
export function orbitScene(s: OrbitSettings): Scene {
  const run = orbitRun(s);
  const p = run.y.map((y) => vec(y[0], y[1])), v = run.y.map((y) => Math.hypot(y[2], y[3]));
  const r = p.map(len), e = v.map((vi, i) => 0.5 * vi * vi - s.gm / r[i]);
  const R = Math.min(Math.max(...r), s.r0 * 8) * 1.15;
  return {
    t: run.t, view: [-R, -R, R, R], assumptions: "Point masses, the central body fixed, inverse-square gravity, energies per unit mass, scaled units u.",
    frame: (i) => [
      { kind: "ball", at: vec(0, 0), r: R * 0.05, tone: 2 },
      { kind: "path", points: p.slice(0, i + 1), tone: 0, dashed: true },
      { kind: "ball", at: p[i], r: R * 0.02, tone: 0 },
      { kind: "arrow", from: p[i], to: add(p[i], scale(vec(run.y[i][2], run.y[i][3]), (R * 0.15) / Math.max(s.v0, 1e-9))), label: "v", tone: 1 },
    ],
    series: {
      distance: [{ name: "r", unit: "u", values: r, tone: 0 }],
      speed: [{ name: "|v|", unit: "u/s", values: v, tone: 1 }],
      energy: [{ name: "Kinetic", unit: "per unit mass", values: v.map((vi) => 0.5 * vi * vi), tone: 1 }, { name: "Potential", unit: "per unit mass", values: r.map((ri) => -s.gm / ri), tone: 2 }, { name: "Total", unit: "per unit mass", values: e, tone: 0 }],
    },
    readouts: (i) => [["Time", fmt(run.t[i], "s")], ["Distance", fmt(r[i], "u")], ["Speed", fmt(v[i], "u/s")], ["Escape speed here", fmt(Math.sqrt((2 * s.gm) / r[i]), "u/s")]],
  };
}

// ----- Projectile with drag -----
export interface DragSettings { speed: number; angle: number; gravity: number; drag: number }
export const terminalSpeed = (s: Pick<DragSettings, "gravity" | "drag">) => (s.drag > 0 ? Math.sqrt(s.gravity / s.drag) : Infinity);
export const rangeNoDrag = (s: Pick<DragSettings, "speed" | "angle" | "gravity">) => (s.speed ** 2 * Math.sin(2 * s.angle * deg)) / s.gravity;
export function dragRun(s: DragSettings) {
  const flightNoDrag = (2 * s.speed * Math.sin(s.angle * deg)) / s.gravity;
  const h = flightNoDrag / 2000;
  const f: Deriv = (_t, [, , vx, vy]) => { const sp = Math.hypot(vx, vy); return [vx, vy, -s.drag * sp * vx, -s.gravity - s.drag * sp * vy]; };
  const run = integrate(f, [0, 0, s.speed * Math.cos(s.angle * deg), s.speed * Math.sin(s.angle * deg)], flightNoDrag * 1.05, h, 1, rk4, (t, y) => t > h && y[1] < 0);
  // Land exactly on the ground by interpolating the last step.
  const n = run.y.length - 1;
  if (n > 0 && run.y[n][1] < 0) {
    const a = run.y[n - 1], b = run.y[n], k = a[1] / (a[1] - b[1]);
    run.y[n] = a.map((ai, i) => ai + k * (b[i] - ai)); run.y[n][1] = 0;
    run.t[n] = run.t[n - 1] + k * (run.t[n] - run.t[n - 1]);
  }
  return run;
}
export const rangeWithDrag = (s: DragSettings) => { const r = dragRun(s); return r.y[r.y.length - 1][0]; };
export function dragScene(s: DragSettings): Scene {
  const run = dragRun(s);
  const thin = (arr: number[][]) => arr.filter((_, i) => i % 5 === 0 || i === arr.length - 1);
  const keep = run.t.map((_, i) => i).filter((i) => i % 5 === 0 || i === run.t.length - 1);
  const t = keep.map((i) => run.t[i]), y = keep.map((i) => run.y[i]);
  const ideal = thin(Array.from({ length: 101 }, (_, i) => { const tt = ((2 * s.speed * Math.sin(s.angle * deg)) / s.gravity) * (i / 100); return [s.speed * Math.cos(s.angle * deg) * tt, Math.max(0, s.speed * Math.sin(s.angle * deg) * tt - 0.5 * s.gravity * tt * tt)]; }));
  const W = Math.max(rangeNoDrag(s), 1) * 1.1, H = Math.max((s.speed * Math.sin(s.angle * deg)) ** 2 / (2 * s.gravity), 0.5) * 1.3;
  const speed = y.map((q) => Math.hypot(q[2], q[3]));
  return {
    t, view: [-W * 0.05, -H * 0.08, W, Math.max(H, W * 0.35)], assumptions: "Point mass, constant gravity, quadratic drag a = −c|v|v, flat ground; the dashed curve is the same launch without drag.",
    frame: (i) => [
      { kind: "wall", from: vec(-W * 0.05, 0), to: vec(W, 0) },
      { kind: "path", points: ideal.map(([a, b]) => vec(a, b)), tone: 2, dashed: true },
      { kind: "path", points: y.slice(0, i + 1).map((q) => vec(q[0], q[1])), tone: 0 },
      { kind: "ball", at: vec(y[i][0], y[i][1]), r: W * 0.012, tone: 0 },
      { kind: "arrow", from: vec(y[i][0], y[i][1]), to: vec(y[i][0] + y[i][2] * W * 0.004, y[i][1] + y[i][3] * W * 0.004), label: "v", tone: 1 },
    ],
    series: {
      height: [{ name: "y", unit: "m", values: y.map((q) => q[1]), tone: 0 }],
      speed: [{ name: "|v|", unit: "m/s", values: speed, tone: 1 }],
      energy: [{ name: "Mechanical energy per kg", unit: "J/kg", values: y.map((q, i) => 0.5 * speed[i] ** 2 + s.gravity * q[1]), tone: 0 }],
    },
    readouts: (i) => [["Time", fmt(t[i], "s")], ["Position", `${fmt(y[i][0])}, ${fmt(y[i][1])} m`], ["Speed", fmt(speed[i], "m/s")], ["Range without drag", fmt(rangeNoDrag(s), "m")]],
  };
}

// ----- RC circuit -----
export interface RcSettings { emf: number; resistance: number; capacitance: number; mode: "charge" | "discharge" }
/** τ = RC with R in kΩ and C in µF, in seconds. */
export const rcTau = (s: Pick<RcSettings, "resistance" | "capacitance">) => s.resistance * 1e3 * s.capacitance * 1e-6;
export const rcVoltage = (s: RcSettings, t: number) => (s.mode === "charge" ? s.emf * (1 - Math.exp(-t / rcTau(s))) : s.emf * Math.exp(-t / rcTau(s)));
export function rcScene(s: RcSettings): Scene {
  const tau = rcTau(s), T = 5 * tau, n = 300;
  // Integrated, not only the formula: dV/dt = (E − V)/τ while charging, −V/τ while discharging.
  const run = integrate((_t, [v]) => [s.mode === "charge" ? (s.emf - v) / tau : -v / tau], [s.mode === "charge" ? 0 : s.emf], T, T / n / 4, 4);
  const vc = run.y.map((y) => y[0]), vr = vc.map((v) => (s.mode === "charge" ? s.emf - v : v)), i = vr.map((v) => v / (s.resistance * 1e3));
  const box = (x: number, y: number) => vec(x, y);
  return {
    t: run.t, view: [-0.5, -0.4, 6.5, 3.4], assumptions: `Ideal battery and wires; τ = RC = ${fmt(tau, "s")}. ${s.mode === "charge" ? "The capacitor starts empty" : "The capacitor starts full and the battery is switched out"}.`,
    frame: (k) => [
      { kind: "path", points: [box(0, 0), box(0, 3), box(6, 3), box(6, 0), box(0, 0)], tone: 2 },
      { kind: "box", at: box(0, 1.5), w: 0.5, h: 0.9, label: s.mode === "charge" ? "E" : "—", tone: 2 },
      { kind: "box", at: box(3, 3), w: 1.2, h: 0.35, label: "R", tone: 1 },
      { kind: "wall", from: box(5.6, 1.1), to: box(6.4, 1.1) },
      { kind: "wall", from: box(5.6, 1.9), to: box(6.4, 1.9) },
      { kind: "rect", from: box(5.65, 1.15), to: box(6.35, 1.15 + 0.7 * (vc[k] / s.emf)), tone: 0 },
      { kind: "text", at: box(4.6, 1.5), text: `Vc ${fmt(vc[k], "V")}`, tone: 0 },
      { kind: "arrow", from: box(1.8, 2.6), to: box(1.8 + Math.min(1.5, (i[k] / (s.emf / (s.resistance * 1e3))) * 1.5), 2.6), label: "I", tone: 1 },
    ],
    series: {
      voltage: [{ name: "Vc", unit: "V", values: vc, tone: 0 }, { name: "VR", unit: "V", values: vr, tone: 1 }],
      current: [{ name: "I", unit: "mA", values: i.map((x) => x * 1e3), tone: 1 }],
      charge: [{ name: "Q", unit: "µC", values: vc.map((v) => v * s.capacitance), tone: 0 }],
    },
    readouts: (k) => [["Time", fmt(run.t[k], "s")], ["Capacitor voltage", fmt(vc[k], "V")], ["Current", fmt(i[k] * 1e3, "mA")], ["Time constant", fmt(tau, "s")]],
  };
}

// ----- Waves -----
export interface WaveSettings { amplitude1: number; amplitude2: number; wavelength: number; frequency: number; direction2: "same" | "opposite"; phase: number; probe: number }
export const waveSpeed = (s: Pick<WaveSettings, "wavelength" | "frequency">) => s.wavelength * s.frequency;
export function waveAt(s: WaveSettings, x: number, t: number) {
  const k = (2 * Math.PI) / s.wavelength, w = 2 * Math.PI * s.frequency;
  const y1 = s.amplitude1 * Math.sin(k * x - w * t);
  const y2 = s.amplitude2 * Math.sin((s.direction2 === "same" ? k * x - w * t : k * x + w * t) + s.phase * deg);
  return { y1, y2, y: y1 + y2 };
}
export function waveScene(s: WaveSettings): Scene {
  const L = 2 * s.wavelength, T = 3 / s.frequency, n = 240;
  const t = Array.from({ length: n + 1 }, (_, i) => (T * i) / n);
  const xs = Array.from({ length: 161 }, (_, i) => (L * i) / 160);
  const A = (s.amplitude1 + s.amplitude2) * 1.25 || 1;
  const probe = t.map((ti) => waveAt(s, s.probe, ti));
  return {
    t, view: [0, -A, L, A], assumptions: "Two sinusoidal waves on one string, same wavelength and frequency; the string shows their sum (superposition). Dashed: each wave alone.",
    frame: (i) => [
      { kind: "wall", from: vec(0, 0), to: vec(L, 0) },
      { kind: "path", points: xs.map((x) => vec(x, waveAt(s, x, t[i]).y1)), tone: 1, dashed: true },
      { kind: "path", points: xs.map((x) => vec(x, waveAt(s, x, t[i]).y2)), tone: 2, dashed: true },
      { kind: "path", points: xs.map((x) => vec(x, waveAt(s, x, t[i]).y)), tone: 0 },
      { kind: "ball", at: vec(s.probe, probe[i].y), r: L * 0.008, tone: 0 },
    ],
    series: {
      "probe-displacement": [{ name: `y at x = ${fmt(s.probe)} m`, unit: "m", values: probe.map((p) => p.y), tone: 0 }],
      "both-waves": [{ name: "Wave 1", unit: "m", values: probe.map((p) => p.y1), tone: 1 }, { name: "Wave 2", unit: "m", values: probe.map((p) => p.y2), tone: 2 }],
    },
    readouts: (i) => [["Time", fmt(t[i], "s")], ["Wave speed", fmt(waveSpeed(s), "m/s")], ["Displacement at probe", fmt(probe[i].y, "m")], ["Period", fmt(1 / s.frequency, "s")]],
  };
}

// ----- Charges and fields -----
export interface ChargeSettings { q1: number; q2: number; separation: number; startY: number; duration: number }
const K = 8.9875517923e9;
/** Field (N/C) at p from q1 at (−d/2, 0) and q2 at (d/2, 0), charges in µC. */
export function fieldAt(s: Pick<ChargeSettings, "q1" | "q2" | "separation">, p: Vec2): Vec2 {
  let E = vec();
  for (const [q, cx] of [[s.q1, -s.separation / 2], [s.q2, s.separation / 2]] as const) {
    const r = sub(p, vec(cx, 0)), d = len(r);
    E = add(E, scale(r, (K * q * 1e-6) / d ** 3));
  }
  return E;
}
export const forceBetween = (s: Pick<ChargeSettings, "q1" | "q2" | "separation">) => (K * Math.abs(s.q1 * s.q2) * 1e-12) / s.separation ** 2;
/** A +1 µC, 1 g test charge released at rest from (0, startY). */
export function chargeRun(s: ChargeSettings) {
  const qm = 1e-6 / 1e-3;
  const h = s.duration / 4000;
  return integrate((_t, [x, y, vx, vy]) => { const E = fieldAt(s, vec(x, y)); return [vx, vy, qm * E.x, qm * E.y]; }, [0, s.startY, 0, 0], s.duration, h, 10, rk4,
    (_t, [x, y]) => Math.hypot(x + s.separation / 2, y) < s.separation * 0.06 || Math.hypot(x - s.separation / 2, y) < s.separation * 0.06 || Math.hypot(x, y) > s.separation * 4);
}
export function chargeScene(s: ChargeSettings): Scene {
  const run = chargeRun(s), d = s.separation, R = d * 1.6;
  const p = run.y.map((y) => vec(y[0], y[1])), v = run.y.map((y) => Math.hypot(y[2], y[3]));
  const grid: Shape[] = [];
  for (let gx = -R + R / 6; gx < R; gx += R / 3.5) for (let gy = -R * 0.6 + R / 8; gy < R * 0.6; gy += R / 4.5) {
    const E = fieldAt(s, vec(gx, gy)), m = len(E);
    if (!Number.isFinite(m) || m === 0) continue;
    grid.push({ kind: "arrow", from: vec(gx, gy), to: add(vec(gx, gy), scale(E, (R * 0.09) / m)), label: "", tone: 2 });
  }
  const q = (c: number, x: number): Shape => ({ kind: "ball", at: vec(x, 0), r: d * 0.06, label: c > 0 ? "+" : "−", tone: c > 0 ? 0 : 1 });
  const Em = p.map((pt) => len(fieldAt(s, pt)));
  return {
    t: run.t, view: [-R, -R * 0.6, R, R * 0.6], assumptions: "Fixed point charges in vacuum; the arrows show the field's direction only. The moving dot is a +1 µC, 1 g test charge released at rest.",
    frame: (i) => [...grid, q(s.q1, -d / 2), q(s.q2, d / 2), { kind: "path", points: p.slice(0, i + 1), tone: 0, dashed: true }, { kind: "ball", at: p[i], r: d * 0.025, tone: 0 }],
    series: {
      speed: [{ name: "Test charge speed", unit: "m/s", values: v, tone: 0 }],
      field: [{ name: "|E| at the test charge", unit: "N/C", values: Em, tone: 2 }],
    },
    readouts: (i) => [["Time", fmt(run.t[i], "s")], ["Field here", fmt(Em[i], "N/C")], ["Speed", fmt(v[i], "m/s")], ["Force between the charges", fmt(forceBetween(s), "N")]],
  };
}

// ----- Inclined plane -----
export interface InclineSettings { angle: number; mass: number; muStatic: number; muKinetic: number; gravity: number; length: number }
export const inclineSlides = (s: InclineSettings) => Math.tan(s.angle * deg) > s.muStatic;
export const inclineAcceleration = (s: InclineSettings) => (inclineSlides(s) ? s.gravity * (Math.sin(s.angle * deg) - s.muKinetic * Math.cos(s.angle * deg)) : 0);
export function inclineScene(s: InclineSettings): Scene {
  const a = Math.max(0, inclineAcceleration(s)), th = s.angle * deg;
  const T = a > 0 ? Math.sqrt((2 * s.length) / a) : 3, n = 200;
  const t = Array.from({ length: n + 1 }, (_, i) => (T * i) / n);
  const d = t.map((ti) => Math.min(s.length, 0.5 * a * ti * ti)), v = t.map((ti) => a * ti);
  const top = vec(0, s.length * Math.sin(th)), dir = vec(Math.cos(th), -Math.sin(th)), nrm = vec(Math.sin(th), Math.cos(th));
  const base = s.length * Math.cos(th), H = s.length * Math.sin(th), b = s.length * 0.06;
  const N = s.mass * s.gravity * Math.cos(th), f = inclineSlides(s) ? s.muKinetic * N : s.mass * s.gravity * Math.sin(th);
  const sc = (s.length * 0.25) / (s.mass * s.gravity);
  return {
    t, view: [-s.length * 0.1, -s.length * 0.08, base * 1.1, Math.max(H * 1.25, s.length * 0.3)], assumptions: `Rigid block, constant friction: static μs = ${s.muStatic}, kinetic μk = ${s.muKinetic}. ${inclineSlides(s) ? "tan θ > μs, so it slides." : "tan θ ≤ μs, so static friction holds it."}`,
    frame: (i) => {
      const c = add(add(top, scale(dir, d[i] + b)), scale(nrm, b));
      return [
        { kind: "polygon", points: [vec(0, 0), top, vec(base, 0)], tone: 2 },
        { kind: "ball", at: c, r: b, tone: 0 },
        { kind: "arrow", from: c, to: add(c, vec(0, -s.mass * s.gravity * sc)), label: "mg", tone: 2 },
        { kind: "arrow", from: c, to: add(c, scale(nrm, N * sc)), label: "N", tone: 1 },
        { kind: "arrow", from: c, to: add(c, scale(dir, -f * sc)), label: "f", tone: 0 },
      ];
    },
    series: {
      distance: [{ name: "Distance down the slope", unit: "m", values: d, tone: 0 }],
      speed: [{ name: "v", unit: "m/s", values: v, tone: 1 }],
      energy: [{ name: "Kinetic", unit: "J", values: v.map((x) => 0.5 * s.mass * x * x), tone: 1 }, { name: "Lost to friction", unit: "J", values: d.map((x) => (inclineSlides(s) ? s.muKinetic * N * x : 0)), tone: 2 }, { name: "Potential lost", unit: "J", values: d.map((x) => s.mass * s.gravity * x * Math.sin(th)), tone: 0 }],
    },
    readouts: (i) => [["Time", fmt(t[i], "s")], ["Distance", fmt(d[i], "m")], ["Speed", fmt(v[i], "m/s")], ["Acceleration", fmt(a, "m/s²")]],
  };
}
