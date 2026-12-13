"""Maths scenes: the same sequences as the plugin's maths kit.

Each run_* function returns {"t": steps, "series": {...}, "answers": {...}}.
"""
import math

RIEMANN = {
    "x^2": (lambda x: x * x, lambda x: x ** 3 / 3),
    "sin(x)": (math.sin, lambda x: -math.cos(x)),
    "exp(x)": (math.exp, math.exp),
    "1/x": (lambda x: 1 / x, math.log),
    "sqrt(x)": (math.sqrt, lambda x: 2 / 3 * x ** 1.5),
}


def riemann_sum(s, n):
    f = RIEMANN[s["function"]][0]
    h = (s["b"] - s["a"]) / n
    total = 0.0
    for i in range(n):
        x0 = s["a"] + i * h
        x1 = x0 + h
        rule = s["rule"]
        total += f(x0) if rule == "left" else f(x1) if rule == "right" else f((x0 + x1) / 2) if rule == "midpoint" else (f(x0) + f(x1)) / 2
    return total * h


def run_riemann(s):
    F = RIEMANN[s["function"]][1]
    exact = F(s["b"]) - F(s["a"])
    ns = list(range(1, s["n"] + 1))
    sums = [riemann_sum(s, n) for n in ns]
    return {"t": ns, "series": {"approximation": sums, "error": [x - exact for x in sums]},
            "answers": {"sum": sums[-1], "exact-integral": exact}}


NEWTON = {
    "x^2 - c": (lambda x, c: x * x - c, lambda x, c: 2 * x),
    "x^3 - x - c": (lambda x, c: x ** 3 - x - c, lambda x, c: 3 * x * x - 1),
    "cos(x) - x": (lambda x, c: math.cos(x) - x, lambda x, c: -math.sin(x) - 1),
    "exp(x) - c": (lambda x, c: math.exp(x) - c, lambda x, c: math.exp(x)),
}


def newton_iterates(s, count):
    f, d = NEWTON[s["function"]]
    xs = [s["x0"]]
    for i in range(count):
        x = xs[i]
        dx = d(x, s["c"])
        nxt = float("nan") if abs(dx) < 1e-12 else x - f(x, s["c"]) / dx
        xs.append(nxt)
        if not math.isfinite(nxt):
            break
    return xs


def newton_root(s):
    xs = newton_iterates(s, 60)
    last = xs[-1]
    return last if math.isfinite(last) and abs(NEWTON[s["function"]][0](last, s["c"])) < 1e-10 else float("nan")


def run_newton(s):
    f = NEWTON[s["function"]][0]
    xs = newton_iterates(s, s["iterations"])
    return {"t": list(range(len(xs))), "series": {"x": xs, "|f(x)|": [abs(f(x, s["c"])) for x in xs]},
            "answers": {"x1": newton_iterates(s, 1)[1], "root": newton_root(s)}}


def taylor_coefficient(fn, k):
    fact = math.factorial(k)
    if fn == "sin(x)":
        return (1 if k % 4 == 1 else -1) / fact if k % 2 == 1 else 0.0
    if fn == "cos(x)":
        return (1 if k % 4 == 0 else -1) / fact if k % 2 == 0 else 0.0
    if fn == "exp(x)":
        return 1 / fact
    return 0.0 if k == 0 else (1 if k % 2 == 1 else -1) / k


def taylor_value(fn, degree, x):
    return sum(taylor_coefficient(fn, k) * x ** k for k in range(degree + 1))


FUNCTIONS = {"sin(x)": math.sin, "cos(x)": math.cos, "exp(x)": math.exp, "ln(1+x)": lambda x: math.log(1 + x)}


def run_taylor(s):
    degrees = list(range(s["degree"] + 1))
    values = [taylor_value(s["function"], n, s["x"]) for n in degrees]
    true = FUNCTIONS[s["function"]](s["x"])
    return {"t": degrees, "series": {"polynomial at x": values, "|error| at x": [abs(v - true) for v in values]},
            "answers": {"approximation": values[-1]}}


def run_matrix(s):
    t = [i / 60 for i in range(61)]
    area = []
    for k in t:
        ax, ay = 1 - k + k * s["a"], k * s["c"]
        bx, by = k * s["b"], 1 - k + k * s["d"]
        area.append(ax * by - ay * bx)
    return {"t": t, "series": {"signed area of the image": area}, "answers": {"determinant": s["a"] * s["d"] - s["b"] * s["c"]}}


def dice_distribution(dice, sides):
    dist = [1.0]
    for _ in range(dice):
        nxt = [0.0] * (len(dist) + sides)
        for i, p in enumerate(dist):
            for face in range(1, sides + 1):
                nxt[i + face] += p / sides
        dist = nxt
    return dist


def mulberry32(seed):
    """The same seeded generator as the plugin, so the same seed rolls the same dice."""
    state = [seed & 0xFFFFFFFF]

    def imul(a, b):
        return (a * b) & 0xFFFFFFFF

    def rand():
        state[0] = (state[0] + 0x6D2B79F5) & 0xFFFFFFFF
        t = state[0]
        t = imul(t ^ (t >> 15), t | 1)
        t ^= (t + imul(t ^ (t >> 7), t | 61)) & 0xFFFFFFFF
        return ((t ^ (t >> 14)) & 0xFFFFFFFF) / 4294967296

    return rand


def dice_rolls(s):
    r = mulberry32(s["seed"])
    return [sum(1 + math.floor(r() * s["sides"]) for _ in range(s["dice"])) for _ in range(s["rolls"])]


def run_dice(s):
    rolls = dice_rolls(s)
    dist = dice_distribution(s["dice"], s["sides"])
    hits, share = 0, []
    for i, v in enumerate(rolls):
        hits += v == s["target"]
        share.append(hits / (i + 1))
    p = dist[s["target"]] if s["target"] < len(dist) else 0.0
    return {"t": list(range(1, len(rolls) + 1)), "series": {"share of rolls hitting the target": share, "exact probability": [p] * len(rolls)},
            "answers": {"probability": p, "expected-sum": s["dice"] * (s["sides"] + 1) / 2, "rolls": rolls[:20]}}


RUNNERS = {"sim-riemann": run_riemann, "sim-newton": run_newton, "sim-taylor": run_taylor, "sim-matrix": run_matrix, "sim-dice": run_dice}
