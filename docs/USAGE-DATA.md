# Usage data for fitting the learner model

What Study Tutor saves about one learner's use, where it is, and how to export it for fitting the
learner model and the placement model (`docs/LEARNER-MODEL.md` describes the models, which are
on the `claude/festive-allen-9bijqm` branch until they merge).

Everything stays in the vault. Nothing is uploaded, and neither the plugin nor the export script
makes a network call for this.

## Where each piece is saved

| What | Where (inside the vault's `Study Tutor` folder) | Since |
| --- | --- | --- |
| Every marked answer, with result, help given, confidence, time taken, how it was marked | `Topics/<topic>/evidence.md`, lines with `"kind":"attempt"` | 0.5 |
| Every level change and its cause | `Topics/<topic>/evidence.md`, `"kind":"change"` | 0.5 |
| Misconception records | `Topics/<topic>/evidence.md`, `"kind":"misconception"` | 0.9 |
| First day a lesson was delivered on each subskill, levels, cards | `Topics/<topic>/state.md` | 0.5 |
| Prerequisite graph | `Topics/<topic>/graph.md` (with `topic.md`) | 0.6 |
| Bank questions (option counts give the guess rate) | `Topics/<topic>/questions.md` | 0.4 |
| Placement records of adaptive placement: `placement_obs`, `self_ratings`, `placement_estimate`, `placement_asked`, `placement_mode` | frontmatter of the placement chat in `Topics/<topic>/chats/` | adaptive placement PR |
| **Every study turn** (new) | `_logs/usage/YYYY-MM.md`, one file per month | this change |

The usage log is the only new store. It records what the others do not: turns that taught, gave
a hint or showed an answer without an answer being marked, the model's token use and cost, and how
long each turn took. A turn line points to its answer by the attempt id, so nothing is kept twice.

The log is never trimmed. A month of daily study is a few hundred lines, around 200 KB. Delete a
month file to remove it. The plugin starts a new file whenever a month has none.

### Switching it off

Settings → Study Tutor → Usage data → **Record usage for model fitting**. On by default. Off: no
turn is logged. Answers and levels are still saved in `evidence.md` and `state.md` as before,
because the tutor itself needs them.

## The usage log, schema 1

Each month file starts with frontmatter (`tutor: usage-log`, `schema: 1`), one line of
explanation, and an open ```` ```jsonl ```` fence. Each line after that is one JSON object. Readers
take every line that starts with `{`, and skip lines that do not parse.

`kind: "turn"`, written by `Engine.study` after each study turn (`src/usage-log.ts`, `turnEvent`):

| Field | Type | Meaning |
| --- | --- | --- |
| `v` | 1 | Line schema version. |
| `kind` | `"turn"` | Other kinds may be added later. Readers keep the kinds they do not know. |
| `t` | ISO time | When the learner sent the message. |
| `ms` | number | Wall time of the turn. |
| `topic` | string | Topic folder, relative to `Study Tutor`. |
| `chat` | string | Chat file, relative to the topic folder. |
| `mode` | string | `tutor`, `auto`, `quiz`, `teach`, `expert`, ... |
| `path` | `"model"` or `"local"` | Whether a model was called, or plain code handled it (placement, bank, bridge, probe). |
| `concept`, `skill` | string, number or null | Stable concept id and subskill number in focus after the turn (the answered one, if an answer was marked). |
| `intent` | string | How the learner's message was read: `attempt`, `hint`, `reveal`, `skip`, `switch`, `question`, `none`. |
| `action` | string | Instructional action of the step after the turn (`explain`, `worked-example`, `independent-practice`, `diagnose`, ...). |
| `taught` | boolean | A lesson, worked example or re-explanation was delivered: a learning event. |
| `hinted` | boolean | A hint was asked for, or help was added to the open question. |
| `revealed` | boolean | The answer to the open question was shown this turn. |
| `asked`, `questionId` | boolean, string | A new question was left open, and its id (bank id or text fingerprint). |
| `hints` | number | Hints given so far on the question open now. |
| `placement` | boolean | Placement was running in this chat. |
| `attempt`, `result` | string | The answer marked this turn: its id in `evidence.md`, and `correct`, `partial`, `incorrect`, `skipped` or `ungraded`. Empty when none. |
| `changes` | number | Level changes this turn. |
| `confidence` | number or null | Confidence sent with the message, 0 to 1. |
| `tokens` | `{input, cacheRead, cacheWrite, output}` | Tokens for the turn, including any chat summary it triggered. |
| `costUsd`, `calls` | number | Cost as the CLI reported it, and model calls. |
| `model`, `route` | string | Model that answered and the router's choice. Empty on a local turn. |
| `error` | string | The turn failed with this message. Empty on success. A failed turn is still logged. |

Not recorded: the text of the learner's messages or of the tutor's replies (both stay in the chat
files), and anything about other people.

Compatibility: adding a field does not change `v`. Changing what a field means, or removing one,
bumps `v` and the file `schema`, and the export reads each version it knows.

## The training-data export, schema 1

```
node scripts/export-training-data.mjs "<vault>/Study Tutor"                     JSON on stdout
node scripts/export-training-data.mjs "<vault>/Study Tutor" --out data.json     JSON to a file
node scripts/export-training-data.mjs "<vault>/Study Tutor" --csv answers.csv   also one CSV row per answer
```

It reads through the plugin's own `Store` with a file system that drops every write, so the vault
is never changed. It prints counts to stderr, and warns below about 200 unaided answers, the point
`docs/LEARNER-MODEL.md` gives for fitting a forgetting rate per learner.

The dataset (`src/training-export.ts`, `buildTrainingSet`):

| Key | What |
| --- | --- |
| `schema`, `version` | `"study-tutor-training"`, 1. |
| `exportedAt`, `notes` | When, and how to read it. |
| `topics[]` | `{topic, title, concepts: [{n, id, name, prereqs: [concept ids]}]}`: the prerequisite graph. |
| `observations[]` | One row per marked answer, oldest first. See below. |
| `learningEvents[]` | `{t, topic, concept, skill, kind, source}`, where `kind` is `lesson`, `hint`, `answer-shown` (from the usage log) or `first-lesson` (from `state.md`, a day only, for history before the log). |
| `placement[]` | `{topic, chat, mode, asked, obs, selfRatings, estimate, answers}` per placement chat. `answers` are the attempt ids it produced. |
| `levelChanges[]` | Every level change with its cause. |
| `turns[]` | The usage log's turn lines, unchanged. |
| `counts` | Answers, usable and unaided answers, learning events, turns, tokens, cost, concepts, days covered. |

An observation (also the CSV columns, in this order):

| Field | Meaning |
| --- | --- |
| `t`, `topic`, `concept`, `skill`, `attempt`, `questionId`, `family` | When, where and which question. |
| `activity`, `taskType` | `placement`, `guided-practice`, `independent-practice`, `retrieval`, `review`, ...; `recall`, `application`, `transfer`, ... |
| `result`, `y` | Outcome, and 1 / 0.5 / 0 for correct / partial / incorrect or skipped. Empty when ungraded. |
| `usable` | Graded, not disputed, not a cold probe. Fit on these. |
| `unaided` | No help and the answer not shown first. These are what the models predict. |
| `assisted`, `hints`, `answerShown`, `transfer`, `probe`, `placement` | Conditions of the answer. |
| `grading`, `verification` | How it was marked (code, SymPy, model, self) and whether that was checked. |
| `confidence`, `seconds`, `difficulty` | Self-reported confidence, time to answer, tutor-rated difficulty. |
| `options` | Number of options for a multiple-choice bank question (guess rate about 1/options); 0 otherwise. |
| `gapDays` | Days since the previous answer on the same concept. The input to forgetting. |
| `sinceLearnDays` | Days since the latest learning event on the concept before this answer. |
| `priorN`, `priorCorrect` | Earlier usable answers on the concept, and how many were correct. |

## Limits

- History from before this change has no usage log: lessons before it are known only by the first
  day per subskill, hints only as `assisted` on the answer they preceded, and token use not at all.
- Attempt ids contain the chat path, which contains the chat's date and mode. Topic titles and
  concept names are the course's own. Treat an export as personal data if you share it.
- Placement chats from fixed (non-adaptive) placement carry no `placement_obs`; their answers are
  still observations with `placement = 1`.
