// The training-data export: everything the plugin has saved about one learner, joined into one
// versioned dataset for fitting the learner model (learner-model.ts on its branch) and the
// placement model: observations (marked answers with the features those models need), learning
// events (lessons, hints, answers shown), the prerequisite graph, and placement records.
//
// It reads the vault and writes nothing there: scripts/export-training-data.mjs runs it over a
// Study Tutor folder with a read-only file system. docs/USAGE-DATA.md documents every field.

import type { Attempt, LevelChange } from "./evidence";
import { baseQuestionId } from "./families";
import type { Question } from "./formats";
import type { Store } from "./store";
import { TurnEvent, UsageEvent, relativeTo } from "./usage-log";

/** Bumped when a field changes meaning or is removed. Adding a field does not bump it. */
export const TRAINING_SCHEMA = 1;

export interface TopicInput {
  /** Topic folder, relative to the Study Tutor root. */
  topic: string;
  title: string;
  concepts: { n: number; id: string; name: string; prereqs: number[] }[];
  attempts: Attempt[];
  changes: LevelChange[];
  /** The day a lesson on each subskill was first delivered (state.md). */
  taught: Record<number, string>;
  questions: Pick<Question, "id" | "type" | "options" | "family">[];
  /** Chats with placement records in their frontmatter: placement_obs, self_ratings, placement_estimate. */
  placements: { chat: string; mode: string; asked: unknown; obs: unknown; selfRatings: unknown; estimate: unknown }[];
}

export interface TrainingInput {
  topics: TopicInput[];
  usage: UsageEvent[];
  exportedAt: string;
}

export interface Observation {
  t: string;
  topic: string;
  concept: string;
  skill: number;
  attempt: string;
  questionId: string;
  family: string;
  activity: string;
  taskType: string;
  result: string;
  /** 1 correct, 0.5 partial, 0 incorrect or skipped. Null when ungraded. */
  y: number | null;
  /** Counts as evidence: graded, not disputed, and not a cold probe (which the models ignore). */
  usable: boolean;
  unaided: boolean;
  assisted: boolean;
  hints: number;
  answerShown: boolean;
  transfer: boolean;
  probe: boolean;
  placement: boolean;
  grading: string;
  verification: string;
  confidence: number | null;
  seconds: number | null;
  difficulty: number | null;
  /** Answer options for a multiple-choice bank question (sets the guess rate); 0 otherwise. */
  options: number;
  /** Days since the previous answer on this concept, and since the latest learning event before this answer. */
  gapDays: number | null;
  sinceLearnDays: number | null;
  /** Earlier usable answers on this concept, and how many were correct. */
  priorN: number;
  priorCorrect: number;
}

export interface LearningEvent {
  t: string;
  topic: string;
  concept: string;
  skill: number | null;
  /** lesson, hint, answer-shown, or first-lesson (only a day is known, from state.md, for history before the usage log). */
  kind: "lesson" | "hint" | "answer-shown" | "first-lesson";
  source: "usage" | "state";
}

export interface TrainingSet {
  schema: "study-tutor-training";
  version: typeof TRAINING_SCHEMA;
  exportedAt: string;
  notes: string[];
  topics: { topic: string; title: string; concepts: { n: number; id: string; name: string; prereqs: string[] }[] }[];
  observations: Observation[];
  learningEvents: LearningEvent[];
  placement: { topic: string; chat: string; mode: string; asked: unknown; obs: unknown; selfRatings: unknown; estimate: unknown; answers: string[] }[];
  levelChanges: (LevelChange & { topic: string })[];
  turns: TurnEvent[];
  counts: { observations: number; usable: number; unaided: number; learningEvents: number; turns: number; tokens: number; costUsd: number; concepts: number; spanDays: number };
}

const DAY = 86400000;
const days = (a: string, b: string): number | null => {
  const x = Date.parse(a);
  const y = Date.parse(b);
  return Number.isFinite(x) && Number.isFinite(y) ? Math.round(((y - x) / DAY) * 1000) / 1000 : null;
};
const Y: Record<string, number> = { correct: 1, partial: 0.5, incorrect: 0, skipped: 0 };

/** Joins what was saved into one dataset. Pure: no file is read here. */
export function buildTrainingSet(input: TrainingInput): TrainingSet {
  const turns = input.usage.filter((e): e is TurnEvent => e.kind === "turn" && e.v === 1);
  // Learning events: from the usage log where it exists, from state.md's first-lesson day before it.
  const learning: LearningEvent[] = [];
  for (const e of turns) {
    if (e.error || !e.concept) continue;
    const base = { t: e.t, topic: e.topic, concept: e.concept, skill: e.skill, source: "usage" as const };
    if (e.taught) learning.push({ ...base, kind: "lesson" });
    if (e.hinted) learning.push({ ...base, kind: "hint" });
    if (e.revealed) learning.push({ ...base, kind: "answer-shown" });
  }
  for (const tp of input.topics) {
    for (const [n, day] of Object.entries(tp.taught)) {
      const c = tp.concepts.find((k) => k.n === Number(n));
      if (!c || !day) continue;
      const logged = learning.some((l) => l.topic === tp.topic && l.concept === c.id && l.kind === "lesson" && l.t.slice(0, 10) <= day);
      if (!logged) learning.push({ t: `${day}T00:00:00.000Z`, topic: tp.topic, concept: c.id, skill: c.n, kind: "first-lesson", source: "state" });
    }
  }
  learning.sort((a, b) => a.t.localeCompare(b.t));

  const observations: Observation[] = [];
  for (const tp of input.topics) {
    const options: Record<string, number> = {};
    const family: Record<string, string> = {};
    for (const q of tp.questions) {
      if (q.type === "mcq" && q.options.length >= 2) options[q.id] = q.options.length;
      if (q.family) family[q.id] = q.family;
    }
    const byConcept = new Map<string, Attempt[]>();
    for (const a of [...tp.attempts].sort((x, y) => x.timestamp.localeCompare(y.timestamp))) {
      const key = a.concept || `skill:${a.skill}`;
      const prior = byConcept.get(key) ?? [];
      const usablePrior = prior.filter(usable);
      const last = prior[prior.length - 1];
      const learnedAt = learning.filter((l) => l.topic === tp.topic && (l.concept === a.concept || (!a.concept && l.skill === a.skill)) && l.t <= a.timestamp).pop();
      const y = a.result in Y ? Y[a.result] : null;
      const base = baseQuestionId(a.questionId);
      observations.push({
        t: a.timestamp,
        topic: tp.topic,
        concept: a.concept,
        skill: a.skill,
        attempt: a.id,
        questionId: a.questionId,
        family: a.family || family[base] || "",
        activity: a.activity,
        taskType: a.taskType ?? "",
        result: a.result,
        y,
        usable: usable(a),
        unaided: !a.assisted && !a.answerExposed,
        assisted: a.assisted,
        hints: a.assistance.length,
        answerShown: a.answerExposed,
        transfer: a.transfer,
        probe: !!a.probe,
        placement: a.activity === "placement",
        grading: a.grading,
        verification: a.verification,
        confidence: a.confidence,
        seconds: a.seconds,
        difficulty: a.difficulty,
        options: options[base] ?? options[a.questionId] ?? 0,
        gapDays: last ? days(last.timestamp, a.timestamp) : null,
        sinceLearnDays: learnedAt ? days(learnedAt.t, a.timestamp) : null,
        priorN: usablePrior.length,
        priorCorrect: usablePrior.filter((p) => p.result === "correct").length,
      });
      byConcept.set(key, [...prior, a]);
    }
  }
  observations.sort((a, b) => a.t.localeCompare(b.t));

  const placement = input.topics.flatMap((tp) => tp.placements.map((p) => ({ topic: tp.topic, ...p, answers: tp.attempts.filter((a) => a.activity === "placement" && a.id.includes(p.chat)).map((a) => a.id) })));
  const times = [...observations.map((o) => o.t), ...turns.map((e) => e.t)].sort();
  const concepts = new Set(observations.map((o) => `${o.topic}|${o.concept || o.skill}`));
  return {
    schema: "study-tutor-training",
    version: TRAINING_SCHEMA,
    exportedAt: input.exportedAt,
    notes: [
      "Observations are marked answers from each topic's evidence.md. Fit forgetting and learning on rows with usable = true; unaided = true are the rows the models predict.",
      "Learning events before the usage log started are only the first lesson day per concept (kind first-lesson, time 00:00 UTC).",
      "Nothing the learner typed is included. The dataset stays wherever you save it: the export makes no network call.",
    ],
    topics: input.topics.map((tp) => ({ topic: tp.topic, title: tp.title, concepts: tp.concepts.map((c) => ({ n: c.n, id: c.id, name: c.name, prereqs: c.prereqs.map((n) => tp.concepts.find((k) => k.n === n)?.id ?? `skill:${n}`) })) })),
    observations,
    learningEvents: learning,
    placement,
    levelChanges: input.topics.flatMap((tp) => tp.changes.map((c) => ({ ...c, topic: tp.topic }))),
    turns,
    counts: {
      observations: observations.length,
      usable: observations.filter((o) => o.usable).length,
      unaided: observations.filter((o) => o.usable && o.unaided).length,
      learningEvents: learning.length,
      turns: turns.length,
      tokens: turns.reduce((s, e) => s + e.tokens.input + e.tokens.cacheRead + e.tokens.cacheWrite + e.tokens.output, 0),
      costUsd: Math.round(turns.reduce((s, e) => s + e.costUsd, 0) * 10000) / 10000,
      concepts: concepts.size,
      spanDays: times.length > 1 ? Math.round(((Date.parse(times[times.length - 1]) - Date.parse(times[0])) / DAY) * 10) / 10 : 0,
    },
  };
}

function usable(a: Attempt): boolean {
  return a.result !== "ungraded" && a.verification !== "disputed" && !a.probe;
}

const OBS_COLUMNS: (keyof Observation)[] = ["t", "topic", "concept", "skill", "attempt", "questionId", "family", "activity", "taskType", "result", "y", "usable", "unaided", "assisted", "hints", "answerShown", "transfer", "probe", "placement", "grading", "verification", "confidence", "seconds", "difficulty", "options", "gapDays", "sinceLearnDays", "priorN", "priorCorrect"];

/** The observations as CSV, one row per answer, for fitting in a spreadsheet, Python or R. */
export function observationsCsv(set: TrainingSet): string {
  const cell = (v: unknown): string => {
    if (v === null || v === undefined) return "";
    const s = typeof v === "boolean" ? (v ? "1" : "0") : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [OBS_COLUMNS.join(","), ...set.observations.map((o) => OBS_COLUMNS.map((k) => cell(o[k])).join(","))].join("\n") + "\n";
}

const parsed = (x: unknown): unknown => {
  if (typeof x !== "string") return x ?? null;
  try {
    return JSON.parse(x);
  } catch {
    return x || null;
  }
};

/** Reads what the export needs through the store. The caller decides whether writes are possible: the script passes a file system that drops them. */
export async function collectTrainingInput(store: Store, exportedAt = new Date().toISOString()): Promise<TrainingInput> {
  const topics: TopicInput[] = [];
  for (const ref of await store.listTopics()) {
    try {
      const topic = await store.loadTopic(ref.dir);
      const state = await store.loadState(ref.dir, 4);
      const pre = await store.prereqs(ref.dir, topic);
      const questions = await store.loadQuestions(ref.dir).catch(() => []);
      const placements: TopicInput["placements"] = [];
      for (const c of await store.listChats(ref.dir)) {
        try {
          const chat = await store.loadChat(c);
          const fm = chat.fm as Record<string, unknown>;
          if (fm.placement_obs === undefined && fm.self_ratings === undefined && fm.placement_estimate === undefined && fm.placement === undefined) continue;
          placements.push({ chat: relativeTo(ref.dir, c), mode: typeof fm.placement_mode === "string" ? fm.placement_mode : "fixed", asked: parsed(fm.placement_asked), obs: parsed(fm.placement_obs), selfRatings: parsed(fm.self_ratings), estimate: parsed(fm.placement_estimate) });
        } catch {
          /* an unreadable chat is skipped */
        }
      }
      topics.push({
        topic: relativeTo(store.root, ref.dir),
        title: ref.title,
        concepts: Object.keys(state.names).map(Number).sort((a, b) => a - b).map((n) => ({ n, id: state.concepts[n] ?? "", name: state.names[n] ?? "", prereqs: pre[n] ?? [] })),
        attempts: state.attempts,
        changes: state.changes,
        taught: state.taught,
        questions,
        placements,
      });
    } catch {
      /* a damaged topic is skipped, not the export */
    }
  }
  return { topics, usage: await store.loadUsage(), exportedAt };
}
