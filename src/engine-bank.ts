// Turns answered from the question bank and marked by code: placement, and practice in Practise and Adaptive.
// Part of the engine (see engine.ts): each function takes the engine it works for, and the
// engine has a method of the same name that calls it. No Obsidian imports.

import { zeroUsage, type Usage } from "./claude";
import { Attempt, Grading, Outcome, TASK_TYPES, TaskType, recordAttempt } from "./evidence";
import { Chat, Grade, LearnerState, tallyBank, Mode, Question, objectiveStamp, answerText, chatWords, codeMark, differentNumbers, fmList, fmNum, fmStr, formatQuizQuestion, givesUp, looksLikeQuestion, mcqLetter, nextPart, parseMcqReply, placementQuestions, sameSequence, sameShortAnswer, schedule, setLevel } from "./formats";
import { Decision } from "./policy";
import { readPresentationRequest } from "./presentation";
import { sessionFor } from "./session";
import { ToolResult } from "./tools";
import { ReasoningAssessment, finalExpression, withCheck } from "./reasoning";
import { gradeOfOutcome, normaliseMark, outcomeOfGrade, withNote } from "./grading";
import { secondsPerItem, tutorSchedules } from "./scheduler";
import { IdeaStatus, coverageOf, ideaLabel, ideaOfQuestion, nextMove } from "./coverage";
import { BankPurpose, TurnResult, TurnOpts, MAX_ANSWER_SECONDS, answerFrom, applyAttempt, hearAnswer, pickQuizQuestion } from "./engine-common";
import { type BankTask, dueMistake, fadedFor, followUp, freshVariant, markTask, metBefore, mistakeUpdates, pairedFor, taskHelp, taskOf } from "./bankvariants";
import { baseQuestionId } from "./families";
import { CodeRunRecord, codeGradingQuestion, codeRunMarkdown, codeRunRecord, codeSource, looksLikeCode, markCodeRun, notRun, sentAsCode, solutionMarkdown } from "./codequestions";
import type { CodeRunReport, CodeTask } from "./codetask";
import type { Engine } from "./engine";
import { partActivity } from "./engine-activities";
import { reservedQuestions } from "./coursepkg";
import { prereqMap } from "./formats";
import { type PlacementChoice, type PlacementItem, type PlacementObs, type PlacementOutcome, type PlacementSkill, type SelfRating, nextPlacementItem, placementStart } from "./placement-model";

/**
 * Places a new learner with plain code: one multiple-choice or short question per subskill
 * from the bank, marked without a model, then starting levels are set from the results.
 * Returns null when placement does not apply, and the caller then runs a normal turn.
 */
export async function placementTurn(eng: Engine, dir: string, chatPath: string, message: string, opts: TurnOpts = {}): Promise<TurnResult | null> {
  const s = eng.settings();
  const now = new Date().toISOString();
  const chat = await eng.store.loadChat(chatPath);
  const mode = (fmStr(chat.fm, "mode", "tutor") as Mode) || "tutor";
  const phase = fmStr(chat.fm, "placement");
  const text = message.trim();
  const state = await eng.store.loadState(dir, s.targetLevel);
  const questions = await eng.store.loadQuestions(dir);
  const usage = zeroUsage();
  const tools: ToolResult[] = [];
  const say = async (reply: string, open: Question | null): Promise<TurnResult> => {
    chat.messages.push({ role: "tutor", text: reply });
    eng.bankSession(chat, state, mode, open, { action: "diagnose", reason: "Quick questions to find your starting level. The plugin marks them, so they use no tokens." }, now);
    await eng.store.saveChat(chatPath, chat);
    return { reply, changes: [], state, usage, local: true, tools };
  };

  if (phase === "on" && NEW_TO_THIS.test(text)) {
    // A learner starting from scratch: no levels are set (nothing was shown), and teaching starts at the beginning.
    if (text) chat.messages.push({ role: "you", text });
    chat.fm.placement = "done";
    chat.fm.placement_step = fmStr(chat.fm, "placement_mode") === "adaptive" ? "done" : "";
    chat.fm.card = "";
    chat.fm.queue = [];
    chat.fm.pending_confidence = "";
    chat.fm.await_continue = "yes";
    const first = Object.keys(state.names).map(Number).sort((a, b) => a - b)[0];
    if (first !== undefined) {
      state.focus = first;
      await eng.store.saveState(dir, state);
    }
    return say(`No problem: we'll start from the beginning${first !== undefined ? ` with **${state.names[first]}**` : ""}. Nothing was marked, and your levels will come from how you do as we go. Press **Continue** to begin.`, null);
  }
  if (phase === "on" && /^skip (pretest|placement)[.!]?$/i.test(text)) {
    chat.fm.placement = "done";
    chat.fm.card = "";
    chat.fm.queue = [];
    chat.fm.pending_confidence = "";
    return say("Pretest stopped. Unanswered questions were not marked. Press Continue to learn; you can practise independently later.", null);
  }
  if (phase !== "on") {
    const fresh = !chat.messages.length && !text && Object.values(state.levels).every((l) => l === null);
    const queue = fresh ? placementQuestions(questions, state) : [];
    if (!queue.length) return null;
    chat.fm.placement = "on";
    chat.fm.placed = [];
    if (s.adaptivePlacement === true) {
      // Adaptive placement (placement-model.ts): an optional self-rating, then each question is chosen
      // where it is expected to tell most across the prerequisite map.
      chat.fm.placement_mode = "adaptive";
      chat.fm.placement_step = "rate";
      chat.fm.placement_obs = "[]";
      chat.fm.placement_asked = [];
      chat.fm.self_ratings = "{}";
      chat.fm.placement_estimate = "";
      chat.fm.queue = [];
      chat.fm.card = "";
      return say(selfRatingPrompt(state), null);
    }
    const asked = spreadPlacement(queue, PLACEMENT_MAX);
    chat.fm.queue = asked.map((q) => q.id);
    chat.fm.card = asked[0].id;
    const across = asked.length < queue.length ? `, spread across the ${queue.length} subskills` : ", one per subskill";
    return say(`**Placement** · ${asked.length} quick question${asked.length === 1 ? "" : "s"} to find your starting level${across}. They are marked by the plugin, so this uses no tokens. Say **skip** for anything you have not met, or **I'm new to this** to skip placement and start from the beginning.\n\n---\n\n${formatQuizQuestion(asked[0], state)}`, asked[0]);
  }

  const adaptive = fmStr(chat.fm, "placement_mode") === "adaptive";
  if (adaptive && fmStr(chat.fm, "placement_step") === "rate") {
    const answer = answerFrom(chat, text);
    if (!answer) return say(selfRatingPrompt(state), null);
    if (text) chat.messages.push({ role: "you", text });
    const ns = Object.keys(state.names).map(Number).sort((a, b) => a - b);
    const ratings = parseSelfRatings(answer, ns);
    if (!ratings) return say(`Reply with ${ns.length} number${ns.length === 1 ? "" : "s"} from 0 to 3, one per subskill in the order listed, for example **${ns.map((_, i) => [2, 1, 0, 3][i % 4]).join(" ")}**, or say **skip** to go straight to the questions.`, null);
    chat.fm.self_ratings = JSON.stringify(ratings);
    chat.fm.placement_step = "ask";
    const lead = Object.keys(ratings).length ? "Thanks, I'll use that as a rough starting guess." : "No self-rating, then.";
    const topic = await eng.store.loadTopic(dir);
    const choice = adaptiveChoice(questions, state, topic, chat);
    if (choice.next) {
      chat.fm.card = choice.next.id;
      await eng.store.saveState(dir, state);
      return say(`${lead} The plugin marks these questions itself, so they use no tokens. Say **skip** for anything you have not met.\n\n---\n\n${formatQuizQuestion(choice.next, state)}`, choice.next);
    }
    return finishAdaptive(eng, dir, chat, state, choice, lead, say, null);
  }
  const queue = fmList(chat.fm, "queue");
  const pending = questions.find((q) => q.id === fmStr(chat.fm, "card"));
  const answer = answerFrom(chat, text);
  if (!pending) {
    // The pending question is gone (the chat was used in another mode, or the bank was
    // recompiled). Give up on placement instead of asking for an answer to nothing.
    chat.fm.placement = "done";
    chat.fm.card = "";
    await eng.store.saveChat(chatPath, chat);
    return null;
  }
  if (!answer) return say(formatQuizQuestion(pending, state), pending);
  if (text) {
    hearAnswer(chat, text, opts, now);
    await eng.store.saveChat(chatPath, chat);
  }

  const mark = codeMark(pending, answer);
  if (mark === "letter") return say(`Start your answer with one letter, for example **B** or **B, because…**, or say **skip**.\n\n${formatQuizQuestion(pending, state)}`, pending);
  // Placement never calls a model. What code cannot decide is left unplaced: a check that
  // failed or could not tell is not a wrong answer.
  const sym = mark === "model" && pending.type === "short" ? await eng.checkEquivalent(pending.answer, answer) : null;
  if (sym?.tool) tools.push(sym.tool);
  const skipped = givesUp(answer);
  const result: Outcome = skipped ? "skipped" : mark === "good" || sym?.equal === true ? "correct" : mark === "model" && (!sym || sym.equal === null) ? "ungraded" : "incorrect";
  const level = result === "skipped" ? 0 : result === "correct" ? 2 : result === "incorrect" ? 1 : -1;
  const attemptId = `${chatPath}:${chat.messages.length}:${pending.id}`;
  const repeat = state.attempts.some((a) => a.id === attemptId);
  const attempt = eng.bankAttempt({ id: attemptId, chat, state, q: pending, answer, result, activity: "placement", mode, grading: sym?.equal !== null && sym ? sym.grading : "deterministic", assumptions: result === "ungraded" ? "could not be checked by code, so it was left ungraded" : sym && sym.equal !== null ? sym.assumptions : pending.type === "mcq" ? "the chosen letter was compared with the answer key" : result === "incorrect" ? "both answers are plain numbers, and they differ" : "matched the expected answer after ignoring case and spacing", note: result === "ungraded" ? "Could not be checked automatically during placement." : "", now });
  state.attempts = recordAttempt(state.attempts, attempt);
  const placed = [...fmList(chat.fm, "placed").filter((p) => !p.startsWith(`${pending.subskill}:`)), `${pending.subskill}:${level}`];
  chat.fm.placed = placed;
  if (!repeat && result !== "ungraded") {
    tallyBank(state, pending.subskill, result === "correct");
    if (tutorSchedules(s)) state.cards[pending.id] = schedule(state.cards[pending.id], result === "correct" ? "good" : "again", eng.today(), state.scheduler);
  }
  chat.fm.pending_confidence = "";
  const verdict = result === "correct" ? "**Correct.**" : result === "incorrect" ? "**Not quite.**" : result === "skipped" ? "**Skipped.**" : "**Could not be checked automatically**, so this subskill is left unplaced for now.";

  if (adaptive) {
    chat.fm.placement_asked = [...new Set([...fmList(chat.fm, "placement_asked"), pending.id])];
    if (result !== "ungraded") {
      const obs = readJson<PlacementObs[]>(chat.fm, "placement_obs", []);
      obs.push({ itemId: pending.id, skill: pending.subskill, outcome: result as PlacementOutcome, options: pending.type === "mcq" ? pending.options.length : 0, confidence: attempt.confidence });
      chat.fm.placement_obs = JSON.stringify(obs);
    }
    const topic = await eng.store.loadTopic(dir);
    const choice = adaptiveChoice(questions, state, topic, chat);
    if (choice.next) {
      chat.fm.card = choice.next.id;
      await eng.store.saveState(dir, state);
      const r = await say(`${verdict}\n\n---\n\n${formatQuizQuestion(choice.next, state)}`, choice.next);
      r.attempt = attempt;
      return r;
    }
    return finishAdaptive(eng, dir, chat, state, choice, verdict, say, attempt);
  }

  const next = questions.find((q) => q.id === queue[queue.indexOf(pending.id) + 1]);
  if (next) {
    chat.fm.card = next.id;
    await eng.store.saveState(dir, state);
    const r = await say(`${verdict}\n\n---\n\n${formatQuizQuestion(next, state)}`, next);
    r.attempt = attempt;
    return r;
  }

  // Finished: set a starting level wherever an answer could be marked, and choose where to begin.
  const got = new Map(placed.map((p) => p.split(":").map(Number) as [number, number]));
  const ns = Object.keys(state.names).map(Number).sort((a, b) => a - b);
  const changes: string[] = [];
  for (const n of ns) {
    const lvl = got.get(n);
    if (lvl === undefined || lvl < 0) continue;
    const line = setLevel(state, n, lvl, "placement", "starting level from one placement question", now);
    if (line) changes.push(line);
  }
  const focus = [...ns].sort((a, b) => (state.levels[a] ?? 0) - (state.levels[b] ?? 0) || a - b)[0];
  state.focus = focus;
  await eng.store.saveState(dir, state);
  chat.fm.placement = "done";
  chat.fm.card = "";
  chat.fm.await_continue = "yes";
  const rows = ns.map((n) => `| ${state.names[n].replace(/\|/g, "/")} | ${state.levels[n] ?? "not placed"} |`).join("\n");
  const res = await say(`${verdict}\n\n**Placement done.** No tokens were used.\n\n| Subskill | Starting level |\n| --- | --- |\n${rows}\n\nThese are rough starting points from one question each, and they move as you answer more. Press **Continue** to begin with **${state.names[focus]}**.`, null);
  res.changes = [`starting levels set for ${changes.length} subskill${changes.length === 1 ? "" : "s"}`, `focus → ${state.names[focus]}`];
  res.attempt = attempt;
  return res;
}

/** Fixed placement asks at most this many questions; adaptive placement keeps its own budget. */
export const PLACEMENT_MAX = 8;
/** "I'm new to this" and its usual wordings: end placement without marking anything. */
export const NEW_TO_THIS = /^\s*(?:i'?m |i am )?(?:(?:completely|totally|very|brand) )?(?:new to (?:this|it|the topic|this topic)|never (?:studied|seen|learned|learnt|done) (?:this|it|any of this)|start(?:ing)? from (?:scratch|the (?:beginning|start))|skip placement and start|a beginner|beginner)\s*[.!]?\s*$/i;

/**
 * At most `max` placement questions, in teaching order: the first subskill (prerequisites come
 * first), the last, and evenly between. Subskills not asked about stay unplaced.
 */
export function spreadPlacement<T>(queue: T[], max: number): T[] {
  if (queue.length <= max) return queue;
  const picks = new Set(Array.from({ length: max }, (_, i) => Math.round((i * (queue.length - 1)) / (max - 1))));
  return queue.filter((_, i) => picks.has(i));
}

// ---------- adaptive placement ----------

const RATING_WORDS = "**0** never met it, **1** heard of it, **2** can use it with help, **3** confident";

/** The optional self-rating that opens adaptive placement. */
function selfRatingPrompt(state: LearnerState): string {
  const ns = Object.keys(state.names).map(Number).sort((a, b) => a - b);
  const list = ns.map((n, i) => `${i + 1}. ${state.names[n]}`).join("\n");
  return `**Placement** · a few quick questions to find your starting level, chosen where they tell most and stopped once the answers are clear enough.\n\nFirst, optionally, rate each subskill: ${RATING_WORDS}.\n\n${list}\n\nReply with one number per subskill in this order, for example **${ns.map((_, i) => [2, 1, 0, 3][i % 4]).join(" ")}**, or say **skip** to go straight to the questions. Say **skip pretest** at any point to stop, or **I'm new to this** to skip placement and start from the beginning.`;
}

/** Self-ratings by subskill from a reply such as "2 1 0" or "210"; {} for a skip; null when the reply cannot be read. */
export function parseSelfRatings(reply: string, ns: number[]): Record<number, SelfRating> | null {
  const t = reply.trim();
  if (givesUp(t) || /^(no|none|skip( (it|this|rating|ratings|the rating))?|go|start)[.!]?$/i.test(t)) return {};
  const parts = /^[0-3]+$/.test(t) && t.length === ns.length ? t.split("") : t.split(/[\s,;/|]+/).filter(Boolean);
  if (parts.length !== ns.length || !parts.every((x) => /^[0-3]$/.test(x))) return null;
  const out: Record<number, SelfRating> = {};
  ns.forEach((n, i) => (out[n] = Number(parts[i]) as SelfRating));
  return out;
}

function readJson<T>(fm: Chat["fm"], key: string, fallback: T): T {
  const raw = fmStr(fm, key);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/**
 * Bank questions placement may ask, by subskill: multiple choice or short answers marked by code, no
 * part of a task, and the families kept for assessment left unseen where the subskill has another.
 */
function placementItems(questions: Question[], state: LearnerState): Question[] {
  const kept = reservedQuestions(questions);
  const out: Question[] = [];
  for (const n of Object.keys(state.names).map(Number)) {
    const mine = questions.filter((q) => q.subskill === n && !q.part && (q.type === "mcq" || q.type === "short") && !q.code);
    const open = mine.filter((q) => !kept.has(q.id));
    out.push(...(open.length ? open : mine));
  }
  return out;
}

type AdaptiveChoice = PlacementChoice & { next: Question | null; skills: PlacementSkill[] };

/** The next adaptive question for this chat, or none with the reason placement stops. */
function adaptiveChoice(questions: Question[], state: LearnerState, topic: Parameters<typeof prereqMap>[0], chat: Chat): AdaptiveChoice {
  const pre = prereqMap(topic);
  const skills: PlacementSkill[] = Object.keys(state.names).map(Number).sort((a, b) => a - b).map((n) => ({ n, prereqs: (pre[n] ?? []).filter((p) => p in state.names) }));
  const asked = new Set(fmList(chat.fm, "placement_asked"));
  const pool = placementItems(questions, state).filter((q) => !asked.has(q.id));
  const items: PlacementItem[] = pool.map((q) => ({ id: q.id, skill: q.subskill, options: q.type === "mcq" ? q.options.length : 0, family: q.family || undefined }));
  const obs = readJson<PlacementObs[]>(chat.fm, "placement_obs", []);
  const selfRatings = readJson<Record<number, SelfRating>>(chat.fm, "self_ratings", {});
  // An ungraded answer is asked but not evidence, so it still counts towards the per-subskill limit and budget.
  const ungraded = [...asked].filter((id) => !obs.some((o) => o.itemId === id)).length;
  const choice = nextPlacementItem(skills, items, obs, { selfRatings, params: { budget: Math.max(1, 20 - ungraded) } });
  const next = choice.item ? pool.find((q) => q.id === choice.item!.id) ?? null : null;
  return { ...choice, next, skills };
}

/**
 * Ends adaptive placement. Levels stay rough and conservative (at most 2, as with one question per
 * subskill): probably known → 2; answered but unclear, or answered wrong → 1; probably not known and
 * never answered right or wrong (skipped, or below a prerequisite that is missing) → 0. A subskill the
 * answers say little about, and that was never asked, is left unplaced.
 */
async function finishAdaptive(eng: Engine, dir: string, chat: Chat, state: LearnerState, choice: AdaptiveChoice, lead: string, say: (reply: string, open: Question | null) => Promise<TurnResult>, attempt: Attempt | null): Promise<TurnResult> {
  const now = new Date().toISOString();
  const m = choice.posterior.marginals;
  const obs = readJson<PlacementObs[]>(chat.fm, "placement_obs", []);
  const answered = new Set(obs.filter((o) => o.outcome !== "skipped").map((o) => o.skill));
  const touched = new Set(obs.map((o) => o.skill));
  const ns = choice.skills.map((k) => k.n);
  const changes: string[] = [];
  // With no marked answer at all (every one skipped by code or left ungraded), nothing is placed.
  for (const n of obs.length ? ns : []) {
    const q = m[n];
    if (q === undefined) continue;
    const lvl = q >= 0.7 ? 2 : q <= 0.3 ? (answered.has(n) ? 1 : 0) : touched.has(n) ? 1 : null;
    if (lvl === null) continue;
    const how = touched.has(n) ? "answers on it and on related subskills" : "answers on related subskills, through the prerequisite map";
    const line = setLevel(state, n, lvl, "placement", `starting estimate from adaptive placement: P(known) ${q.toFixed(2)}, from ${how}`, now);
    if (line) changes.push(line);
  }
  const lowest = [...ns].sort((a, b) => (state.levels[a] ?? 0) - (state.levels[b] ?? 0) || a - b)[0];
  const focus = placementStart(choice.skills, m) ?? lowest;
  state.focus = focus;
  await eng.store.saveState(dir, state);
  chat.fm.placement_estimate = JSON.stringify(Object.fromEntries(ns.map((n) => [n, Math.round((m[n] ?? 0) * 1000) / 1000])));
  chat.fm.placement_step = "done";
  chat.fm.placement = "done";
  chat.fm.card = "";
  chat.fm.await_continue = "yes";
  const asked = fmList(chat.fm, "placement_asked").length;
  const rows = ns.map((n) => `| ${state.names[n].replace(/\|/g, "/")} | ${Math.round((m[n] ?? 0) * 100)}% | ${state.levels[n] ?? "not placed"} |`).join("\n");
  const res = await say(`${lead}\n\n**Placement done** after ${asked} question${asked === 1 ? "" : "s"}: ${choice.reason}. No tokens were used.\n\n| Subskill | Chance you know it | Starting level |\n| --- | --- | --- |\n${rows}\n\nThese are rough starting points, partly inferred from how the subskills build on each other, and they move as you answer more. Press **Continue** to begin with **${state.names[focus]}**.`, null);
  res.changes = [`starting levels set for ${changes.length} subskill${changes.length === 1 ? "" : "s"}`, `focus → ${state.names[focus]}`];
  if (attempt) res.attempt = attempt;
  return res;
}

/** The evidence record for a bank question marked by code or by the grading call. */
export function bankAttempt(eng: Engine, p: { id: string; chat: Chat; state: LearnerState; q: Question; answer: string; result: Outcome; activity: string; mode: Mode; grading: Grading; assumptions: string; note: string; now: string; errorType?: string; help?: string }): Attempt {
  const conf = p.chat.fm.pending_confidence;
  const asked = fmStr(p.chat.fm, "asked_at");
  const seconds = asked ? Math.round((Date.parse(p.now) - Date.parse(asked)) / 1000) : NaN;
  const assistance = [...(fmStr(p.chat.fm, "card_help") === "yes" ? ["the learner asked the tutor about this question before answering"] : []), ...(p.help ? [p.help] : [])];
  const helped = assistance.length > 0;
  return {
    id: p.id,
    v: 2,
    skill: p.q.subskill in p.state.names ? p.q.subskill : 0,
    concept: p.state.concepts[p.q.subskill] ?? "",
    questionId: p.q.id,
    question: p.q.question,
    answer: p.answer,
    activity: p.activity,
    mode: p.mode,
    difficulty: null,
    result: p.result,
    errorType: p.result === "skipped" ? "skipped" : p.errorType ?? "",
    note: p.note,
    confidence: typeof conf === "number" && conf >= 0 && conf <= 1 ? conf : null,
    assisted: helped,
    assistance,
    answerExposed: false,
    transfer: false,
    seconds: Number.isFinite(seconds) && seconds >= 0 && seconds <= MAX_ANSWER_SECONDS ? seconds : null,
    timestamp: p.now,
    grading: p.grading,
    verification: p.result === "ungraded" || p.grading === "model" ? "unverified" : "verified",
    assumptions: p.assumptions,
    taskType: (TASK_TYPES.includes(p.q.task as TaskType) ? p.q.task : p.activity === "retrieval" ? "recall" : "application") as TaskType,
    family: p.q.family ?? "",
    ...objectiveStamp(p.state, p.q.subskill),
  };
}

/** Keeps the session record in step on the paths that never call the model, so resuming works the same everywhere. */
export function bankSession(eng: Engine, chat: Chat, state: LearnerState, mode: Mode, open: Question | null, why: { action: string; reason: string }, now: string): void {
  const record = sessionFor(chat, state, mode);
  const skill = open && open.subskill in state.names ? open.subskill : state.focus;
  const changed = (open?.id ?? "") !== record.questionId;
  record.mode = mode;
  record.action = why.action;
  record.reason = why.reason;
  record.skill = skill;
  record.concept = skill !== null ? state.concepts[skill] ?? "" : "";
  record.conceptName = skill !== null ? state.names[skill] ?? "" : "";
  record.pendingQuestion = open ? formatQuizQuestion(open, state) : "";
  record.questionId = open?.id ?? "";
  if (changed) {
    record.askedAt = open ? now : "";
    record.attempt = "";
    record.helpGiven = [];
    record.answerExposed = false;
    chat.fm.asked_at = open ? now : "";
    chat.fm.card_help = "";
  }
  record.completedStep = !open;
  record.nextAction = open ? "Answer the open question." : "Continue to the next step.";
  record.unresolvedMisconceptions = [...state.misconceptions];
  record.exactExcerpts = chat.messages.slice(-2).map((m) => `${m.role}: ${m.text}`);
  chat.fm.session = JSON.stringify(record);
}

/**
 * Runs a code answer with the engine's runner. No runner, or a runner that throws despite its
 * contract, gives an "unavailable" report: no execution evidence, so the caller asks the grader.
 * Stopping the turn aborts the run.
 */
async function runCode(eng: Engine, task: CodeTask, source: string, opts: TurnOpts): Promise<CodeRunReport> {
  const runner = eng.codeRunner;
  if (!runner) return notRun(task.language, "no code runner is set up here");
  const ctl = new AbortController();
  opts.onSpawn?.(() => ctl.abort());
  try {
    return await runner.run(task, source, ctl.signal);
  } catch (e) {
    return notRun(task.language, `the code runner failed: ${String((e as Error)?.message ?? e).slice(0, 200)}`);
  }
}

/** What a final expression that SymPy confirmed establishes, recorded and shown with it. */
export const SYMPY_ESTABLISHES = "SymPy verified the final expression only: not the derivation, or what it means physically.";

/** What marking a bank answer gave: a re-prompt when the reply cannot be marked, or the mark with what produced it. */
type BankMark =
  | { kind: "reply"; reply: string }
  | { kind: "marked"; skipped: boolean; grade: Grade; note: string; grading: Grading; assumptions: string; reasoning: ReasoningAssessment | null; rubric: string | undefined; codeRun: CodeRunRecord | null; mistake: string; usage: Usage; tools: ToolResult[] };

/**
 * Marks one answer to a question by the bank's own route: a letter by code, code run against its tests,
 * new numbers by the task's own answer, a plain match, SymPy, and only then one grading call. Shared by
 * the quiz and by sealed probes, so both are marked by the same code. Changes nothing but what it returns.
 */
export async function markBankAnswer(eng: Engine, pending: Question, task: BankTask | null, answer: string, opts: TurnOpts): Promise<BankMark> {
  const tools: ToolResult[] = [];
  let usage = zeroUsage();
  let grade: Grade;
  let note = "";
  let grading: Grading = "deterministic";
  let assumptions = "";
  let reasoning: ReasoningAssessment | null = null;
  let mistake = "";
  let rubric = pending.rubric;
  let codeRun: CodeRunRecord | null = null;
  const skipped = givesUp(answer);
  if (skipped) [grade, assumptions] = ["again", "the learner skipped the question"];
  else if (pending.type === "mcq") {
    const letter = parseMcqReply(answer, pending.options.length);
    if (!letter) {
      const reply = "Reply with one letter, for example **B**.";
      return { kind: "reply", reply };
    }
    grade = letter === mcqLetter(pending.answer) ? "good" : "again";
    assumptions = "the chosen letter was compared with the answer key";
  } else if (pending.code) {
    if (!looksLikeCode(answer)) {
      const reply = "Reply with your code, in a fenced code block or as plain text, or say **skip**.";
      return { kind: "reply", reply };
    }
    // A code question: the learner's source is run against the task's tests (codequestions.ts).
    // The run decides the result and nothing else. When nothing could run it, one grading call
    // judges the code instead, and the attempt says it was not run.
    const report = await runCode(eng, pending.code, codeSource(answer), opts);
    const run = markCodeRun(pending.code, report, pending.rubric);
    codeRun = run ? run.record : codeRunRecord(pending.code, report);
    if (run) {
      grade = run.proposed === "correct" ? "good" : run.proposed === "partial" ? "hard" : "again";
      note = run.feedback;
      grading = "executed";
      assumptions = run.assumptions;
      reasoning = run.reasoning;
      rubric = run.rubric;
      mistake = run.errorType;
    } else {
      const why = codeRun.message.replace(/\s+/g, " ").replace(/[.\s]+$/, "") || "no runner for this language here";
      const g = await eng.grade(codeGradingQuestion(pending), answer);
      grade = g.grade;
      note = [`Not run (${why}), so the model judged your code without running it.`, g.feedback].filter(Boolean).join(" ");
      usage = g.usage;
      grading = "model";
      assumptions = `the code was not run (${why}); one model judgement of it against the tests and the reference solution, not independently checked`;
      reasoning = g.reasoning;
    }
  } else if (task?.inst) {
    // New numbers or a repair task: code computed the answer, so code marks it.
    const m = markTask(task, answer);
    if (!m) {
      const reply = task.kind !== "fix" ? "Reply with your answer as a number, for example **12.5**." : 'Reply as "step N, answer X", for example **step 2, answer 12.5**.';
      return { kind: "reply", reply };
    }
    [grade, note, assumptions, mistake] = [m.grade, m.note, m.assumptions, m.mistake];
  } else if (pending.type === "short" && pending.part && pending.task === "prediction") {
    // A traced order in a task of several parts is marked by code, step by step.
    grade = sameSequence(answer, pending.answer) ? "good" : "again";
    assumptions = "the traced order was compared step by step with the expected one; separators, case and spacing were ignored";
  } else if (pending.type === "short" && sameShortAnswer(answer, pending.answer)) [grade, assumptions] = ["good", "matched the expected answer after ignoring case and spacing"];
  else if (pending.type === "short" && differentNumbers(answer, pending.answer)) [grade, assumptions] = ["again", "both answers are plain numbers, and they differ"];
  else {
    // An answer in another form (1/2 for 0.5, or an unsimplified expression): SymPy can say
    // whether it equals the expected one, with no model call. If SymPy fails or cannot
    // tell, that decides nothing and the answer goes to the grading call.
    const sym = pending.type === "short" ? await eng.checkEquivalent(pending.answer, answer) : null;
    if (sym?.tool) tools.push(sym.tool);
    if (sym && sym.equal !== null) {
      grade = sym.equal ? "good" : "again";
      note = sym.equal ? "SymPy confirms your answer equals the expected one." : "SymPy finds your answer is not equal to the expected one.";
      grading = sym.grading;
      assumptions = sym.assumptions;
    } else {
      // Not something code can mark: one small grading call. If it fails, the error is
      // shown with a retry and nothing is recorded: the answer stays ungraded. An explanation that
      // is a part of a task goes to the assessor (the compile model, at the hard effort), which sees
      // the question, the model answer and the rubric only: never the other parts or a test run.
      const assessed = !!pending.part && pending.type === "open";
      const g = await eng.grade(pending, answer, assessed, assessed);
      grade = g.grade;
      note = g.feedback;
      usage = g.usage;
      grading = "model";
      assumptions = assessed ? "one assessor judgement against the rubric, apart from the other parts and any test run, not independently checked" : "one model judgement against the model answer, not independently checked";
      reasoning = g.reasoning;
      // Where both answers end in an expression, SymPy compares the final results. That settles
      // the result and nothing else: the method and the assumptions stay the grader's judgement.
      if (reasoning && pending.type === "open") {
        const given = finalExpression(answer);
        const expected = finalExpression(pending.answer);
        const sym = given && expected ? await eng.checkEquivalent(expected, given) : null;
        if (sym?.tool) tools.push(sym.tool);
        if (sym && sym.equal !== null) {
          reasoning = withCheck(reasoning, { evaluated: `the final result ${given} against the expected ${expected}`, kind: sym.grading === "numeric" ? "numeric" : "symbolic", outcome: sym.equal, assumptions: sym.assumptions || "compared as expressions" });
          assumptions += "; SymPy checked the final result only, not the method";
          // A verified expression is not a sound derivation: the learner is told which was checked.
          if (sym.equal) {
            assumptions += `; ${SYMPY_ESTABLISHES.toLowerCase().replace(/\.$/, "")}`;
            note = [note, SYMPY_ESTABLISHES].filter(Boolean).join(" ");
          }
        }
      }
    }
  }
  return { kind: "marked", skipped, grade, note, grading, assumptions, reasoning, rubric, codeRun, mistake, usage, tools };
}

/**
 * The verdict a marked answer is shown with: its head, the note, a run's tests, then the answer and
 * explanation unless the answer was right. `result` and `note` are the held mark's (grading.ts), and
 * `score` is an optional closing line.
 */
export function verdictText(m: Extract<BankMark, { kind: "marked" }>, q: Question, result: Outcome, note: string, score = ""): string {
  const head = m.skipped ? "**Skipped.**" : result === "ungraded" ? "**Left ungraded.**" : result === "incorrect" ? "**Incorrect.**" : result === "partial" ? "**Partly right.**" : "**Correct.**";
  const parts = [note ? `${head} ${note}` : head];
  // Each test's result, hidden ones included now that the answer is marked.
  if (m.codeRun && m.grading === "executed") parts.push(codeRunMarkdown(m.codeRun));
  // The solution is shown only now, after an attempt or an explicit skip.
  if (result !== "correct") parts.push(`${q.code ? solutionMarkdown(q) : `Answer: ${answerText(q)}`}${q.explanation ? `\n\n${q.explanation}` : ""}`);
  if (score) parts.push(score);
  return parts.join("\n\n");
}

/**
 * A turn that uses plain code wherever it can. Questions come from the question bank;
 * multiple-choice and exact short answers are marked without a model, and other forms of a
 * typed expression by SymPy. The model is called only when an answer needs judgement (a
 * cheap grading call), when the learner asks something, or when the bank has run out.
 *
 * In Quiz mode this runs question after question. In Adaptive mode (`adaptive`) it asks the
 * questions the policy calls for and hands back to the guide when the policy wants something
 * the bank cannot do.
 */
export async function quizTurn(eng: Engine, dir: string, chatPath: string, message: string, opts: TurnOpts & { adaptive?: boolean; decision?: Decision } = {}): Promise<TurnResult> {
  const s = eng.settings();
  const now = new Date().toISOString();
  const chat = await eng.store.loadChat(chatPath);
  const mode = (fmStr(chat.fm, "mode", "quiz") as Mode) || "quiz";
  const questions = await eng.store.loadQuestions(dir);
  const task = taskOf(questions, fmStr(chat.fm, "card"));
  const pending = task?.question;
  const text = message.trim();
  const last = chat.messages[chat.messages.length - 1];
  // A question, or a request for a diagram or simulation, goes to the tutor as help with the open
  // question. A block of code sent for a code question is an answer, whatever its last line says.
  // An explanation that is a part of a task may well start "When…" or "Why…": only a short message
  // ending in a question mark is taken as a question there.
  const asks = (t: string) => (pending?.part && pending.type === "open" ? /\?\s*$/.test(t) && t.length <= 200 : looksLikeQuestion(t));
  const asksTutor = (t: string) => (asks(t) || !!readPresentationRequest(t)) && !givesUp(t) && !(pending?.code && sentAsCode(t));
  const tools: ToolResult[] = [];
  // A bank quiz may need SymPy for the next typed answer; load it while the learner reads.
  if (questions.some((q) => q.type === "short")) eng.warmMaths();

  const toTutor = async () => {
    if (pending) {
      // Help asked for while a bank question is open is help with that question.
      chat.fm.card_help = "yes";
      await eng.store.saveChat(chatPath, chat);
    }
    return eng.turn(dir, chatPath, message, opts);
  };
  if (!pending && (text || last?.role === "you")) return eng.turn(dir, chatPath, message, opts);
  if (pending && text && asksTutor(text)) return toTutor();

  const state = await eng.store.loadState(dir, s.targetLevel);
  const today = eng.today();
  // Mixed practice asks which method applies before the problem is solved. The choice is marked
  // here by code; the answer that follows is marked as usual, as helped work if the choice was wrong.
  const mixed = mixedPair(chat, state);
  if (pending && mixed && fmStr(chat.fm, "mixed_step") === "choose" && (text || last?.role === "you")) {
    const said = text || last!.text;
    if (text) chat.messages.push({ role: "you", text });
    const letter = parseMcqReply(said, 2);
    const options = mixedOptions(mixed, state);
    const gaveUp = !letter && givesUp(said);
    let reply: string;
    if (!letter && !gaveUp) reply = `Reply with **A** or **B** first (you can add why after the letter), then you solve it.`;
    else {
      const right = !!letter && options[letter.charCodeAt(0) - 65] === mixed[0];
      chat.fm.mixed_step = "answer";
      chat.fm.mixed_right = right ? "yes" : "no";
      reply = right
        ? `**Right method:** this needs ${state.names[mixed[0]]}. Now solve it.\n\n${pending.question}`
        : `**Not that one.** This needs ${state.names[mixed[0]]}, not ${state.names[mixed[1]]}. Look for what in the problem points to it, then solve it with that method. Since the method has now been named, this answer counts as helped.\n\n${pending.question}`;
    }
    chat.messages.push({ role: "tutor", text: reply });
    await eng.store.saveChat(chatPath, chat);
    return { reply, changes: [], state, usage: zeroUsage(), local: true, tools: [] };
  }
  let usage = zeroUsage();
  let verdict = "";
  let attempt: Attempt | null = null;
  const changes: string[] = [];

  if (pending) {
    let answer = "";
    if (text) {
      hearAnswer(chat, text, opts, now);
      chat.fm.await_continue = "";
      await eng.store.saveChat(chatPath, chat);
      answer = text;
    } else if (last?.role === "you") {
      if (asksTutor(last.text)) return toTutor();
      answer = last.text;
    }
    if (answer) {
      const m = await markBankAnswer(eng, pending, task ?? null, answer, opts);
      if (m.kind === "reply") {
        chat.messages.push({ role: "tutor", text: m.reply });
        await eng.store.saveChat(chatPath, chat);
        return { reply: m.reply, changes: [], state, usage, local: true };
      }
      usage = m.usage;
      tools.push(...m.tools);
      const { skipped, grade, grading, assumptions, reasoning, rubric, codeRun, mistake } = m;
      let note = m.note;
      // The proposed mark is held to its breakdown (grading.ts). An uncheckable answer, SymPy
      // disagreeing with the grader, or a mark its own breakdown contradicts is left ungraded,
      // never guessed; a right result whose required method could not be judged is partly right
      // and counts neither way.
      const mark = normaliseMark({ proposed: skipped ? "skipped" : outcomeOfGrade(grade), reasoning, rubric });
      const result: Outcome = mark.result;
      note = withNote(note, mark);
      const scheduled = gradeOfOutcome(result, grade);
      const id = `${chatPath}:${chat.messages.length}:${pending.id}`;
      // If the state was saved and the chat was not (an interrupted turn), this is the same
      // attempt arriving again: the record is replaced, and the counters are left alone.
      const repeat = state.attempts.some((a) => a.id === id);
      // Once a part's solution has been shown (a wrong or skipped answer), the later parts of the task
      // are answered with it in view, so they count as helped.
      const shownBefore = !!pending.part && pending.part.n > 1 && fmStr(chat.fm, "part_shown") === pending.part.task;
      const help = taskHelp(task) || (shownBefore ? "the solution to an earlier part of this task was shown before this part was answered" : undefined) || (mixed && fmStr(chat.fm, "mixed_right") === "no" ? "mixed practice: the method was named after a wrong choice" : undefined);
      const mixedNote = mixed ? `Mixed with ${state.names[mixed[1]] ?? "a related subskill"}: the method was chosen ${fmStr(chat.fm, "mixed_right") === "yes" ? "rightly" : "wrongly"}.` : "";
      attempt = eng.bankAttempt({ id, chat, state, q: pending, answer, result, activity: opts.adaptive ? (mixed ? "interleaved" : help && task && (task.kind === "fade" || task.kind === "pair") ? "guided-practice" : sessionFor(chat, state, mode).action === "retrieval" ? "retrieval" : "independent-practice") : "quiz", mode, grading, assumptions, note: [mixedNote, result === "correct" ? "" : note].filter(Boolean).join(" "), now, errorType: result === "correct" ? "" : mistake, help });
      chat.fm.mixed = "";
      chat.fm.mixed_step = "";
      chat.fm.mixed_right = "";
      if (pending.part) chat.fm.part_shown = shownBefore || result !== "correct" ? pending.part.task : "";
      if (reasoning) {
        // A run's breakdown is its result alone, and reasoning.ts has no way to say a run decided
        // it, so it is not kept as a grader's judgement: the run record says what ran instead.
        if (grading !== "executed") attempt.reasoning = reasoning;
        attempt.mark = mark.basis;
      }
      if (codeRun) attempt.code = codeRun;
      state.attempts = recordAttempt(state.attempts, attempt);
      // A part of a task has no card of its own: it is never asked as a flashcard.
      if (!repeat && scheduled && pending.part) {
        tallyBank(state, pending.subskill, result === "correct");
        for (const line of applyAttempt(state, attempt)) changes.push(line);
      } else if (!repeat && scheduled) {
        // New numbers for a question are the same card: its schedule is the question's. Helped work
        // (a repair, a faded example, a pair) does not move it: the solution was in view, so only an
        // unaided answer on new numbers can push the card out. Known mistakes have cards of their own.
        const card = baseQuestionId(pending.id);
        if (tutorSchedules(s)) {
          if (!taskHelp(task)) state.cards[card] = schedule(state.cards[card], scheduled, today, state.scheduler);
          for (const u of mistakeUpdates(task, attempt, state)) state.cards[u.id] = schedule(state.cards[u.id], u.grade, today, state.scheduler);
        }
        tallyBank(state, pending.subskill, result === "correct");
        for (const line of applyAttempt(state, attempt)) changes.push(line);
      }
      // The chat's own score is saved with the verdict message, so it moves with that write.
      if (result !== "ungraded") {
        chat.fm.right = fmNum(chat.fm, "right", 0) + (result === "correct" ? 1 : 0);
        chat.fm.total = fmNum(chat.fm, "total", 0) + 1;
      }
      await eng.store.saveState(dir, state);
      chat.fm.card = "";
      chat.fm.pending_confidence = "";
      verdict = verdictText(m, pending, result, note, !opts.adaptive && fmNum(chat.fm, "total", 0) % 5 === 0 ? `*Score so far: ${fmNum(chat.fm, "right", 0)}/${fmNum(chat.fm, "total", 0)}.*` : "");
    }
  }

  // What to ask next. In Adaptive mode the policy decides whether the bank still has the right question.
  const asked = fmList(chat.fm, "asked");
  let decision = opts.decision;
  let next: Question | null = null;
  // After a known mistake comes a repair task, and after a repair a fresh check (bankvariants.ts).
  // A mistake whose check is due comes next when there is no repair to set (bankvariants.ts).
  // A task in several parts goes on to its next part, whatever the mark: each part is its own evidence.
  const part = verdict && pending ? nextPart(questions, pending) : null;
  const follow = part ? null : (task && attempt && verdict ? followUp(task, attempt, state, asked) : null) ?? (tutorSchedules(s) ? dueMistake(questions, state, today, asked) : null);
  // Which idea of the subskill the last answer was on, and whether the next question builds on it
  // (the same idea from another angle) or moves to an idea not yet asked (coverage.ts).
  const topic = await eng.store.loadTopic(dir);
  const cover = new Map<number, IdeaStatus[]>();
  const coverage = (n: number): IdeaStatus[] => cover.get(n) ?? cover.set(n, coverageOf(topic, questions, state, n)).get(n)!;
  const ideaOfBank = (q: Question | undefined): IdeaStatus | null => (q ? coverage(q.subskill).find((i) => i.id === ideaOfQuestion(coverage(q.subskill), q)) ?? null : null);
  const lastIdea = !follow && !part && task && attempt && verdict ? ideaOfBank(task.base) : null;
  // Probe timings are a ruler, not a lever: they never set what counts as a slow answer.
  const typical = secondsPerItem(state.attempts.filter((a) => !a.probe));
  const [builtIdea, builtCount] = fmStr(chat.fm, "built").split(":");
  const builds = lastIdea && builtIdea === lastIdea.id ? Number(builtCount) || 0 : 0;
  const move = lastIdea && attempt ? nextMove({ attempt, idea: lastIdea, typicalSeconds: typical.fallback ? null : typical.seconds, buildsInARow: builds }) : null;
  const rank = (q: Question): number => {
    const i = ideaOfBank(q);
    return !i ? 1 : i.asked === 0 ? 0 : i.secured ? 2 : 1;
  };
  const pick = (purpose: BankPurpose | undefined, only?: (q: Question) => boolean): Question | null => {
    if (move?.kind === "build-on" && lastIdea && attempt) {
      const same = pickQuizQuestion(questions, state, asked, today, { purpose, only: (q) => q.subskill === attempt.skill && ideaOfBank(q)?.id === lastIdea.id && (!only || only(q)), rank });
      if (same) return same;
    }
    return pickQuizQuestion(questions, state, asked, today, { purpose, only, rank });
  };
  if (part) next = part;
  else if (follow) next = follow.question;
  else if (opts.adaptive) {
    if (!decision || verdict) decision = await eng.planFrom(dir, chat, state, mode, attempt && attempt.result === "correct" && attempt.skill ? attempt.skill : null);
    // Families kept for assessment stay fresh: practice does not use them up.
    const purpose = decision.action === "transfer" || decision.action === "retrieval" ? decision.action : "practice";
    const focus = decision.focus;
    // Supported practice from the bank is a faded worked example on new numbers.
    if (decision.local === "bank" && focus !== null && (decision.action === "worked-example" || decision.action === "guided-practice")) {
      // Faded examples first; once they run out, a contrasting pair; then plain practice.
      for (const make of [fadedFor, pairedFor]) {
        for (const q of questions.filter((x) => x.subskill === focus)) {
          next = make(q, state, asked);
          if (next) break;
        }
        if (next) break;
      }
    } else if (decision.action === "interleave" && decision.pair && focus !== null) {
      // Mixed practice: a typed-answer question on the focus, asked with a choice between the two methods first.
      next = pick("practice", (q) => q.subskill === focus && q.type === "short" && !q.part && !q.code);
      if (next) {
        chat.fm.mixed = decision.pair.join(",");
        chat.fm.mixed_step = "choose";
      }
    } else if (decision.local === "bank" && focus !== null) next = pick(purpose, (q) => q.subskill === focus && q.type !== "open");
  } else next = pick(undefined);
  // A question met before comes back with new numbers when code can make them.
  if (next && !follow && !part && next.generator && metBefore(next, state, asked)) next = freshVariant(next, state, asked) ?? (asked.includes(next.id) ? null : next);
  if (!next && !verdict) return eng.turn(dir, chatPath, message, opts);

  // One line in the learner's view saying how this question follows the last: code-written, no model call.
  let bridge = "";
  chat.fm.built = "";
  if (next && move && lastIdea && !follow) {
    const nextIdea = ideaOfBank(questions.find((q) => q.id === baseQuestionId(next!.id)));
    if (move.kind === "build-on" && nextIdea?.id === lastIdea.id) {
      bridge = `*Builds on the last question (${ideaLabel(lastIdea)}). ${move.reason}*`;
      chat.fm.built = `${lastIdea.id}:${builds + 1}`;
    } else if (move.kind === "build-on") bridge = nextIdea ? "*No other question on that idea is left, so on to a new one.*" : "";
    else if (nextIdea && nextIdea.id !== lastIdea.id && nextIdea.asked === 0) bridge = `*A new idea: ${ideaLabel(nextIdea)}.*${move.reason ? ` ${move.reason}` : ""}`;
    else if (move.reason) bridge = `*${move.reason}*`;
  }
  let reply: string;
  const nowMixed = next ? mixedPair(chat, state) : null;
  const shown = (q: Question) => (nowMixed && fmStr(chat.fm, "mixed_step") === "choose" ? formatMixedQuestion(q, nowMixed, state) : formatQuizQuestion(q, state));
  if (next) reply = [verdict, bridge ? `${bridge}\n\n${shown(next)}` : shown(next)].filter(Boolean).join("\n\n---\n\n");
  else if (opts.adaptive) reply = `${verdict}\n\n---\n\n*Next: ${decision ? decision.reason : "the guide chooses the next step."}* Press **Continue** when you are ready.`;
  else reply = `${verdict}\n\n---\n\nThat was the last question in the bank (${fmNum(chat.fm, "right", 0)}/${fmNum(chat.fm, "total", 0)}). Send any message and the quizzer will write fresh questions with the model.`;
  if (next) {
    chat.fm.card = next.id;
    chat.fm.asked = [...asked, next.id];
    if (opts.adaptive && next.subskill in state.names && state.focus !== next.subskill) {
      state.focus = next.subskill;
      await eng.store.saveState(dir, state);
    }
  }
  chat.fm.await_continue = !next && opts.adaptive ? "yes" : "";
  // A part that names an activity opens it, as saved and with no model call; a typed answer still counts.
  const presentation = next?.part && next.activity ? await partActivity(eng, dir, topic, state, next) : null;
  if (presentation) reply += `\n\n*The ${presentation.decision.kind} opens for this part. Answer in it, where its own code marks the answer, or type your answer here. Either way it counts as helped, since the ${presentation.decision.kind} responds as you work.*`;
  chat.messages.push({ role: "tutor", text: reply });
  // A later part keeps the action the task was started under, so its record and activity stay the same.
  const why = part && next
    ? { action: sessionFor(chat, state, mode).action || "quiz", reason: `Part ${next.part!.n} of ${next.part!.of} of the task in progress: each part is marked on its own.` }
    : follow
    ? { action: follow.action, reason: follow.reason }
    : opts.adaptive && decision
      ? { action: decision.action, reason: decision.reason }
      : { action: "quiz", reason: "Practise mode: questions from the bank, marked by the plugin where it can." };
  eng.bankSession(chat, state, mode, next, why, now);
  if (presentation) chat.fm.card_help = "yes";
  await eng.store.saveChat(chatPath, chat);

  const out: TurnResult = { reply, changes, state, usage, local: usage.calls === 0, tools };
  if (presentation) out.presentation = presentation;
  if (attempt) out.attempt = attempt;
  if (decision) out.decision = decision;
  if (!opts.adaptive && chatWords(chat) > s.maxChatWords && chat.messages.length > 4) {
    // The quiz score is the whole story so far, so the handover needs no model. The open
    // question travels with the new part.
    const summary = [chat.summary, `Question-bank quiz: ${fmNum(chat.fm, "total", 0)} asked, ${fmNum(chat.fm, "right", 0)} right so far.`].filter(Boolean).join(" ");
    out.rotatedTo = await eng.store.rotateChat(chatPath, chat, summary);
  }
  return out;
}

// ---------- mixed practice ----------

/** The open mixed question's subskills, the one it is on first, or null when none is open. */
function mixedPair(chat: Chat, state: LearnerState): [number, number] | null {
  const [a, b] = fmStr(chat.fm, "mixed").split(",").map(Number);
  return Number.isInteger(a) && Number.isInteger(b) && a in state.names && b in state.names ? [a, b] : null;
}

/** The two methods as options, in a fixed order by name, so the position never gives the answer away. */
function mixedOptions(pair: [number, number], state: LearnerState): number[] {
  return [...pair].sort((x, y) => state.names[x].localeCompare(state.names[y]) || x - y);
}

/** A mixed question: the problem without its subskill's name, and a choice of method to make first. */
export function formatMixedQuestion(q: Question, pair: [number, number], state: LearnerState): string {
  const [a, b] = mixedOptions(pair, state);
  return `**Mixed practice**\n\n${q.question}\n\nWhich method does this need?\n\n- A. ${state.names[a]}\n- B. ${state.names[b]}\n\n*Reply with a letter, and why if you like. Then you solve it.*`;
}
