import type { VisualLesson } from "./contracts";
import { systemsQuestion } from "./systems-modules";
import { defaultSettings, simTemplate } from "../sims/template";
import { simQuestion } from "../sims/spec";
import { GENERIC_ID, GENERIC_VERSION, genericDefaults } from "../sims/generic";
import { EXAMPLE_BLUEPRINT } from "../sims/generate";
/** Engineering fixtures, never presented as generated from the learner's vault. */
const base = { schemaVersion: 1 as const, moduleVersion:"1.0.0", sourceRefs:[{path:"fixtures/engineering-example.md",contentHash:"b8f7297b274987869d9a923a1ec3f1cb10fbdfe8e67bafa3eb05c040f107c9b1",excerpt:"Synthetic engineering fixture. Not a learner note or a real-note benchmark."}], assetIds:[],hint:"Use the model's individual steps to justify the result." };
export const FIXTURES:Record<string,VisualLesson>={
  projectile:{...base,moduleId:"projectile",assetIds:["kenney.physics.flag-blue"],objective:"Predict where the projectile will land",settings:{speed:10,angle:45,gravity:9.81,speedRange:[8,12],angleRange:[20,70],target:10.2,tolerance:0.35},assessmentId:"range-prediction",predictionQuestion:"How far will it travel, and why does horizontal velocity stay constant?"},
  plot:{...base,moduleId:"function-plotter",objective:"Connect a curve to its changing slope",settings:{family:"polynomial",coefficients:[0,0,1],scale:1,shiftX:0,shiftY:0,domain:[-4,4],viewport:[-4,10,4,-2],pointX:1},assessmentId:"slope-at-point",predictionQuestion:"What happens to the tangent slope as the point moves to the right?"},
  algorithm:{...base,moduleId:"algorithm",objective:"Trace how bubble sort orders an array",settings:{algorithm:"bubble-sort",values:[7,3,9,2,5],target:9,index:2},assessmentId:"trace-result",predictionQuestion:"Which pair will swap first, and what will the final array contain?"},
  external:{...base,moduleId:"phet-external",objective:"Explain the independence of horizontal and vertical motion",settings:{simulation:"projectile-motion",question:"With no air resistance, compare the time to land at two horizontal launch speeds. Explain using the source's independence of components."},assessmentId:"external-reflection",predictionQuestion:"Will a greater horizontal speed change the landing time from the same height?"},
};

// Software Systems blueprints. The question is the module's own, written by code from the blueprint.
const systems = (moduleId: string, assessmentId: string, objective: string, settings: VisualLesson["settings"], hint: string): VisualLesson => {
  const lesson: VisualLesson = { ...base, moduleId, assessmentId, objective, settings, hint, predictionQuestion: "" };
  return { ...lesson, predictionQuestion: systemsQuestion(lesson) ?? "" };
};
const state = (id: string, label: string) => ({ id, label, group: "", note: "" });
const row = (id: string, label: string, group: string, note = "") => ({ id, label, group, note });
Object.assign(FIXTURES, {
  process: systems("process-states", "final-state", "Follow processes through the scheduler's state transitions", {
    model: "process-states",
    processes: [{ id: "P1", state: "running" }, { id: "P2", state: "ready" }, { id: "P3", state: "new" }],
    steps: [{ event: "wait", pid: "P1" }, { event: "dispatch", pid: "P2" }, { event: "admit", pid: "P3" }, { event: "timeout", pid: "P2" }, { event: "wake", pid: "P1" }, { event: "dispatch", pid: "P3" }, { event: "exit", pid: "P3" }, { event: "dispatch", pid: "P1" }],
    focus: "P2",
  }, "Only one process runs at a time; a timeout sends the running process back to the ready queue."),
  race: systems("race-condition", "final-value", "See how an interleaving loses an update to a shared counter", {
    model: "race", variable: "counter", initial: 0,
    threads: [{ id: "A", delta: 1, times: 1 }, { id: "B", delta: 1, times: 1 }],
    schedule: ["A", "B", "A", "B", "A", "B"], lock: false,
  }, "Each thread adds to the value it read, not to the value in memory when it writes."),
  ring: systems("circular-buffer", "ring-count", "Track head, tail and count as a ring buffer fills, empties and wraps", {
    model: "ring-buffer", capacity: 4, head: 2, values: [7, 3], overflow: "reject",
    steps: [{ op: "push", value: 5 }, { op: "push", value: 8 }, { op: "push", value: 1 }, { op: "pop" }, { op: "pop" }, { op: "pop" }, { op: "pop" }, { op: "pop" }, { op: "push", value: 6 }],
  }, "Head equals tail both when the ring is full and when it is empty; the count tells them apart."),
  descriptors: systems("descriptor-tables", "shared-refcount", "Follow descriptors into the open-file and inode tables through dup, fork and dup2", {
    model: "descriptor-tables",
    files: [{ path: "/tmp/log.txt", inode: 4021 }, { path: "/tmp/data.csv", inode: 4022 }],
    pids: [100],
    steps: [{ op: "open", pid: 100, path: "/tmp/log.txt" }, { op: "dup", pid: 100, fd: 3 }, { op: "fork", pid: 100, child: 101 }, { op: "write", pid: 101, fd: 3, bytes: 120 }, { op: "open", pid: 101, path: "/tmp/data.csv" }, { op: "dup2", pid: 101, fd: 5, to: 3 }, { op: "close", pid: 100, fd: 4 }],
    focusPid: 100, focusFd: 3,
  }, "dup and fork copy pointers to an open-file entry; they do not open the file again."),
  diagram: systems("systems-diagram", "follow-path", "Read the five-state process model as a state machine", {
    layout: "state-machine", title: "Five-state process model", groups: [],
    nodes: [state("new", "New"), state("ready", "Ready"), state("running", "Running"), state("terminated", "Terminated"), state("waiting", "Waiting")],
    edges: [{ from: "new", to: "ready", label: "admit" }, { from: "ready", to: "running", label: "dispatch" }, { from: "running", to: "ready", label: "timeout" }, { from: "running", to: "waiting", label: "wait" }, { from: "waiting", to: "ready", label: "wake" }, { from: "running", to: "terminated", label: "exit" }],
    markers: [], highlights: ["running"], start: "ready", path: ["dispatch", "timeout", "dispatch", "wait"],
  }, "Each event leaves a state by exactly one arrow."),
  diagramRing: systems("systems-diagram", "follow-path", "Read a ring buffer's head and tail", {
    layout: "ring", title: "Pipe buffer", groups: [],
    nodes: [state("s0", "5"), state("s1", "8"), state("s2", "empty"), state("s3", "7")],
    edges: [], markers: [{ label: "head", at: "s3" }, { label: "tail", at: "s2" }], highlights: ["s3", "s0", "s1"], start: "s3", path: ["next", "next"],
  }, "The slot after the last one is slot 0."),
  diagramTables: systems("systems-diagram", "follow-path", "Follow a descriptor to its open file and inode", {
    layout: "pointer-tables", title: "Descriptor, open-file and inode tables",
    groups: [{ id: "fds", label: "Process 100 fds" }, { id: "open", label: "Open-file table" }, { id: "inodes", label: "Inode table" }],
    nodes: [row("fd3", "fd 3", "fds"), row("fd4", "fd 4", "fds"), row("e1", "entry 1", "open", "offset 120"), row("i1", "inode 4021", "inodes", "/tmp/log.txt")],
    edges: [{ from: "fd3", to: "e1", label: "file" }, { from: "fd4", to: "e1", label: "file" }, { from: "e1", to: "i1", label: "inode" }],
    markers: [], highlights: ["e1"], start: "fd4", path: ["file", "inode"],
  }, "Two descriptors can share one open-file entry."),
});

// Simulation templates, each with its default scene. The question is the template's own.
const sim = (key: string, moduleId: string, assessmentId: string, objective: string, hint: string): void => {
  const lesson: VisualLesson = { ...base, moduleId, assessmentId, objective, hint, settings: defaultSettings(simTemplate(moduleId)!), predictionQuestion: "" };
  FIXTURES[key] = { ...lesson, predictionQuestion: simQuestion(lesson) ?? "" };
};
sim("simOscillator", "sim-oscillator", "period", "Relate a spring's period to its mass and stiffness", "A stiffer spring pulls back harder for the same stretch.");
sim("simPendulum", "sim-pendulum", "period", "See how a pendulum's period depends on its length", "Watch whether a heavier bob changes the timing.");
sim("simCollisions", "sim-collisions", "v1-after", "Apply conservation of momentum to a head-on collision", "Total momentum before equals total momentum after.");
sim("simOrbit", "sim-orbit", "period", "Connect orbital speed, radius and period", "Compare the launch speed with the speed for a circular orbit.");
sim("simDrag", "sim-projectile-drag", "range-no-drag", "Compare projectile range with and without air drag", "Without drag the horizontal velocity never changes.");
sim("simRecursion", "sim-recursion", "calls", "Trace recursive calls on the call stack", "Each call waits for the call it makes to return.");
sim("simList", "sim-linked-list", "final-list", "Reverse a singly linked list by moving pointers", "Each step turns one next pointer around.");
sim("simGraph", "sim-graph-search", "visit-order", "Trace breadth-first search with a queue", "A queue serves the oldest entry first.");
sim("simIncline", "sim-incline", "acceleration", "Resolve forces on a slope with friction", "Only the weight's component along the slope pulls the block down.");
sim("simRc", "sim-rc-circuit", "time-constant", "Relate a capacitor's charging time to R and C", "Bigger R or bigger C both slow the charging.");
sim("simWaves", "sim-waves", "node-spacing", "See standing waves form from two opposite travelling waves", "Look for points on the string that never move.");
sim("simCharges", "sim-charges", "field-at-midpoint", "Add the fields of two point charges", "Each charge's field points away from a positive charge and towards a negative one.");
sim("simRiemann", "sim-riemann", "sum", "Approximate an integral with rectangles", "Each strip's height is the function at its left edge.");
sim("simNewton", "sim-newton", "x1", "Follow one step of Newton's method", "The tangent meets the x-axis at the next guess.");
sim("simTaylor", "sim-taylor", "approximation", "Approximate sin x with a polynomial", "Only odd powers appear in sin x's series.");
sim("simMatrix", "sim-matrix", "determinant", "Read a matrix as a transformation of the plane", "The columns are where the basis vectors land.");
sim("simDice", "sim-dice", "probability", "Find the distribution of the sum of two dice", "Count the ways each sum can happen.");
sim("simSorting", "sim-sorting", "comparisons", "Count the comparisons insertion sort makes", "Each new element is compared until it finds its place.");
sim("simBst", "sim-bst", "traversal", "Walk a binary search tree in preorder", "Preorder visits a node before its subtrees.");
sim("simHash", "sim-hash-table", "collisions", "Resolve hash collisions with linear probing", "Two keys collide when they have the same remainder.");
sim("simDp", "sim-dp", "answer", "Fill a longest common subsequence table", "Matching letters extend the diagonal.");

// A generated simulation: the worked example blueprint, as the generation step would save it.
{
  const lesson: VisualLesson = { ...base, moduleId: GENERIC_ID, moduleVersion: GENERIC_VERSION, assessmentId: "a1", objective: "Relate a spring's period to its mass and stiffness (generated)", hint: "The period does not depend on how far it is pulled.", settings: genericDefaults(EXAMPLE_BLUEPRINT), predictionQuestion: "" };
  FIXTURES.simGenerated = { ...lesson, predictionQuestion: simQuestion(lesson) ?? "" };
}
