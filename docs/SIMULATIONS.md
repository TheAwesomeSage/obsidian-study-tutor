# Simulations

Study Tutor's simulations are built from three kits and a set of templates. A model never writes code for a simulation: it fills in a template's settings, inside the template's limits, and the kits do the maths, the drawing and the marking. When no template fits, the main model can write a blueprint for the generic scene (see *Generated simulations*): data and formulas in a small arithmetic language, checked by code before it is shown.

## Parts

| Part | File | What it holds |
| --- | --- | --- |
| Physics kit | `src/sims/physics.ts` | RK4 and semi-implicit Euler integrators, zero-crossing timing, and one scene per physics template: sampled frames, shapes, graphs and readouts |
| Maths kit | `src/sims/maths.ts` | Riemann sums, Newton's method, Taylor polynomials, 2×2 matrix maps and seeded dice, drawn as scenes like the physics ones |
| Code kit | `src/sims/code.ts` | Recorded traces of recursion (stack and call tree), linked list operations, BFS, DFS and Dijkstra, five sorting algorithms, binary search trees, hash tables and DP tables |
| Python export | `src/sims/export.ts`, `src/sims/python/*.py` | The same kits in Python (standard library, matplotlib for graphs) and the files written for one lesson |
| Templates | `src/sims/templates/*.json` | One file per simulation: parameters and their limits, what can be graphed, what can be asked |
| Template loader | `src/sims/template.ts` | Turns a template into a module descriptor and the JSON Schema the local model is held to |
| Spec checks and marking | `src/sims/spec.ts` | Schema, sense checks and a dry run; each assessment's answer; marking within the template's tolerance |
| Player view | `src/sims/view.ts` | Draws a scene or trace in the activity player, with sliders for the template's learner controls |
| Library | `src/visuals/obsidian.ts` (`SimLibraryModal`) | The *Open simulation library* command: every template by section, with Open and Export as Python |

Each template has a `section` (`physics`, `maths` or `code`) that the library groups by.

## When AI is used

Never while a simulation runs. Playing, stepping, sliders, marking, the library and the Python export are all local code. A model is involved only when a learner explicitly asks for a visual, or opens one the tutor offered, and no saved lesson fits: then the local Ollama model chooses the settings, inside a template's limits. Only when the learner asked for a simulation and no template can show it is the main model (the provider chosen in settings) called, once, to write a blueprint; a saved blueprint that fits is reused first. Settings → *Make missing simulations with the main model* switches that off.

## Generated simulations

| Part | File | What it holds |
| --- | --- | --- |
| Arithmetic language | `src/sims/expr.ts` | A parser and evaluator for formulas: numbers, the blueprint's own names, `+ - * / ^`, `pi`, `e` and a fixed list of maths functions. Nothing reaches `eval`, `Function` or any code runner, and a name such as `constructor` never reaches an object's prototype. |
| Generic scene | `src/sims/generic.ts` | The blueprint format, the scene it draws (RK4 over the state, or a sweep over t), measured answers and every check |
| Generation | `src/sims/generate.ts` | The prompt, the worked example blueprint, reading a reply, reuse by wording, the failure cache |
| Engine | `src/engine-activities.ts` (`generateSimulation`) | Reuse, the daily limit, one call and at most one repair, saving, building the lesson |
| Python | `src/sims/python/generic.py` | The same language and scene in Python, for the export |

A blueprint has settings with limits, state variables with their starting values and rates of change (or none, for a sweep over t), a duration, observables to graph, shapes to draw (balls, boxes, rods, springs, walls, arrows, anchors, traces, fixed curves, axes), an optional conserved quantity and up to three questions. Each question says how its answer is read from the run (final value, maximum, minimum, value at a time, period, first zero crossing) and gives a closed form: the same quantity as a formula in the settings, worked out independently.

Before a blueprint is saved or shown, code checks:

1. Structure and every formula: each name it uses is defined, and only allowed functions appear.
2. A dry run at the defaults and at four seeded settings across the middle of each range: every graphed number finite, and the conserved quantity, if given, held to 1%.
3. Each question's closed form against the run at the defaults and those four settings, within the question's tolerance (at least 1%). A question that agrees is *checked*; any other is never marked.

A lesson on a blueprint carries the blueprint in its settings, so the player re-checks it on every load and slider move, and a marked question is re-checked against its closed form at the current settings. Its answer is always measured from the run, never taken from the model's formula. With no checked question the lesson's question is `explore`, which is never marked. As with every simulation, an answer in it counts as helped practice.

Bases are saved to `<root>/Simulations/_generated/<id>.json` with the request, the model, the prompt version, which questions were checked and why others were not, and `status: "draft"`. A later request on the same concept, or whose wording overlaps a base's objective, title or what it teaches by half or more, reuses it with no call. A request whose blueprint failed its checks after one repair, or that the model said cannot be shown this way, is kept in `failures.json` and not tried again. New bases stop at a daily limit (5 by default). The Python export works for generated simulations too, and the tests check its answers against the plugin's.

## Python export

`pythonExport(lesson)` returns `sim.py`, `kit.py`, `physics.py`, `maths.py`, `code.py`, `settings.json`, `requirements.txt` and `README.md`. The Python kits mirror the TypeScript ones step for step (same RK4 steps, same sampling, the same seeded mulberry32 generator), and `tests/sims.test.ts` runs `python3 sim.py --answers` for every template and question and compares with `simAnswer` to 1e-6. When adding a template, add its runner to the matching Python file too.

## Template format

```json
{
  "id": "sim-oscillator",
  "version": "1.0.0",
  "kit": "physics",
  "title": "Mass on a spring",
  "teaches": ["Simple harmonic motion: period, amplitude, phase"],
  "summary": "one line the local model reads when choosing a module",
  "params": {
    "k": { "type": "number", "unit": "N/m", "min": 0.1, "max": 500, "default": 20, "label": "Spring constant", "control": true }
  },
  "observables": ["position", "velocity", "energy"],
  "assessments": {
    "period": { "ask": "Predict the period ... mass {mass} kg and spring constant {k} N/m.", "unit": "s", "tolerance": 0.03 }
  },
  "export": ["python"]
}
```

- `params` types: `number` and `integer` (with `unit`, `min`, `max`), `enum` (`values`), `intArray` (`min`, `max`, `minItems`, `maxItems`) and `edges` (weighted undirected edges between nodes A to H). `control: true` makes a parameter a slider the learner can move.
- A lesson's settings are every parameter plus `show`, one of the `observables`.
- `ask` is the question the learner sees; `{name}` is replaced by that setting. `tolerance` is relative: 0.03 accepts answers within 3%; 0 needs an exact match.
- The answer to each assessment is computed in `simAnswer` (`src/sims/spec.ts`). A template cannot carry formulas or code.

## Checks before a scene is shown

1. The settings match the template's schema: every parameter, within its limits, nothing else.
2. Sense checks a schema cannot express: carts that would never collide, an unbound orbit asked for its period, a pendulum too damped to swing twice, an edge from a node to itself, depth-first search asked for a shortest distance.
3. A dry run of the kit: every graphed number is finite, and total energy stays within 1% wherever nothing removes it.

A scene that fails is saved as a failure, as every activity configuration is, so the same request does not pay twice. A slider move that would fail the checks is undone.

## Adding a template

1. Add `src/sims/templates/<name>.json` and import it in `src/sims/template.ts`.
2. Add its scene (physics or maths) or trace (code) to the kit and its runner to `src/sims/python/`, its answers to `simAnswer`, and any sense checks to `senseChecks`.
3. Add a fixture in `src/visuals/fixtures.ts` and tests in `tests/sims.test.ts` against an independent result (a closed form, a conservation law, or a hand trace).

## Not yet built

A small custom-code slot run in the bundled Pyodide, for models the arithmetic language cannot express, is planned next. Rust export comes after Python. The four operating-system simulations still use their own code in `src/visuals/systems*.ts`.
