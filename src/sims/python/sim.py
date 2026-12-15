"""Runs one Study Tutor simulation outside Obsidian.

    python sim.py              plot the graphs (needs matplotlib), or print the trace
    python sim.py --answers    print the answers as JSON
    python sim.py --print      print the numbers instead of plotting
    python sim.py --save a.png save the graphs to a file instead of showing them

Change settings.json, or the model in the other .py files, and run it again.
"""
import json
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import code as code_kit  # noqa: E402  (this folder's code.py, not the standard library module)
import generic  # noqa: E402
import maths  # noqa: E402
import physics  # noqa: E402


def load():
    with open(os.path.join(HERE, "settings.json"), encoding="utf-8") as f:
        return json.load(f)


def clean(v):
    """JSON has no infinity or NaN; report them as null."""
    if isinstance(v, float) and not math.isfinite(v):
        return None
    if isinstance(v, list):
        return [clean(x) for x in v]
    return v


def main():
    spec = load()
    template, settings = spec["template"], spec["settings"]
    runner = {**physics.RUNNERS, **maths.RUNNERS, **code_kit.RUNNERS, **generic.RUNNERS}[template]
    result = runner(settings)
    answers = {k: clean(v) for k, v in result["answers"].items()}
    if "--answers" in sys.argv:
        print(json.dumps({"answers": answers, "last": {k: clean(v[-1]) for k, v in result.get("series", {}).items()}}))
        return
    print(spec.get("title", template))
    print(spec.get("question", ""))
    for line in result.get("trace", []):
        print(line)
    series = result.get("series")
    if not series:
        print("answer:", json.dumps(answers))
        return
    if "--print" in sys.argv:
        for name, values in series.items():
            print(name, [round(v, 6) for v in values[:: max(1, len(values) // 20)]])
        print("answer:", json.dumps(answers))
        return
    try:
        import matplotlib.pyplot as plt
    except ImportError:
        print("matplotlib is not installed (pip install -r requirements.txt); printing instead.")
        for name, values in series.items():
            print(name, [round(v, 6) for v in values[:: max(1, len(values) // 20)]])
        return
    fig, axes = plt.subplots(len(series), 1, sharex=True, figsize=(8, 2.4 * len(series)), squeeze=False)
    for ax, (name, values) in zip(axes[:, 0], series.items()):
        ax.plot(result["t"][: len(values)], values)
        ax.set_ylabel(name)
        ax.grid(alpha=0.3)
    axes[-1, 0].set_xlabel(spec.get("xLabel", "time (s)"))
    fig.suptitle(spec.get("title", template))
    fig.tight_layout()
    if "--save" in sys.argv and sys.argv.index("--save") + 1 < len(sys.argv):
        fig.savefig(sys.argv[sys.argv.index("--save") + 1], dpi=120)
    else:
        plt.show()


if __name__ == "__main__":
    main()
