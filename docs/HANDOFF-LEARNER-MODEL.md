# Handoff: learner model and adaptive placement → next phase

Date 2026-12-12. Commit `28ed0a6` on top of `4718ca9` ("Make built-in FSRS the default review scheduler"), now in `main`. Adaptive placement is wired into the placement chat behind an off-by-default setting (see `docs/LEARNER-MODEL.md`, next steps).

Older handoffs are history only:
- `docs/HANDOFF-BACKEND.md` (14 Nov): its "pending integration" items are done. The registry is wired in `src/main.ts`, activities mount from `src/study.ts`, and all five recommendations landed in `src/visuals/registry.ts`.
- `docs/visual-contract-handoff.md`: describes the original visual contract only.

The up-to-date record is `CHANGELOG.md`, `docs/FEATURE-EVALUATION.md`, `docs/VERIFICATION.md` and `docs/LEARNER-MODEL.md`.

## What was built (all shadow or offline: nothing chooses a step, sets a level or changes the UI)

| File | What |
| --- | --- |
| `src/learner-model.ts` | Memory-and-knowledge model: P(known) kept apart from recall now, R = (1 + days/(9S))^-1. Spaced success grows S. Help and lessons are learning events, not observations. The prior comes from prerequisites or placement. `memoryReplay`, `memoryNow`, `memoryBrier`, `memoryLine`. With decay, help and prerequisites off it is exactly BKT (tested). |
| `src/placement-model.ts` | Adaptive placement: the prerequisite graph as a noisy-AND Bayesian network (pRoot 0.5, pReady 0.6, pLeak 0.05). Seeded Gibbs posterior, checked against exact enumeration. Picks the next item by expected entropy reduction, using pair counts. Stops when settled (0.1/0.9), at a gain under 0.02 bits, or at a budget of 20 (at most 3 per subskill, unused families first). Skips, MCQ guess at least 0.3, confidence and self-rating (0–3) are evidence. `placementPosterior`, `nextPlacementItem`, `expectedGain`, `placementStart`. |
| `src/metrics.ts` | `summariseMetrics` adds `memory: {n, brier}`. The report prints it beside BKT. The prerequisite prior is off there, because topic cards aren't read. |
| `tests/learner-sim.ts` | Simulated learners. Prior knowledge comes from a frontier depth with flips; forgetting is exponential; guessers eliminate options; confidence and self-ratings are only moderately informative. Six `WORLDS`, five of them breaking a model assumption. |
| `tests/learner-eval.ts` | `scoreLearning` (Brier, log loss and AUC by predictor, gap and second half) and `scorePlacement` (accuracy, Brier, start-right, questions, by strategy). |
| `tests/learner-model.test.ts` | 14 tests, about 1 s, in `npm test`. |
| `tests/learner-bench.ts` | `npm run bench:learner [learners] [placements]` writes `tests/out/learner-bench.md`. About 2 min at 300/150. |
| `docs/LEARNER-MODEL.md` | Design, research basis, full results, limits, next steps. |

Also updated: `CHANGELOG.md` (Unreleased), `docs/CLAIM-LEDGER.md` C18–C20 (citations written from memory, flagged as not re-checked), `package.json` (test list, `bench:learner`), `esbuild.config.mjs` (two test entries).

Verification:
- `npx tsc --noEmit` clean.
- `npm test`: 389 tests, 383 pass, 6 skipped, 0 fail.
- `npm run build` and the browser tests were not run (no UI changed).
- `graphify update .` was not run: `graphify` isn't installed in the cloud container and `graphify-out/` isn't in the checkout. Run it locally.

## Results (simulated learners; tuned on seeds 5000+, reported on 1000+/2000+)

**Prediction (Brier):**
- The memory model beats BKT and the estimate wherever learners forget: baseline 0.175 vs 0.220 vs 0.213, AUC 0.75 vs 0.62.
- Most of the gain is decay, the rest is learning from help. The prerequisite prior adds about nothing.
- It loses to BKT when nobody forgets (0.142 vs 0.137). Decay must eventually be fitted per learner.

**Placement:**
- Adaptive on answers alone matches the current placement with 15–35% fewer questions.
- It is clearly better where knowledge follows the graph (94% vs 89% accuracy, right start 88% vs 61%) or answers are noisy (87% vs 79% with 6.5 questions).
- It is neutral when the graph doesn't hold.
- A self-rating adds about 5 points when moderately honest and costs 1–2 when pure noise.
- Per-answer confidence added nothing measurable.

**Limit:** the simulator and the models have the same author. These results show soundness, not real-learner benefit.

## Open decision (user has not answered yet)

Wire adaptive placement into the placement chat, behind a setting that is off by default, including the optional self-rating step?

## Next steps, in order

1. **Adaptive placement in the app**, setting off by default. In `src/engine-bank.ts` `placementTurn`, replace the fixed queue (`placementQuestions` in `src/formats.ts`) with `nextPlacementItem`. Things to keep in mind:
   - Prereqs come from `prereqMap(topic)` (`src/formats.ts`).
   - Items: bank questions (`q.options.length` for MCQ, 0 for short; `q.family`); exclude parts and reserved families as today.
   - Keep: "skip pretest", the no-model marking, and the recording of attempts.
   - Store the asked ids and outcomes in chat frontmatter as now.
   - Set `state.focus` from `placementStart`.
   - Keep starting levels conservative: a level from placement is "not yet backed" (`skills/policy.md`).
   - Optional self-rating: one compact message before the first question.
   - Add UI tests (`tests/ui.test.ts`) and tutoring tests.
   - Add a CHANGELOG entry and a settings label.
2. **Pass placement marginals to the memory model** as its prior, and show the memory model in Details beside BKT, labelled shadow.
3. **Per-learner fitting** of decay on/off and rate, slip and guess, on a temporal split, once about 200 unaided answers exist.
4. **Distractor → misconception mapping** in compile (`skills/compile.md`, question bank format), so a wrong MCQ answer names a misconception.
5. **Real-data check:** run `node scripts/metrics-summary.mjs "<vault>/Study Tutor"` on the user's vault and compare the memory model, BKT and the estimate. Fewer than about 100 answers is noise.

## Rules (from CLAUDE.md)

- Edit `src/`, never the bundles.
- Model text goes through `src/safemd.ts`.
- Windows and Linux paths.
- User-visible changes go in `CHANGELOG.md`.
- The live tests (`test:live`, `test:features`, `test:session`, `test:compile-live`, `bench:qwen`, `test:journey-live`, `bench:base`) spend usage: run them only when asked.
- Validate with `npx tsc --noEmit` plus focused tests.
