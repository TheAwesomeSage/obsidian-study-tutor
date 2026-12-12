// The code kit: traces of small programs, recorded step by step by running them here, so every
// frame the player shows is what the program actually did. Recursion records frames on the call
// stack and the call tree; linked lists record nodes and pointers; graph search records the
// frontier, the visited set and distances. Pure, no DOM.

import type { Edge } from "./template";
import { NODE_IDS } from "./template";

// ----- Recursion -----
export type RecursiveFunction = "factorial" | "fibonacci" | "power" | "sum-to-n";
export interface RecursionSettings { function: RecursiveFunction; n: number; base: number }
export interface CallNode { id: number; parent: number | null; label: string; value: number | null; depth: number }
export interface RecursionFrame { stack: number[]; nodes: CallNode[]; active: number; event: "call" | "return"; detail: string }
export interface RecursionTrace { frames: RecursionFrame[]; result: number; calls: number; maxDepth: number }

export function traceRecursion(s: RecursionSettings): RecursionTrace {
  const nodes: CallNode[] = [], stack: number[] = [], frames: RecursionFrame[] = [];
  let maxDepth = 0;
  const label = (k: number) => (s.function === "power" ? `power(${s.base}, ${k})` : `${s.function === "sum-to-n" ? "sum" : s.function === "fibonacci" ? "fib" : "fact"}(${k})`);
  const snap = (active: number, event: RecursionFrame["event"], detail: string) => frames.push({ stack: [...stack], nodes: nodes.map((n) => ({ ...n })), active, event, detail });
  const call = (k: number, parent: number | null): number => {
    const id = nodes.length;
    nodes.push({ id, parent, label: label(k), value: null, depth: stack.length });
    stack.push(id); maxDepth = Math.max(maxDepth, stack.length);
    snap(id, "call", `call ${label(k)}`);
    let v: number;
    switch (s.function) {
      case "factorial": v = k <= 1 ? 1 : k * call(k - 1, id); break;
      case "fibonacci": v = k < 2 ? k : call(k - 1, id) + call(k - 2, id); break;
      case "power": v = k === 0 ? 1 : s.base * call(k - 1, id); break;
      case "sum-to-n": v = k === 0 ? 0 : k + call(k - 1, id); break;
    }
    nodes[id].value = v; stack.pop();
    snap(id, "return", `${label(k)} returns ${v}${(s.function === "fibonacci" ? k < 2 : s.function === "factorial" ? k <= 1 : k === 0) ? " (base case)" : ""}`);
    return v;
  };
  const result = call(s.n, null);
  return { frames, result, calls: nodes.length, maxDepth };
}

// ----- Linked list -----
export type ListOperation = "insert-head" | "insert-at" | "delete-value" | "reverse";
export interface ListSettings { values: number[]; operation: ListOperation; value: number; index: number }
export interface ListNode { id: number; value: number; next: number | null; fresh?: boolean; removed?: boolean }
export interface ListFrame { nodes: ListNode[]; head: number | null; pointers: Record<string, number | null>; detail: string }
export interface ListTrace { frames: ListFrame[]; final: number[]; found: boolean }

export function traceList(s: ListSettings): ListTrace {
  const nodes: ListNode[] = s.values.map((value, i) => ({ id: i, value, next: i + 1 < s.values.length ? i + 1 : null }));
  let head: number | null = nodes.length ? 0 : null;
  const pointers: Record<string, number | null> = {};
  const frames: ListFrame[] = [];
  const snap = (detail: string) => frames.push({ nodes: nodes.map((n) => ({ ...n })), head, pointers: { ...pointers }, detail });
  let found = true;
  snap("Start: head points at the first node.");
  const fresh = (): number => { const id = nodes.length; nodes.push({ id, value: s.value, next: null, fresh: true }); pointers.new = id; snap(`Create a node holding ${s.value}.`); return id; };
  if (s.operation === "insert-head" || (s.operation === "insert-at" && s.index === 0)) {
    const n = fresh();
    nodes[n].next = head; snap("new.next = head");
    head = n; snap("head = new");
  } else if (s.operation === "insert-at") {
    let curr = head!; pointers.curr = curr; snap("curr = head");
    for (let i = 0; i < s.index - 1; i++) { curr = nodes[curr].next!; pointers.curr = curr; snap(`curr = curr.next (index ${i + 1})`); }
    const n = fresh();
    nodes[n].next = nodes[curr].next; snap("new.next = curr.next");
    nodes[curr].next = n; snap("curr.next = new");
  } else if (s.operation === "delete-value") {
    if (head !== null && nodes[head].value === s.value) {
      nodes[head].removed = true; const old = head; head = nodes[head].next; pointers.removed = old; snap(`The head holds ${s.value}: head = head.next`);
    } else {
      let prev = head, curr = head === null ? null : nodes[head].next;
      pointers.prev = prev; pointers.curr = curr; snap("prev = head, curr = head.next");
      while (curr !== null && nodes[curr].value !== s.value) { prev = curr; curr = nodes[curr].next; pointers.prev = prev; pointers.curr = curr; snap(`${nodes[prev].value} ≠ ${s.value}: move prev and curr along`); }
      if (curr === null) { found = false; snap(`curr reached the end: ${s.value} is not in the list, nothing changes.`); }
      else { nodes[prev!].next = nodes[curr].next; nodes[curr].removed = true; snap(`Found ${s.value}: prev.next = curr.next`); }
    }
  } else {
    let prev: number | null = null, curr: number | null = head;
    pointers.prev = prev; pointers.curr = curr; snap("prev = null, curr = head");
    while (curr !== null) {
      const next: number | null = nodes[curr].next; pointers.next = next; snap("next = curr.next");
      nodes[curr].next = prev; snap("curr.next = prev");
      prev = curr; curr = next; pointers.prev = prev; pointers.curr = curr; delete pointers.next; snap("prev = curr, curr = next");
    }
    head = prev; snap("head = prev");
  }
  const final: number[] = [];
  for (let at = head, guard = 0; at !== null && guard < 32; at = nodes[at].next, guard++) final.push(nodes[at].value);
  snap(`Done: ${final.length ? final.join(" → ") : "empty list"}`);
  return { frames, final, found };
}

// ----- Graph search -----
export type SearchAlgorithm = "bfs" | "dfs" | "dijkstra";
export interface GraphSettings { algorithm: SearchAlgorithm; nodes: number; edges: Edge[]; start: string; target: string }
export interface GraphFrame { current: string | null; frontier: string[]; visited: string[]; dist: Record<string, number>; edge: [string, string] | null; detail: string }
export interface GraphTrace { frames: GraphFrame[]; order: string[]; dist: Record<string, number> }

export const graphNodes = (s: Pick<GraphSettings, "nodes">) => NODE_IDS.slice(0, s.nodes);
export function adjacency(s: Pick<GraphSettings, "nodes" | "edges">): Map<string, { to: string; w: number }[]> {
  const adj = new Map(graphNodes(s).map((n) => [n, [] as { to: string; w: number }[]]));
  for (const e of s.edges) { adj.get(e.from)?.push({ to: e.to, w: e.weight }); adj.get(e.to)?.push({ to: e.from, w: e.weight }); }
  for (const list of adj.values()) list.sort((a, b) => (a.to < b.to ? -1 : a.to > b.to ? 1 : a.w - b.w));
  return adj;
}

export function traceGraph(s: GraphSettings): GraphTrace {
  const adj = adjacency(s), frames: GraphFrame[] = [], order: string[] = [], dist: Record<string, number> = {};
  const snap = (current: string | null, frontier: string[], edge: [string, string] | null, detail: string) => frames.push({ current, frontier: [...frontier], visited: [...order], dist: { ...dist }, edge, detail });
  if (s.algorithm === "bfs") {
    const queue = [s.start]; dist[s.start] = 0;
    snap(null, queue, null, `Queue holds ${s.start}`);
    while (queue.length) {
      const u = queue.shift()!; order.push(u); snap(u, queue, null, `Dequeue ${u} and visit it`);
      for (const { to } of adj.get(u)!) if (!(to in dist)) { dist[to] = dist[u] + 1; queue.push(to); snap(u, queue, [u, to], `Enqueue ${to} (distance ${dist[to]})`); }
    }
  } else if (s.algorithm === "dfs") {
    const path: string[] = [];
    const visit = (u: string, from: string | null) => {
      order.push(u); path.push(u); snap(u, path, from ? [from, u] : null, `Visit ${u}`);
      for (const { to } of adj.get(u)!) if (!order.includes(to)) visit(to, u);
      path.pop(); snap(path[path.length - 1] ?? null, path, null, `Back from ${u}`);
    };
    visit(s.start, null);
  } else {
    const done = new Set<string>(); dist[s.start] = 0;
    snap(null, [s.start], null, `Distance to ${s.start} is 0`);
    for (;;) {
      const open = Object.keys(dist).filter((n) => !done.has(n)).sort((a, b) => dist[a] - dist[b] || (a < b ? -1 : 1));
      if (!open.length) break;
      const u = open[0]; done.add(u); order.push(u); snap(u, open.slice(1), null, `Settle ${u} at distance ${dist[u]}`);
      for (const { to, w } of adj.get(u)!) if (!done.has(to) && (!(to in dist) || dist[u] + w < dist[to])) { dist[to] = dist[u] + w; snap(u, Object.keys(dist).filter((n) => !done.has(n)), [u, to], `Distance to ${to} becomes ${dist[to]}`); }
    }
  }
  snap(null, [], null, `Visited ${order.join(", ")}`);
  return { frames, order, dist };
}
