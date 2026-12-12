// The usage log: one line per study turn, kept in the vault so the learner model and placement
// model can later be fitted to this learner's own history (forgetting rate, slip, guess, the
// value of hints and lessons). docs/USAGE-DATA.md documents every field.
//
// It complements, and never duplicates, what is already saved: answers stay in each topic's
// evidence.md, levels in state.md. A turn line points to its attempt by id. What only the log
// has: every turn that taught, hinted or asked without an answer being marked, the model's
// token use and cost, and how long each turn took.
//
// Nothing the learner typed is copied here, and nothing leaves the vault. Pure functions; the
// store does the writing (Store.logUsage).

import type { Usage } from "./claude";

/** Bumped when a field changes meaning or is removed. Adding a field does not bump it. */
export const USAGE_SCHEMA = 1;

/** Which path handled the turn: plain code (placement, bank, bridge, probe, assess) or a model. */
export type TurnPath = "model" | "local";

/** One study turn, as Engine.study finished it. */
export interface TurnEvent {
  v: 1;
  kind: "turn";
  /** When the learner sent the message (ISO). */
  t: string;
  /** Wall time of the turn, in milliseconds. */
  ms: number;
  /** The topic folder, relative to the Study Tutor root, and its chat file, relative to the topic. */
  topic: string;
  chat: string;
  /** The chat's mode (tutor, auto, quiz, teach, expert...). */
  mode: string;
  path: TurnPath;
  /** Stable concept id and subskill number in focus after the turn. Empty / null when none. */
  concept: string;
  skill: number | null;
  /** What the learner's message was read as: attempt, hint, reveal, skip, switch, question, none. */
  intent: string;
  /** The instructional action of the step after the turn (explain, worked-example, independent-practice...). */
  action: string;
  /** A lesson, worked example or re-explanation was delivered this turn: a learning event, not an observation. */
  taught: boolean;
  /** The learner asked for, or was given, a hint on the open question this turn. */
  hinted: boolean;
  /** The answer to the open question was shown this turn. */
  revealed: boolean;
  /** A new question was left open for the learner. Its id, when it has one. */
  asked: boolean;
  questionId: string;
  /** Hints given so far on the question that is open now. */
  hints: number;
  /** Placement was running in this chat during the turn. */
  placement: boolean;
  /** The attempt recorded this turn (its id in evidence.md), and its result. Empty when none. */
  attempt: string;
  result: string;
  /** Level changes this turn, as the plugin worded them. */
  changes: number;
  /** Self-reported confidence sent with the message, 0 to 1. */
  confidence: number | null;
  /** Model use. All zero on a local turn. */
  tokens: { input: number; cacheRead: number; cacheWrite: number; output: number };
  costUsd: number;
  calls: number;
  model: string;
  route: string;
  /** The turn failed with this message (stopped, timed out, model error). Empty on success. */
  error: string;
}

/** Placeholder for kinds added later (placement sessions, reviews). Readers keep lines they do not know. */
export type UsageEvent = TurnEvent | ({ v: number; kind: string; t: string } & Record<string, unknown>);

const str = (x: unknown, max = 200): string => (typeof x === "string" ? x.slice(0, max) : "");
const num = (x: unknown): number => (typeof x === "number" && Number.isFinite(x) ? x : 0);

/** The month file a time belongs to: "2026-12". Local time, so a late-night session stays in its month. */
export function usageMonth(t: string): string {
  const d = new Date(t);
  if (Number.isNaN(d.getTime())) return "unknown";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** What a finished turn looks like, for `turnEvent`. Only plain values: the engine fills it in. */
export interface TurnFacts {
  t: string;
  ms: number;
  topic: string;
  chat: string;
  mode: string;
  local: boolean;
  intent: string;
  /** The session record before and after the turn (chat frontmatter `session`), parsed. */
  before: Partial<SessionLike>;
  after: Partial<SessionLike>;
  placement: boolean;
  teachingActions: string[];
  attempt?: { id: string; result: string; concept?: string; skill?: number } | null;
  changes?: number;
  confidence?: number | null;
  usage?: Usage | null;
  model?: string;
  route?: string;
  error?: string;
}

/** The fields of SessionRecord (session.ts) the log reads. */
export interface SessionLike {
  concept: string;
  skill: number | null;
  action: string;
  pendingQuestion: string;
  questionId: string;
  askedAt: string;
  helpGiven: string[];
  answerExposed: boolean;
  hints: number;
}

/** Builds the log line for one turn. Never throws. */
export function turnEvent(f: TurnFacts): TurnEvent {
  const b = f.before ?? {};
  const a = f.after ?? {};
  const action = str(a.action, 60);
  const helpBefore = Array.isArray(b.helpGiven) ? b.helpGiven.length : 0;
  const helpAfter = Array.isArray(a.helpGiven) ? a.helpGiven.length : 0;
  const samePending = !!a.pendingQuestion && a.pendingQuestion === b.pendingQuestion;
  const asked = !!a.pendingQuestion && (!samePending || (!!a.askedAt && a.askedAt !== b.askedAt));
  const u = f.usage;
  return {
    v: 1,
    kind: "turn",
    t: f.t,
    ms: Math.max(0, Math.round(num(f.ms))),
    topic: str(f.topic, 300),
    chat: str(f.chat, 300),
    mode: str(f.mode, 20),
    path: f.local ? "local" : "model",
    concept: str(f.attempt?.concept || a.concept || b.concept, 80),
    skill: typeof f.attempt?.skill === "number" ? f.attempt.skill : typeof a.skill === "number" ? a.skill : typeof b.skill === "number" ? b.skill : null,
    intent: str(f.intent, 20),
    action,
    taught: !f.error && f.teachingActions.includes(action) && !f.attempt,
    hinted: f.intent === "hint" || (samePending && helpAfter > helpBefore),
    revealed: !b.answerExposed && !!a.answerExposed,
    asked,
    questionId: asked ? str(a.questionId, 120) : "",
    hints: num(a.hints),
    placement: f.placement,
    attempt: str(f.attempt?.id, 400),
    result: str(f.attempt?.result, 20),
    changes: Math.max(0, Math.round(num(f.changes))),
    confidence: typeof f.confidence === "number" && f.confidence >= 0 && f.confidence <= 1 ? f.confidence : null,
    tokens: { input: num(u?.input), cacheRead: num(u?.cacheRead), cacheWrite: num(u?.cacheWrite), output: num(u?.output) },
    costUsd: num(u?.costUsd),
    calls: num(u?.calls),
    model: str(f.model, 80),
    route: str(f.route, 40),
    error: str(f.error, 300),
  };
}

/** The header every month file starts with. */
export const USAGE_HEAD = `---\ntutor: usage-log\nschema: ${USAGE_SCHEMA}\n---\nStudy turns, one per line, oldest first. Saved only in this vault, for fitting the learner model to your own history. Fields: docs/USAGE-DATA.md in the plugin. Turn it off under Settings → Study Tutor → Record usage for model fitting.\n\n`;

/** Reads usage lines back from a month file. Damaged lines and lines of an unknown newer schema are kept apart. */
export function parseUsage(md: string): UsageEvent[] {
  const out: UsageEvent[] = [];
  for (const line of md.split(/\r?\n/)) {
    if (!line.startsWith("{")) continue;
    try {
      const r = JSON.parse(line);
      if (r && typeof r === "object" && typeof r.kind === "string" && typeof r.t === "string" && typeof r.v === "number") out.push(r as UsageEvent);
    } catch {
      /* one damaged line does not cost the rest */
    }
  }
  return out;
}

/** The session record a chat carries in its frontmatter, as far as the log needs it. Empty when none. */
export function sessionOf(chat: { fm: Record<string, unknown> } | null | undefined): Partial<SessionLike> {
  const raw = chat?.fm?.session;
  if (typeof raw !== "string" || !raw.trim()) return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === "object" ? (v as Partial<SessionLike>) : {};
  } catch {
    return {};
  }
}

/** A vault path relative to a folder, with forward slashes. The path itself when it is not inside. */
export function relativeTo(folder: string, path: string): string {
  const f = folder.replace(/\\/g, "/").replace(/\/+$/, "");
  const p = path.replace(/\\/g, "/");
  return f && p.startsWith(`${f}/`) ? p.slice(f.length + 1) : p;
}
