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

// ----- Sorting -----
export type SortAlgorithm = "bubble" | "insertion" | "selection" | "merge" | "quick";
export interface SortSettings { algorithm: SortAlgorithm; values: number[] }
export interface SortFrame { values: number[]; active: number[]; event: "compare" | "swap" | "write" | "done"; sorted: number[]; detail: string }
export interface SortTrace { frames: SortFrame[]; comparisons: number; swaps: number; writes: number; final: number[] }

/** Counts every comparison between two elements, every swap, and every write into the array (merge sort writes, it does not swap). */
export function traceSort(s: SortSettings): SortTrace {
  const a = s.values.slice(), frames: SortFrame[] = [], done = new Set<number>();
  let comparisons = 0, swaps = 0, writes = 0;
  const snap = (event: SortFrame["event"], active: number[], detail: string) => frames.push({ values: a.slice(), active, event, sorted: [...done], detail });
  const less = (i: number, j: number) => { comparisons++; snap("compare", [i, j], `compare a[${i}] = ${a[i]} with a[${j}] = ${a[j]}`); return a[i] < a[j]; };
  const swap = (i: number, j: number) => { if (i === j) return; [a[i], a[j]] = [a[j], a[i]]; swaps++; snap("swap", [i, j], `swap a[${i}] and a[${j}]`); };
  const n = a.length;
  switch (s.algorithm) {
    case "bubble":
      for (let end = n - 1; end > 0; end--) { for (let i = 0; i < end; i++) if (less(i + 1, i)) swap(i, i + 1); done.add(end); }
      break;
    case "insertion":
      for (let i = 1; i < n; i++) for (let j = i; j > 0 && less(j, j - 1); j--) swap(j, j - 1);
      break;
    case "selection":
      for (let i = 0; i < n - 1; i++) { let m = i; for (let j = i + 1; j < n; j++) if (less(j, m)) m = j; swap(i, m); done.add(i); }
      break;
    case "merge": {
      const sort = (lo: number, hi: number) => {
        if (hi - lo < 2) return;
        const mid = (lo + hi) >> 1; sort(lo, mid); sort(mid, hi);
        const merged: number[] = []; let i = lo, j = mid;
        while (i < mid && j < hi) merged.push(less(j, i) ? a[j++] : a[i++]);
        while (i < mid) merged.push(a[i++]);
        while (j < hi) merged.push(a[j++]);
        merged.forEach((v, k) => { a[lo + k] = v; writes++; snap("write", [lo + k], `write ${v} to a[${lo + k}]`); });
      };
      sort(0, n);
      break;
    }
    case "quick": {
      // Lomuto partition with the last element as the pivot.
      const sort = (lo: number, hi: number) => {
        if (lo >= hi) { if (lo === hi) done.add(lo); return; }
        let p = lo;
        for (let j = lo; j < hi; j++) if (less(j, hi)) { swap(p, j); p++; }
        swap(p, hi); done.add(p);
        sort(lo, p - 1); sort(p + 1, hi);
      };
      sort(0, n - 1);
      break;
    }
  }
  for (let i = 0; i < n; i++) done.add(i);
  snap("done", [], `sorted with ${comparisons} comparisons, ${swaps} swaps${writes ? `, ${writes} writes` : ""}`);
  return { frames, comparisons, swaps, writes, final: a };
}

// ----- Binary search trees -----
export type Traversal = "inorder" | "preorder" | "postorder" | "level-order";
export interface BstSettings { keys: number[]; traversal: Traversal }
export interface BstNode { key: number; left: number | null; right: number | null; depth: number; parent: number | null }
export interface BstFrame { nodes: BstNode[]; path: number[]; visited: number[]; detail: string }
export interface BstTrace { frames: BstFrame[]; order: number[]; height: number; nodes: BstNode[] }

/** Inserts the keys in order (a repeated key is ignored), then walks the chosen traversal. */
export function traceBst(s: BstSettings): BstTrace {
  const nodes: BstNode[] = [], frames: BstFrame[] = [], visited: number[] = [];
  const snap = (path: number[], detail: string) => frames.push({ nodes: nodes.map((x) => ({ ...x })), path, visited: [...visited], detail });
  for (const key of s.keys) {
    if (!nodes.length) { nodes.push({ key, left: null, right: null, depth: 0, parent: null }); snap([0], `insert ${key} as the root`); continue; }
    let at = 0; const path = [0];
    for (;;) {
      const n = nodes[at];
      if (key === n.key) { snap(path.slice(), `${key} is already in the tree`); break; }
      const side = key < n.key ? "left" : "right";
      if (n[side] === null) { nodes.push({ key, left: null, right: null, depth: n.depth + 1, parent: at }); n[side] = nodes.length - 1; path.push(nodes.length - 1); snap(path, `insert ${key} as the ${side} child of ${n.key}`); break; }
      at = n[side]!; path.push(at);
    }
  }
  const order: number[] = [];
  const visit = (i: number) => { order.push(nodes[i].key); visited.push(i); snap([i], `visit ${nodes[i].key}`); };
  const walk = (i: number | null) => {
    if (i === null) return;
    if (s.traversal === "preorder") visit(i);
    walk(nodes[i].left);
    if (s.traversal === "inorder") visit(i);
    walk(nodes[i].right);
    if (s.traversal === "postorder") visit(i);
  };
  if (s.traversal === "level-order") { const q = nodes.length ? [0] : []; while (q.length) { const i = q.shift()!; visit(i); for (const c of [nodes[i].left, nodes[i].right]) if (c !== null) q.push(c); } }
  else walk(nodes.length ? 0 : null);
  return { frames, order, height: Math.max(0, ...nodes.map((x) => x.depth)), nodes };
}

// ----- Hash tables -----
export type HashMethod = "linear-probing" | "chaining";
export interface HashSettings { keys: number[]; size: number; method: HashMethod }
export interface HashFrame { slots: number[][]; active: number | null; detail: string }
export interface HashTrace { frames: HashFrame[]; slotOf: Record<string, number>; collisions: number }

/** h(k) = k mod size (made non-negative). A collision is each time a key meets an occupied slot. */
export function traceHash(s: HashSettings): HashTrace {
  const slots: number[][] = Array.from({ length: s.size }, () => []), frames: HashFrame[] = [], slotOf: Record<string, number> = {};
  let collisions = 0;
  const snap = (active: number | null, detail: string) => frames.push({ slots: slots.map((x) => x.slice()), active, detail });
  snap(null, `Empty table of ${s.size} slots; h(k) = k mod ${s.size}`);
  for (const k of s.keys) {
    let i = ((k % s.size) + s.size) % s.size;
    snap(i, `h(${k}) = ${i}`);
    if (s.method === "chaining") { if (slots[i].length) collisions++; slots[i].push(k); slotOf[k] = i; snap(i, `${slots[i].length > 1 ? "collision: " : ""}add ${k} to the chain in slot ${i}`); continue; }
    while (slots[i].length) { collisions++; const next = (i + 1) % s.size; snap(i, `slot ${i} is taken by ${slots[i][0]}: try slot ${next}`); i = next; }
    slots[i].push(k); slotOf[k] = i; snap(i, `put ${k} in slot ${i}`);
  }
  return { frames, slotOf, collisions };
}

// ----- Dynamic programming -----
export type DpProblem = "lcs" | "edit-distance";
export interface DpSettings { problem: DpProblem; first: string; second: string }
export interface DpFrame { table: (number | null)[][]; cell: [number, number] | null; detail: string }
export interface DpTrace { frames: DpFrame[]; answer: number }

/** Fills the table row by row. LCS: longest common subsequence length. Edit distance: insertions, deletions and substitutions, each costing 1. */
export function traceDp(s: DpSettings): DpTrace {
  const a = s.first, b = s.second, frames: DpFrame[] = [];
  const t: (number | null)[][] = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(null));
  const snap = (cell: [number, number] | null, detail: string) => frames.push({ table: t.map((r) => r.slice()), cell, detail });
  for (let i = 0; i <= a.length; i++) t[i][0] = s.problem === "lcs" ? 0 : i;
  for (let j = 0; j <= b.length; j++) t[0][j] = s.problem === "lcs" ? 0 : j;
  snap(null, s.problem === "lcs" ? "First row and column: 0 (nothing in common with an empty string)" : "First row and column: the distance from an empty string is the length");
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    const same = a[i - 1] === b[j - 1], up = t[i - 1][j]!, left = t[i][j - 1]!, diag = t[i - 1][j - 1]!;
    if (s.problem === "lcs") { t[i][j] = same ? diag + 1 : Math.max(up, left); snap([i, j], same ? `${a[i - 1]} = ${b[j - 1]}: diagonal + 1 = ${t[i][j]}` : `${a[i - 1]} ≠ ${b[j - 1]}: max(above, left) = ${t[i][j]}`); }
    else { t[i][j] = same ? diag : 1 + Math.min(up, left, diag); snap([i, j], same ? `${a[i - 1]} = ${b[j - 1]}: copy the diagonal, ${t[i][j]}` : `${a[i - 1]} ≠ ${b[j - 1]}: 1 + min(delete, insert, substitute) = ${t[i][j]}`); }
  }
  return { frames, answer: t[a.length][b.length]! };
}
