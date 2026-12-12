// The usage log (usage-log.ts) and the training-data export (training-export.ts): what a study
// turn writes, that it can be switched off, and that the export joins answers, learning events,
// option counts and placement records into the documented dataset.

import { test } from "node:test";
import assert from "node:assert/strict";
import { Engine } from "../src/engine";
import { Store } from "../src/store";
import { MemFS } from "./memfs";
import type { Attempt } from "../src/evidence";
import { TEACHING } from "../src/engine-common";
import { USAGE_SCHEMA, parseUsage, relativeTo, turnEvent, usageMonth } from "../src/usage-log";
import { TRAINING_SCHEMA, buildTrainingSet, collectTrainingInput, observationsCsv } from "../src/training-export";

const CARD = ["# Calculus", "", "## Overview", "Rates of change.", "", "## Subskills", "", "### 1. Limits", "prerequisites: none", "- A key claim about limits ([[Calc notes]]).", "", "### 2. Derivatives", "prerequisites: 1", "- A key claim about derivatives ([[Calc notes]]).", ""].join("\n");
const BANK = `### Q1
subskill: 1
type: mcq
question: What is the limit of 1/x as x grows?
options:
- A. 1
- B. 0
- C. infinity
answer: B

### Q2
subskill: 2
type: short
question: Differentiate $x^2$.
answer: 2x
`;
const usage = { input: 120, cacheRead: 30, cacheWrite: 0, output: 40, costUsd: 0.002, calls: 1 };

async function setup(record = true) {
  const fs = new MemFS();
  const today = () => "2026-11-15";
  const store = new Store(fs, "Tutor", today);
  const settings: any = { claudePath: "", chatModel: "sonnet", compileModel: "sonnet", utilityModel: "haiku", effort: "low", targetLevel: 4, maxChatWords: 6000, maxTopicWords: 2000, singlePassWords: 6000, smartRouting: false, hardEffort: "high", bankQuiz: true, codePlacement: true, mathCheck: false, recordUsage: record };
  const engine = new Engine(store, () => settings, today);
  const dir = await store.saveCompiled({ title: "Calculus", fm: { subject: "none" }, topicBody: CARD, questionsBody: BANK, target: 4 });
  const calls: any[] = [];
  (engine as any).call = async (o: any) => {
    calls.push(o);
    return { text: "A derivative measures a rate of change. What is the derivative of x^3?", usage };
  };
  const chatIn = (mode: any) => store.newChat(dir, "Calculus", mode, new Date(2026, 10, 15, 9, 0));
  return { fs, store, engine, dir, calls, chatIn };
}

const usageFiles = (fs: MemFS) => [...fs.files.keys()].filter((k) => k.startsWith("Tutor/_logs/usage/"));

test("a model turn writes one usage line with its tokens, and nothing the learner typed", async () => {
  const t = await setup();
  const path = await t.chatIn("expert");
  await t.engine.study(t.dir, path, "Why does the derivative of a constant vanish? secret-words");
  await t.store.logUsage({ v: 1, kind: "noop", t: new Date().toISOString() }); // waits for the queue
  const files = usageFiles(t.fs);
  assert.equal(files.length, 1);
  const text = t.fs.files.get(files[0])!;
  assert.match(text, new RegExp(`schema: ${USAGE_SCHEMA}`));
  assert.doesNotMatch(text, /secret-words/);
  const [ev] = parseUsage(text).filter((e) => e.kind === "turn") as any[];
  assert.equal(ev.path, "model");
  assert.equal(ev.mode, "expert");
  assert.equal(ev.tokens.input, 120);
  assert.equal(ev.tokens.output, 40);
  assert.equal(ev.calls, 1);
  assert.equal(ev.topic, relativeTo("Tutor", t.dir));
  assert.ok(ev.asked, "the reply left a question open");
  assert.equal(ev.error, "");
  // A second turn is appended to the same month file, not a new one.
  await t.engine.study(t.dir, path, "x^2");
  await t.store.logUsage({ v: 1, kind: "noop", t: new Date().toISOString() });
  assert.equal(parseUsage(t.fs.files.get(usageFiles(t.fs)[0])!).filter((e) => e.kind === "turn").length, 2);
});

test("recordUsage off writes no usage log", async () => {
  const t = await setup(false);
  const path = await t.chatIn("expert");
  await t.engine.study(t.dir, path, "hello");
  assert.equal(usageFiles(t.fs).length, 0);
});

test("a failed turn is logged with its error and still throws", async () => {
  const t = await setup();
  (t.engine as any).call = async () => {
    throw new Error("model timed out");
  };
  const path = await t.chatIn("expert");
  await assert.rejects(t.engine.study(t.dir, path, "hello"), /timed out/);
  await t.store.logUsage({ v: 1, kind: "noop", t: new Date().toISOString() });
  const [ev] = parseUsage(t.fs.files.get(usageFiles(t.fs)[0])!).filter((e) => e.kind === "turn") as any[];
  assert.match(ev.error, /timed out/);
});

test("turnEvent reads lessons, hints, reveals and new questions from the session records", () => {
  const base = { t: "2026-11-15T09:00:00.000Z", ms: 1200, topic: "Topics/Calc", chat: "chats/a.md", mode: "auto", local: false, placement: false, teachingActions: TEACHING };
  const lesson = turnEvent({ ...base, intent: "none", before: {}, after: { action: "explain", concept: "calc/limits", skill: 1, pendingQuestion: "" } });
  assert.equal(lesson.taught, true);
  assert.equal(lesson.concept, "calc/limits");
  const hint = turnEvent({ ...base, intent: "hint", before: { pendingQuestion: "Q?", helpGiven: [] }, after: { action: "guided-practice", pendingQuestion: "Q?", helpGiven: ["a hint"], hints: 1 } });
  assert.equal(hint.hinted, true);
  assert.equal(hint.asked, false);
  assert.equal(hint.taught, false);
  const reveal = turnEvent({ ...base, intent: "reveal", before: { pendingQuestion: "Q?", answerExposed: false }, after: { pendingQuestion: "Q?", answerExposed: true } });
  assert.equal(reveal.revealed, true);
  const asked = turnEvent({ ...base, intent: "attempt", before: { pendingQuestion: "Q?" }, after: { pendingQuestion: "Next?", questionId: "Q7", action: "independent-practice" }, attempt: { id: "a1", result: "correct", concept: "calc/limits", skill: 1 } });
  assert.equal(asked.asked, true);
  assert.equal(asked.questionId, "Q7");
  assert.equal(asked.attempt, "a1");
  assert.equal(asked.taught, false);
  assert.equal(usageMonth("2026-11-15T09:00:00.000Z").length, 7);
});

test("the store appends without rewriting when the adapter can, and reads every month back", async () => {
  const fs = new MemFS();
  const appended: string[] = [];
  (fs as any).append = async (p: string, d: string) => {
    appended.push(p);
    fs.files.set(p, fs.files.get(p)! + d);
  };
  const store = new Store(fs, "Tutor");
  await store.logUsage({ v: 1, kind: "turn", t: "2026-10-31T10:00:00" } as any);
  await store.logUsage({ v: 1, kind: "turn", t: "2026-11-01T10:00:00" } as any);
  await store.logUsage({ v: 1, kind: "turn", t: "2026-11-02T10:00:00" } as any);
  assert.equal(appended.length, 1);
  const all = await store.loadUsage();
  assert.deepEqual(all.map((e) => e.t.slice(0, 10)), ["2026-10-31", "2026-11-01", "2026-11-02"]);
});

const att = (o: Partial<Attempt> & { id: string; timestamp: string }): Attempt => ({ v: 2, skill: 1, concept: "c/limits", questionId: "Q1", question: "q", answer: "a", activity: "independent-practice", mode: "auto", difficulty: null, result: "correct", errorType: "", note: "", confidence: null, assisted: false, assistance: [], answerExposed: false, transfer: false, seconds: 20, grading: "deterministic", verification: "verified", assumptions: "", ...o });

test("the export joins answers with gaps, learning events, option counts and placement", () => {
  const set = buildTrainingSet({
    exportedAt: "2026-11-20T00:00:00.000Z",
    usage: [
      turnEvent({ t: "2026-11-02T09:00:00.000Z", ms: 1, topic: "Topics/Calc", chat: "c.md", mode: "auto", local: false, intent: "none", before: {}, after: { action: "explain", concept: "c/limits", skill: 1 }, placement: false, teachingActions: TEACHING }),
    ],
    topics: [
      {
        topic: "Topics/Calc",
        title: "Calculus",
        concepts: [
          { n: 1, id: "c/limits", name: "Limits", prereqs: [] },
          { n: 2, id: "c/derivs", name: "Derivatives", prereqs: [1] },
        ],
        attempts: [
          att({ id: "Topics/Calc/chats/p.md:2", timestamp: "2026-11-01T09:00:00.000Z", activity: "placement", result: "incorrect" }),
          att({ id: "x2", timestamp: "2026-11-03T09:00:00.000Z" }),
          att({ id: "x3", timestamp: "2026-11-10T09:00:00.000Z", result: "partial", assisted: true, assistance: ["hint"] }),
          att({ id: "x4", timestamp: "2026-11-11T09:00:00.000Z", verification: "disputed" }),
          att({ id: "x5", timestamp: "2026-11-12T09:00:00.000Z", skill: 2, concept: "c/derivs", questionId: "Q2", result: "ungraded" }),
        ],
        changes: [],
        taught: { 1: "2026-11-02", 2: "2026-11-05" },
        questions: [
          { id: "Q1", type: "mcq", options: ["1", "0", "inf"] },
          { id: "Q2", type: "short", options: [] },
        ],
        placements: [{ chat: "chats/p.md", mode: "adaptive", asked: ["Q1"], obs: [{ itemId: "Q1", skill: 1, outcome: "incorrect", options: 3, confidence: null }], selfRatings: { 1: 2 }, estimate: { 1: 0.2 } }],
      },
    ],
  });
  assert.equal(set.schema, "study-tutor-training");
  assert.equal(set.version, TRAINING_SCHEMA);
  const [p, a2, a3, a4, a5] = set.observations;
  assert.equal(p.placement, true);
  assert.equal(p.options, 3);
  assert.equal(p.y, 0);
  assert.equal(p.gapDays, null);
  assert.equal(a2.gapDays, 2);
  assert.equal(a2.sinceLearnDays, 1, "the logged lesson on 2 Nov");
  assert.equal(a2.priorN, 1);
  assert.equal(a2.priorCorrect, 0);
  assert.equal(a3.y, 0.5);
  assert.equal(a3.unaided, false);
  assert.equal(a3.hints, 1);
  assert.equal(a4.usable, false);
  assert.equal(a5.usable, false);
  assert.equal(a5.options, 0);
  assert.equal(a5.sinceLearnDays, 7.375, "first-lesson day from state.md for a concept the log never saw taught");
  // The 2 Nov lesson is in the log, so state.md's day for subskill 1 adds no second event.
  assert.deepEqual(set.learningEvents.map((e) => `${e.concept}:${e.kind}`), ["c/limits:lesson", "c/derivs:first-lesson"]);
  assert.deepEqual(set.topics[0].concepts[1].prereqs, ["c/limits"]);
  assert.equal(set.placement[0].mode, "adaptive");
  assert.deepEqual(set.placement[0].answers, ["Topics/Calc/chats/p.md:2"]);
  assert.equal(set.counts.usable, 3);
  assert.equal(set.counts.unaided, 2);
  const csv = observationsCsv(set).trim().split("\n");
  assert.equal(csv.length, 6);
  assert.match(csv[0], /^t,topic,concept,skill,attempt/);
});

test("the export reads a real store after placement and a model turn", async () => {
  const t = await setup();
  const state = await t.store.loadState(t.dir, 4);
  for (const n of Object.keys(state.levels)) state.levels[Number(n)] = null;
  await t.store.saveState(t.dir, state);
  const path = await t.chatIn("tutor");
  await t.engine.study(t.dir, path, "");
  assert.equal((await t.store.loadChat(path)).fm.placement, "on");
  await t.engine.study(t.dir, path, "B");
  await t.store.logUsage({ v: 1, kind: "noop", t: new Date().toISOString() });
  const set = buildTrainingSet(await collectTrainingInput(t.store, "2026-11-20T00:00:00.000Z"));
  assert.ok(set.observations.length >= 1);
  assert.ok(set.observations.every((o) => o.placement));
  assert.ok(set.turns.length >= 2);
  assert.ok(set.turns.every((e) => e.path === "local" && e.placement));
  assert.equal(set.placement.length, 1);
  assert.equal(set.topics[0].concepts.length, 2);
});
