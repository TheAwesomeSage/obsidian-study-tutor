// Draws a validated simulation lesson in the activity player: the physics kit's scenes with a
// live graph, or the code kit's traces (call stack and tree, list pointers, graph search). All
// geometry comes from the kits; every string is set as text, never parsed as markup.

import type { JsonObject, VisualLesson } from "../visuals/contracts";
import { el, slider, svgEl } from "../visuals/dom";
import type { AnswerSpec } from "../visuals/systems-view";
import { controlsOf, simTemplate, type ParamDef } from "./template";
import { physicsScene, validateSimSettings } from "./spec";
import { fmt, type Scene, type Shape, type Vec2 } from "./physics";
import { adjacency, graphNodes, traceGraph, traceList, traceRecursion, type GraphSettings, type ListSettings, type RecursionSettings } from "./code";

export interface SimView {
  steps: number;
  /** Positions per second of play, and per press of Step. */
  pace: number;
  stepSize: number;
  render(position: number): void;
  reset(): void;
  lock(): void;
  response(): JsonObject;
  answer: AnswerSpec;
}
export interface SimHooks { settings(): void }

const TONES = ["#397bbd", "#27917d", "#d78a34"];
const SVG = "http://www.w3.org/2000/svg";
const svgRoot = (host: HTMLElement, w: number, h: number, label: string) => {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", `0 0 ${w} ${h}`); svg.setAttribute("role", "img"); svg.setAttribute("aria-label", label);
  host.append(svg); return svg;
};

const number: AnswerSpec["parse"] = (raw) => { const t = raw.trim(); const n = Number(t); return t && Number.isFinite(n) ? n : undefined; };
const numbers: AnswerSpec["parse"] = (raw) => { const t = raw.trim().replace(/^\[|\]$/g, "").trim(); if (!t) return []; const p = t.split(/[\s,→>-]+/).filter(Boolean).map(Number); return p.every(Number.isFinite) ? p : undefined; };
const letters: AnswerSpec["parse"] = (raw) => { const p = raw.toUpperCase().replace(/[^A-H]+/g, " ").trim().split(" ").filter(Boolean); return p.length ? p : undefined; };

function answerSpec(lesson: VisualLesson): AnswerSpec {
  const a = simTemplate(lesson.moduleId)!.assessments[lesson.assessmentId];
  if (lesson.assessmentId === "final-list") return { label: "The list from head to tail", help: "Write the values in order, such as 3, 7, 1.", parse: numbers };
  if (lesson.assessmentId === "visit-order") return { label: "Nodes in the order visited", help: "Write node names in order, such as A, C, B.", parse: letters };
  return { label: `Your answer${a.unit ? ` (${a.unit})` : ""}`, help: "Write a number, such as 2.4.", parse: number };
}

/** Builds the stage for a valid simulation lesson. */
export function mountSim(stage: HTMLElement, controls: HTMLElement, lesson: VisualLesson, hooks: SimHooks): SimView {
  const t = simTemplate(lesson.moduleId)!;
  el(stage, "p", t.title, "stv-equation");
  return t.kit === "physics" ? mountPhysics(stage, controls, lesson, hooks) : mountCode(stage, lesson);
}

// ----- Physics -----

function mountPhysics(stage: HTMLElement, controls: HTMLElement, lesson: VisualLesson, hooks: SimHooks): SimView {
  const t = simTemplate(lesson.moduleId)!;
  const s = lesson.settings, initial = structuredClone(s);
  const box = el(stage, "div", "", "stv-scene"); box.tabIndex = 0;
  const svg = svgRoot(box, 800, 420, `${t.title} animation`);
  const graphBox = el(stage, "div", "", "stv-scene");
  const graph = svgRoot(graphBox, 800, 190, "Graph over time");
  const telemetry = el(stage, "div", "", "stv-telemetry");
  const caption = el(stage, "p", "", "stv-caption");
  let scene: Scene = physicsScene(lesson.moduleId, s);
  let current = 0;
  const show = String(s.show);
  const rebuild = () => { scene = physicsScene(lesson.moduleId, s); caption.textContent = scene.assumptions; view.steps = scene.t.length - 1; view.pace = view.steps / Math.max(scene.t[scene.t.length - 1], 1e-9); view.stepSize = Math.max(1, view.steps / 40); };
  const sliders = controlsOf(t).map((k) => {
    const p = t.params[k] as Extract<ParamDef, { type: "number" | "integer" }>;
    const step = p.type === "integer" ? 1 : Number(((p.max - p.min) / 200).toPrecision(2));
    const ctl = slider(controls, `${p.label}${p.unit ? ` (${p.unit})` : ""}`, p.min, p.max, step, Number(s[k]), (n) => {
      const before = s[k]; s[k] = n;
      // A setting that fails the checks (for example an unbound orbit) is undone, not shown.
      if (validateSimSettings(lesson.moduleId, lesson.assessmentId, s).length) { s[k] = before; ctl.set(Number(before)); return; }
      rebuild(); view.render(0); hooks.settings();
    });
    return { k, ctl };
  });

  const draw = (i: number) => {
    const [l, b, r, top] = scene.view;
    const k = Math.min(760 / (r - l), 380 / (top - b));
    const ox = 20 + (760 - k * (r - l)) / 2, oy = 400 - (380 - k * (top - b)) / 2;
    const P = (p: Vec2) => [ox + (p.x - l) * k, oy - (p.y - b) * k] as const;
    svg.replaceChildren();
    for (const sh of scene.frame(i) as Shape[]) {
      switch (sh.kind) {
        case "wall": case "rod": { const [x1, y1] = P(sh.from), [x2, y2] = P(sh.to); svgEl(svg, "line", { x1, y1, x2, y2, stroke: sh.kind === "rod" ? "var(--stv-text)" : "var(--stv-muted)", "stroke-width": sh.kind === "rod" ? 2.5 : 3 }); break; }
        case "anchor": { const [x, y] = P(sh.at); svgEl(svg, "rect", { x: x - 18, y: y - 4, width: 36, height: 6, fill: "var(--stv-muted)" }); svgEl(svg, "circle", { cx: x, cy: y, r: 4, fill: "var(--stv-text)" }); break; }
        case "spring": {
          const [x1, y1] = P(sh.from), [x2, y2] = P(sh.to), n = 14, dx = (x2 - x1) / n, dy = (y2 - y1) / n, len = Math.hypot(x2 - x1, y2 - y1) || 1, nx = -(y2 - y1) / len * 9, ny = (x2 - x1) / len * 9;
          const pts = [`${x1},${y1}`]; for (let j = 1; j < n; j++) pts.push(`${x1 + dx * j + (j % 2 ? nx : -nx)},${y1 + dy * j + (j % 2 ? ny : -ny)}`); pts.push(`${x2},${y2}`);
          svgEl(svg, "polyline", { points: pts.join(" "), fill: "none", stroke: "var(--stv-muted)", "stroke-width": 2 }); break;
        }
        case "path": if (sh.points.length > 1) svgEl(svg, "polyline", { points: sh.points.map((p) => P(p).join(",")).join(" "), fill: "none", stroke: TONES[sh.tone], "stroke-width": 2, ...(sh.dashed ? { "stroke-dasharray": "5 5", opacity: 0.7 } : {}) }); break;
        case "ball": { const [x, y] = P(sh.at); svgEl(svg, "circle", { cx: x, cy: y, r: Math.max(5, sh.r * k), fill: TONES[sh.tone], stroke: "var(--stv-surface)", "stroke-width": 2 }); if (sh.label) svgEl(svg, "text", { x, y: y + 4, "text-anchor": "middle", fill: "#fff", "font-size": 12, "font-weight": 700 }, sh.label); break; }
        case "box": { const [x, y] = P({ x: sh.at.x - sh.w / 2, y: sh.at.y + sh.h / 2 }); svgEl(svg, "rect", { x, y, width: sh.w * k, height: sh.h * k, rx: 4, fill: TONES[sh.tone] }); if (sh.label) svgEl(svg, "text", { x: x + (sh.w * k) / 2, y: y + (sh.h * k) / 2 + 5, "text-anchor": "middle", fill: "#fff", "font-size": 14, "font-weight": 700 }, sh.label); break; }
        case "arrow": {
          const [x1, y1] = P(sh.from), [x2, y2] = P(sh.to);
          if (Math.hypot(x2 - x1, y2 - y1) < 2) break;
          const a = Math.atan2(y2 - y1, x2 - x1), q = 7;
          svgEl(svg, "line", { x1, y1, x2, y2, stroke: TONES[sh.tone], "stroke-width": 2.5 });
          svgEl(svg, "path", { d: `M${x2 - q * Math.cos(a - 0.5)},${y2 - q * Math.sin(a - 0.5)} L${x2},${y2} L${x2 - q * Math.cos(a + 0.5)},${y2 - q * Math.sin(a + 0.5)}`, fill: "none", stroke: TONES[sh.tone], "stroke-width": 2.5 });
          svgEl(svg, "text", { x: x2 + 6, y: y2 - 6, fill: TONES[sh.tone], "font-size": 13 }, sh.label); break;
        }
      }
    }
    // The graph of the chosen observable, the whole run in light lines and the part so far in full.
    graph.replaceChildren();
    const list = scene.series[show] ?? Object.values(scene.series)[0];
    const T = scene.t[scene.t.length - 1] || 1;
    const all = list.flatMap((x) => x.values);
    // Fit the axis to the data, so a nearly constant quantity (a circular orbit's radius) shows its small changes.
    let lo = Math.min(...all), hi = Math.max(...all);
    const pad = Math.max((hi - lo) * 0.08, Math.max(Math.abs(hi), Math.abs(lo)) * 0.02, 1e-9); lo -= pad; hi += pad;
    const gx = (tt: number) => 60 + (tt / T) * 720, gy = (v: number) => 160 - ((v - lo) / (hi - lo)) * 140;
    if (lo < 0 && hi > 0) svgEl(graph, "line", { x1: 60, y1: gy(0), x2: 780, y2: gy(0), stroke: "var(--stv-line)" });
    svgEl(graph, "line", { x1: 60, y1: 160, x2: 780, y2: 160, stroke: "var(--stv-line)" });
    svgEl(graph, "line", { x1: 60, y1: 20, x2: 60, y2: 160, stroke: "var(--stv-line)" });
    svgEl(graph, "text", { x: 54, y: 24, "text-anchor": "end", fill: "var(--stv-muted)", "font-size": 11 }, fmt(hi));
    svgEl(graph, "text", { x: 54, y: 162, "text-anchor": "end", fill: "var(--stv-muted)", "font-size": 11 }, fmt(lo));
    svgEl(graph, "text", { x: 780, y: 180, "text-anchor": "end", fill: "var(--stv-muted)", "font-size": 11 }, `time (s), 0 to ${fmt(T)}`);
    list.forEach((ser, j) => {
      const pts = ser.values.map((v, n) => `${gx(scene.t[n])},${gy(v)}`);
      svgEl(graph, "polyline", { points: pts.join(" "), fill: "none", stroke: TONES[ser.tone], "stroke-width": 1.5, opacity: 0.25 });
      if (i > 0) svgEl(graph, "polyline", { points: pts.slice(0, i + 1).join(" "), fill: "none", stroke: TONES[ser.tone], "stroke-width": 2.5 });
      svgEl(graph, "text", { x: 70 + j * 150, y: 14, fill: TONES[ser.tone], "font-size": 12, "font-weight": 600 }, `${ser.name}${ser.unit ? ` (${ser.unit})` : ""}`);
    });
    svgEl(graph, "line", { x1: gx(scene.t[i]), y1: 20, x2: gx(scene.t[i]), y2: 160, stroke: "var(--stv-muted)", "stroke-dasharray": "3 4" });
    telemetry.replaceChildren();
    for (const [label, value] of scene.readouts(i)) { const cell = el(telemetry, "div"); el(cell, "span", label); el(cell, "strong", value); }
  };
  const view: SimView = {
    steps: 0, pace: 1, stepSize: 1,
    render(position) { current = Math.max(0, Math.min(view.steps, Math.floor(position))); draw(current); },
    reset() { for (const k of Object.keys(initial)) s[k] = structuredClone(initial[k]); for (const { k, ctl } of sliders) { ctl.set(Number(s[k])); ctl.input.disabled = false; } rebuild(); },
    lock() { for (const { ctl } of sliders) ctl.input.disabled = true; },
    response: () => ({ settings: JSON.parse(JSON.stringify(s)), time: scene.t[current] }),
    answer: answerSpec(lesson),
  };
  rebuild();
  return view;
}

// ----- Code -----

function mountCode(stage: HTMLElement, lesson: VisualLesson): SimView {
  const s = lesson.settings as unknown;
  const board = el(stage, "div", "", "stv-sys-board"); board.tabIndex = 0;
  const detail = el(stage, "p", "", "stv-trace-line"); detail.setAttribute("aria-live", "polite");
  let steps = 0;
  let draw: (i: number) => void;
  if (lesson.moduleId === "sim-recursion") {
    const trace = traceRecursion(s as RecursionSettings);
    steps = trace.frames.length;
    const cols = el(board, "div", "", "stv-sim-cols");
    const stackBox = el(cols, "div", "", "stv-sim-stack");
    const treeBox = el(cols, "div", "", "stv-scene");
    const last = trace.frames[trace.frames.length - 1].nodes;
    // Lay the call tree out once from the final frame: leaves left to right, parents over their children.
    const kids = new Map<number, number[]>(); for (const n of last) if (n.parent !== null) kids.set(n.parent, [...(kids.get(n.parent) ?? []), n.id]);
    const xs = new Map<number, number>(); let leaf = 0;
    const place = (id: number): number => { const c = kids.get(id) ?? []; const x = c.length ? c.map(place).reduce((a, b) => a + b, 0) / c.length : leaf++; xs.set(id, x); return x; };
    place(0);
    const depth = Math.max(...last.map((n) => n.depth)) + 1, W = Math.max(leaf, 1), w = Math.max(420, W * 124), h = depth * 64 + 20;
    const nx = (id: number) => (W === 1 ? w / 2 : 62 + (xs.get(id)! / (W - 1)) * (w - 124)), ny = (d: number) => 30 + d * 64;
    const svg = svgRoot(treeBox, w, h, "Call tree");
    // A wide tree scrolls sideways rather than shrinking its labels.
    if (w > 640) svg.style.width = `${w}px`;
    draw = (i) => {
      const f = i > 0 ? trace.frames[i - 1] : null;
      stackBox.replaceChildren(); el(stackBox, "strong", "Call stack (top first)");
      const stack = f ? [...f.stack].reverse() : [];
      if (!stack.length) el(stackBox, "p", f ? "empty" : "not started", "stv-caption");
      for (const id of stack) el(stackBox, "div", f!.nodes[id].label, `stv-sim-frame${id === f!.active ? " is-current" : ""}`);
      svg.replaceChildren();
      const nodes = f?.nodes ?? [];
      for (const n of nodes) if (n.parent !== null) svgEl(svg, "line", { x1: nx(n.parent), y1: ny(n.depth - 1) + 14, x2: nx(n.id), y2: ny(n.depth) - 14, class: "stv-sys-edge" });
      for (const n of nodes) {
        const g = svgEl(svg, "g", { class: `stv-sys-state${n.value !== null ? " is-on" : ""}${f && n.id === f.active ? " is-current" : ""}` });
        svgEl(g, "rect", { x: nx(n.id) - 58, y: ny(n.depth) - 14, width: 116, height: 28, rx: 6, class: "stv-sys-box" });
        svgEl(g, "text", { x: nx(n.id), y: ny(n.depth) + 4, "text-anchor": "middle", class: "stv-sys-label" }, n.value === null ? n.label : `${n.label} = ${n.value}`);
      }
      detail.textContent = f ? `${f.event.toUpperCase()} · ${f.detail}` : `Ready. ${trace.calls} calls will be made.`;
    };
  } else if (lesson.moduleId === "sim-linked-list") {
    const trace = traceList(s as ListSettings);
    steps = trace.frames.length - 1;
    const box = el(board, "div", "", "stv-scene");
    const maxNodes = Math.max(...trace.frames.map((f) => f.nodes.length));
    const w = Math.max(480, maxNodes * 96 + 80), svg = svgRoot(box, w, 200, "Linked list");
    draw = (i) => {
      const f = trace.frames[i];
      // Draw nodes in list order from head, then any node not reachable (new or removed) at the end.
      const order: number[] = []; for (let at = f.head, g = 0; at !== null && g < 32; at = f.nodes[at].next, g++) if (!order.includes(at)) order.push(at); else break;
      for (const n of f.nodes) if (!order.includes(n.id)) order.push(n.id);
      const x = (id: number) => 50 + order.indexOf(id) * 96, y = 90;
      svg.replaceChildren();
      const defs = svgEl(svg, "defs", {}); const m = svgEl(defs, "marker", { id: "stv-sim-arrow", viewBox: "0 0 10 10", refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: "auto-start-reverse" }); svgEl(m, "path", { d: "M0,0 L10,5 L0,10 z", class: "stv-sys-head" });
      for (const n of f.nodes) {
        const g = svgEl(svg, "g", { class: `stv-sys-slot${n.fresh ? " is-on" : ""}${n.removed ? " is-muted" : ""}` });
        svgEl(g, "rect", { x: x(n.id), y: y - 20, width: 60, height: 40, rx: 6, class: "stv-sys-box" });
        svgEl(g, "text", { x: x(n.id) + 22, y: y + 6, "text-anchor": "middle", class: "stv-sys-label" }, String(n.value));
        svgEl(g, "line", { x1: x(n.id) + 44, y1: y - 20, x2: x(n.id) + 44, y2: y + 20, class: "stv-sys-edge" });
        if (n.next === null) svgEl(g, "text", { x: x(n.id) + 52, y: y + 5, "text-anchor": "middle", class: "stv-sys-note" }, "∅");
        else { const tx = x(n.next), back = tx <= x(n.id); svgEl(svg, "path", { d: back ? `M${x(n.id) + 52},${y + 20} C${x(n.id) + 52},${y + 60} ${tx + 30},${y + 60} ${tx + 30},${y + 22}` : `M${x(n.id) + 52},${y} L${tx - 2},${y}`, fill: "none", class: "stv-sys-edge", "marker-end": "url(#stv-sim-arrow)" }); }
      }
      const labels: [string, number | null][] = [["head", f.head], ...Object.entries(f.pointers)];
      const stacked = new Map<number, number>();
      for (const [name, at] of labels) {
        if (at === null || at === undefined) continue;
        const k = stacked.get(at) ?? 0; stacked.set(at, k + 1);
        svgEl(svg, "text", { x: x(at) + 22, y: y - 30 - k * 16, "text-anchor": "middle", class: "stv-sys-marker-label" }, name);
      }
      const nulls = labels.filter(([n, at]) => at === null && n !== "removed").map(([n]) => n);
      if (nulls.length) svgEl(svg, "text", { x: 10, y: 190, class: "stv-sys-note" }, `${nulls.join(", ")} = null`);
      detail.textContent = `Step ${i} / ${steps} · ${f.detail}`;
    };
  } else {
    const g = s as GraphSettings, trace = traceGraph(g), names = graphNodes(g), adj = adjacency(g);
    steps = trace.frames.length - 1;
    const box = el(board, "div", "", "stv-scene");
    const svg = svgRoot(box, 520, 340, "Graph");
    const side = el(board, "div", "", "stv-sim-stack");
    const at = (n: string) => { const a = (2 * Math.PI * names.indexOf(n)) / names.length - Math.PI / 2; return [260 + 130 * Math.cos(a), 170 + 130 * Math.sin(a)] as const; };
    draw = (i) => {
      const f = trace.frames[i];
      svg.replaceChildren();
      for (const e of g.edges) {
        const [x1, y1] = at(e.from), [x2, y2] = at(e.to), on = !!f.edge && ((f.edge[0] === e.from && f.edge[1] === e.to) || (f.edge[0] === e.to && f.edge[1] === e.from));
        svgEl(svg, "line", { x1, y1, x2, y2, class: `stv-sys-edge${on ? " is-on" : ""}` });
        if (g.algorithm === "dijkstra") { const mx = (x1 + x2) / 2, my = (y1 + y2) / 2; svgEl(svg, "rect", { x: mx - 10, y: my - 9, width: 20, height: 18, rx: 4, class: "stv-sys-label-bg" }); svgEl(svg, "text", { x: mx, y: my + 4, "text-anchor": "middle", class: "stv-sys-edge-label" }, String(e.weight)); }
      }
      for (const n of names) {
        const [x, y] = at(n), cls = `stv-sys-state${f.visited.includes(n) ? " is-on" : ""}${f.current === n ? " is-current" : ""}${f.frontier.includes(n) ? "" : !f.visited.includes(n) && !(adj.get(n)?.length) ? " is-muted" : ""}`;
        const grp = svgEl(svg, "g", { class: cls });
        svgEl(grp, "circle", { cx: x, cy: y, r: 22, class: "stv-sys-box" });
        svgEl(grp, "text", { x, y: y + 5, "text-anchor": "middle", class: "stv-sys-label" }, n);
        if (n in f.dist) svgEl(svg, "text", { x, y: y - 28, "text-anchor": "middle", class: "stv-sys-marker-label" }, `d=${f.dist[n]}`);
      }
      side.replaceChildren();
      el(side, "strong", g.algorithm === "bfs" ? "Queue (front first)" : g.algorithm === "dfs" ? "Recursion path" : "Unsettled, nearest first");
      el(side, "div", f.frontier.join(", ") || "empty", "stv-sim-frame");
      el(side, "strong", "Visited");
      el(side, "div", f.visited.join(", ") || "none yet", "stv-sim-frame");
      detail.textContent = `Step ${i} / ${steps} · ${f.detail}`;
    };
  }
  el(stage, "p", "The trace is recorded by running the program here; every step shown is what it actually did.", "stv-caption");
  return {
    steps, pace: 1.5, stepSize: 1,
    render(position) { draw(Math.max(0, Math.min(steps, Math.floor(position)))); },
    reset() {}, lock() {},
    response: (): JsonObject => ({ steps }),
    answer: answerSpec(lesson),
  };
}

