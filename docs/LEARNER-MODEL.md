# Learner model: memory, knowledge and adaptive placement

Status: **shadow and offline only.** Nothing here chooses a step, sets a level or changes placement in the plugin yet. Two pure modules, a simulator and a benchmark, so the ideas can be judged before anything relies on them.

- `src/learner-model.ts`: a memory-and-knowledge model that predicts the next unaided answer. It is reported beside BKT by `scripts/metrics-summary.mjs`, so it can be scored on a real vault.
- `src/placement-model.ts`: adaptive placement over the prerequisite graph. It chooses which question to ask next and infers every subskill from all the answers.
- `tests/learner-sim.ts`, `tests/learner-eval.ts`: simulated learners and the scoring harness. `tests/learner-model.test.ts` runs in `npm test`. `npm run bench:learner` runs the full set and writes `tests/out/learner-bench.md`. No model calls, no network, no usage.

## Why: what the existing numbers miss

The plugin already has three separate views of a learner:
- levels 0–5 and the smoothed estimate (`src/evidence.ts`);
- FSRS for flashcard memory (`src/scheduler.ts`);
- BKT in shadow (`src/bkt.ts`).

Each misses something:
- **The estimate never decays.** A concept answered right twice in March reads the same in June.
- **BKT ignores help.** Helped answers and lessons are where most learning happens, yet BKT treats them as nothing.
- **Placement learns nothing across subskills.** It asks one question per subskill, in order, and reads each answer alone. A right answer on an advanced idea says nothing about its prerequisites. A lucky multiple-choice guess sets a level.

## The idea, and what is taken from research on learning and memory

These are behavioural models. They see answers, help, confidence and timestamps, nothing else. "Memory" and "knowing" are names for latent numbers, not measurements of a brain. Three well-established findings shape them:

| Finding | Where it comes from | How it is used |
| --- | --- | --- |
| Storage and retrieval are different. A thing can be learned and still not come to mind now. | Bjork and Bjork's "new theory of disuse" (storage vs retrieval strength, 1992); FSRS's stability and retrievability | `P(known)` and `R` are kept apart. An answer is right when the idea is known **and** retrieved (less a slip), or by a guess. |
| Forgetting follows a curve, and spacing makes memories last | Forgetting curves; the spacing effect; FSRS | `R = (1 + days / (9·S))^-1`. A success after a gap (low R) grows stability S more than one on the same day. |
| New learning builds on what is already known | Knowledge space theory (Doignon and Falmagne, 1985); prerequisite structure | A concept's prior follows its prerequisites. Placement reads the course graph as a Bayesian network. |

What is **not** borrowed, deliberately: anything that would need measurements the plugin cannot take, such as sleep, attention or neural states. Also anything with more free parameters than one learner's few hundred answers can pin down.

## Memory model (`learner-model.ts`)

For each concept it tracks P(known), a stability S in days, and when the memory was last used.

- **Prediction:** `P(correct) = P(known)·R·(1 − slip) + (1 − P(known)·R)·guess`.
- **After an unaided answer:** a Bayes update over three states (known and retrieved, known but not retrieved, not known). Then a learning step, as in BKT. Stability grows on success by `1 + 4·(1 − R)` and halves on a lapse.
- **After help** (a helped answer, a shown answer, a lesson): a chance to learn (0.2) and a refreshed memory clock. Help is never scored as an observation.
- **First meeting:** the prior is set by the weakest prerequisite's current availability, or by a placement estimate.
- **Observations:** exactly the unaided answers BKT and the estimate are scored on, using the same `skillEvidence` test. The three are therefore compared on identical answers.
- **Switches:** with decay, help and prerequisites all off it reduces exactly to BKT, and a unit test checks this.

## Adaptive placement (`placement-model.ts`)

This is the "grill the learner at setup" idea, made efficient:

1. **The graph as a network.** A subskill with no prerequisites is known with P 0.5. With all prerequisites known, P 0.6. With any unknown, P 0.05 (a "leak": people do learn things out of order). So a right answer on an advanced subskill raises its basics, and a skip on a basic lowers what builds on it.
2. **Every answer counts across the graph.** The posterior is sampled by Gibbs sampling with a fixed seed, so it is repeatable. A unit test checks it against exact enumeration.
3. **Ask where it learns most.** The next question is the one expected to remove the most uncertainty, in bits, summed over all subskills. On a chain that is the middle first, which works like a binary search.
4. **Stop when settled.** Placement stops when every subskill is below 0.1 or above 0.9, when no question would tell more than 0.02 bits, or at the budget (20 questions, at most 3 per subskill, different families first).
5. **More signal per question:**
   - **Skip.** "I haven't met this" is stronger evidence than a wrong multiple-choice answer.
   - **Guessing.** Multiple-choice guessing is taken as at least 0.3, because people rule options out.
   - **Confidence** given with an answer, optional and kept weak.
   - **Self-rating** per subskill before starting (never met / heard of / with help / confident), optional and kept weak.
6. **Where to start.** The first subskill, in card order, that is probably not known while its prerequisites probably are: the outer fringe of what is known.

Its output is an estimate for choosing where to start. It is not mastery evidence, and it should never set a level above what one placement answer backs today.

## How it was tested

**Unit tests** (`tests/learner-model.test.ts`, 14 tests, about 1 s):
- the reduction to BKT;
- the decay and spacing behaviour;
- help, probes and disputed marks;
- the prerequisite and placement priors;
- the sampler against exact enumeration;
- propagation through the graph;
- that question selection opens in the middle of a chain;
- the budget, per-subskill limit and no-repeat rules;
- the start choice;
- three small fixed-seed simulations.

**Simulation.** Each simulated learner has a ground truth. The simulated world was built *not* to match the models' assumptions, so a model cannot win just by mirroring its generator:
- Prior knowledge comes from a per-learner "frontier depth" with noise and random flips, not a noisy-AND network.
- Forgetting is exponential (not FSRS's power law), with a half-life that grows on spaced success.
- Multiple-choice guessers eliminate options (guess 0.25–0.45).
- Slips, learning rates and skip habits vary by learner.
- Confidence tracks recall only moderately. Self-ratings are noisy, since self-assessment correlates with performance at only about r = 0.3 in meta-analyses (Zell and Krizan, 2014).

There are six worlds, five of which test a failure of the models' assumptions:

| World | What changes |
| --- | --- |
| baseline | moderate forgetting, the graph matters |
| no forgetting | no forgetting at all (decay is wrong) |
| fast forgetting | very fast forgetting |
| graph ignored | half of prior knowledge is random, and prerequisites don't gate learning |
| overconfident | confidence and self-ratings inflated |
| short answers | mostly short answers, with confidence and self-ratings pure noise |

**Seeds.** Placement settings were tuned on seeds 5000+. The tables below use seeds 1000+ (learning) and 2000+ (placement), which were not used for tuning.

## Results (simulated learners: `npm run bench:learner`, 300 histories and 150 placements per world)

### Predicting the next unaided answer

Brier score (lower is better), with AUC in brackets (higher is better), over about 22,000 answers per world:

| World | estimate | BKT | memory model | no decay | no help | no prerequisites |
| --- | --- | --- | --- | --- | --- | --- |
| baseline | 0.213 (0.64) | 0.220 (0.62) | **0.175 (0.75)** | 0.211 | 0.191 | 0.176 |
| no forgetting | 0.157 (0.68) | 0.137 (0.67) | 0.142 (0.64) | **0.116** | 0.156 | 0.143 |
| fast forgetting | 0.233 (0.64) | 0.251 (0.63) | **0.195 (0.77)** | 0.253 | 0.207 | 0.196 |
| graph ignored | 0.212 (0.59) | 0.219 (0.57) | **0.168 (0.74)** | 0.205 | 0.188 | 0.169 |
| overconfident | 0.211 (0.65) | 0.216 (0.63) | **0.175 (0.75)** | 0.208 | 0.190 | 0.176 |
| short answers | 0.215 (0.68) | 0.230 (0.66) | **0.168 (0.82)** | 0.225 | 0.184 | 0.169 |

What this says:
- **Whenever people forget, the memory model is clearly better** than BKT and the estimate: Brier about 0.04 lower, AUC 0.75 against 0.62–0.64.
- **Most of the gain is decay**, and the rest is learning from help. Without decay it is no better than the estimate.
- **The decay assumption costs when there is no forgetting.** In that world the model loses to BKT (0.142 vs 0.137), and the no-decay variant is best. So decay should be fitted from the learner's own data, not assumed.
- **The prerequisite prior adds almost nothing** to prediction (0.175 vs 0.176). Help and the first answers swamp it quickly. Its value is in placement and before the first answer.
- **By gap, the gain is largest after more than 7 days:** in the baseline world 0.201 against BKT's 0.283 and the estimate's 0.231. That is exactly where a flat estimate goes stale.

### Placement

Ten subskills per course. **Accuracy** is the share of subskills correctly classified as available now (recall at least 0.5) or not. **Start right** is the share of learners whose suggested start is truly not known while all its prerequisites are. Mean questions asked are in brackets.

| World | current: one per subskill (10) | same answers + graph (10) | adaptive, answers only | adaptive + self-rating | adaptive + both | adaptive, half budget |
| --- | --- | --- | --- | --- | --- | --- |
| baseline | 74.3%, start 45% | 75.7%, 43% | 74.7% (8.6), 46% | 80.9% (9.2), 49% | 81.1% (8.9), 49% | 70.4% (4.5), 39% |
| no forgetting | 88.9%, 61% | 90.7%, 67% | **94.0% (10.3), 88%** | 95.3% (8.6), 90% | 95.3% (8.2), 90% | 84.9% (4.8), 57% |
| fast forgetting | 78.7%, 71% | 83.7%, 69% | **87.1% (6.5), 81%** | 88.0% (7.8), 77% | 88.1% (7.5), 77% | 84.9% (4.1), 72% |
| graph ignored | 75.5%, 63% | 73.7%, 59% | 74.3% (7.7), 65% | 77.5% (9.3), 67% | 78.7% (9.1), 68% | 71.4% (4.3), 59% |
| overconfident | 73.9%, 53% | 76.1%, 51% | 77.3% (8.4), 55% | 79.4% (10.7), 55% | 78.7% (10.5), 54% | 73.4% (4.4), 48% |
| short answers | 80.9%, 57% | 81.1%, 55% | 79.1% (7.4), 60% | 77.7% (8.3), 53% | 77.7% (8.2), 51% | 75.1% (4.2), 50% |

Brier scores (in `tests/out/learner-bench.md`) are better for every graph-based strategy in every world. The current placement gives hard 0/1 answers, so it is confidently wrong whenever a guess or a slip happens.

What this says, honestly:
- **Adaptive placement on answers alone is a modest gain, not a leap.** It matches the current accuracy with 15–35% fewer questions in most worlds. It is clearly better where knowledge follows the graph cleanly ("no forgetting": 94% against 89%, and the right start for 88% of learners against 61%). It is also clearly better where answers are noisy, because it asks again ("fast forgetting": 87% against 79% with 6.5 questions).
- **When the graph does not hold, it does no harm** ("graph ignored": 74.3% against 75.5%, with fewer questions).
- **A self-rating before starting adds about 5 points** when people are moderately honest, even when they are overconfident (it still ranks subskills). When it is pure noise it costs about 1–2 points ("short answers" world). It is worth offering as optional, and worth measuring on real people.
- **Confidence given with each placement answer added nothing measurable.** With the moderate calibration simulated, the answer itself already carries that information.
- **Halving the questions costs about 4 points** against the current placement, except where it gains anyway (fast forgetting). Grilling helps only up to the point where each answer still tells something. The stopping rule finds that point, at about 8–9 questions for 10 subskills.

## Limits

- **This is simulation.** The simulated learners were written by the same person who wrote the models. Building the simulated world unlike the models, and tuning on separate seeds, reduce that bias but don't remove it. The results show the models use the information in the answers and fail gracefully. They don't show that real learners behave like this.
- **Parameters are fixed starting values, not fitted.** With one learner's data, decay rate, slip and guess could be fitted once there are a few hundred unaided answers. The no-forgetting world shows why that matters.
- **Self-ratings help only as much as they are informative.** In the "short answers" world they are pure noise, and they cost about 1–2 points. Real calibration varies between people.
- **Not measured: whether better prediction or placement teaches better.** As `docs/FEATURE-EVALUATION.md` says, more accurate prediction alone is not evidence that a routing change helps.

## How to check it on real data

```
node scripts/metrics-summary.mjs "<vault>/Study Tutor"
```

The BKT section now also prints the memory model's Brier score over the same unaided answers. With fewer than about 100 answers, treat any difference as noise.

## Next steps (not done)

1. ~~**Wire adaptive placement in**~~ Done, behind the *Adaptive placement* setting (off by default), in `placementTurn` (`src/engine-bank.ts`). Levels: P(known) ≥ 0.7 → 2; answered but unclear or wrong → 1; P ≤ 0.3 and never answered → 0; unclear and never asked → unplaced. The chat frontmatter keeps `placement_obs`, `self_ratings` and `placement_estimate` (JSON). Still to do: **pass the marginals to the memory model as its prior.**
2. **Fit the memory model per learner**, once there are about 200 unaided answers: decay on/off and its rate, slip and guess, by a temporal split. Keep the defaults until then.
3. **Map multiple-choice distractors to misconceptions** at compile time. A wrong answer would then say *which* misconception, which is more information per placement question.
4. **Only then** consider letting the memory model inform review timing for concepts, with the sealed probes as the honest check.
