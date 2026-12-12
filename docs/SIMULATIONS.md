# Simulations

Study Tutor's simulations are built from two kits and a set of templates. A model never writes a simulation: it fills in a template's settings, inside the template's limits, and the kits do the maths, the drawing and the marking.

## Parts

| Part | File | What it holds |
| --- | --- | --- |
| Physics kit | `src/sims/physics.ts` | RK4 and semi-implicit Euler integrators, zero-crossing timing, and one scene per physics template: sampled frames, shapes, graphs and readouts |
| Code kit | `src/sims/code.ts` | Recorded traces of recursion (stack and call tree), singly linked list operations, and BFS, DFS and Dijkstra |
| Templates | `src/sims/templates/*.json` | One file per simulation: parameters and their limits, what can be graphed, what can be asked |
| Template loader | `src/sims/template.ts` | Turns a template into a module descriptor and the JSON Schema the local model is held to |
| Spec checks and marking | `src/sims/spec.ts` | Schema, sense checks and a dry run; each assessment's answer; marking within the template's tolerance |
| Player view | `src/sims/view.ts` | Draws a scene or trace in the activity player, with sliders for the template's learner controls |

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
2. Add its scene (physics) or trace (code) to the kit, its answers to `simAnswer`, and any sense checks to `senseChecks`.
3. Add a fixture in `src/visuals/fixtures.ts` and tests in `tests/sims.test.ts` against an independent result (a closed form, a conservation law, or a hand trace).

## Not yet built

Python export of a scene, a generic scene template for combining kit parts freely, and a small custom-code slot run in the bundled Pyodide are planned next. Rust export comes after Python. The four operating-system simulations still use their own code in `src/visuals/systems*.ts`.
