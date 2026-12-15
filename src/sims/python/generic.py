"""Generated simulations: the plugin's generic scene, read from the blueprint in settings.json.

The formulas are parsed by the small arithmetic reader below, the same language the plugin
uses (numbers, the blueprint's own names, + - * / ^ and a fixed list of maths functions).
Nothing is passed to eval or exec.
"""
import math
import re
from kit import integrate, upward_crossings

STEPS = 2000
KEEP = 400


def _div(a, b):
    if b == 0:
        return math.nan if a == 0 or math.isnan(a) else math.copysign(math.inf, a) * (1 if math.copysign(1, b) > 0 else -1)
    return a / b


def _pow(a, b):
    try:
        return math.pow(a, b)
    except (ValueError, OverflowError):
        return math.nan if a < 0 else math.inf


def _safe(f):
    def g(*a):
        try:
            return f(*a)
        except (ValueError, OverflowError):
            return math.nan
    return g


FUNCTIONS = {
    "sin": (1, math.sin), "cos": (1, math.cos), "tan": (1, math.tan),
    "asin": (1, _safe(math.asin)), "acos": (1, _safe(math.acos)), "atan": (1, math.atan), "atan2": (2, math.atan2),
    "sinh": (1, _safe(math.sinh)), "cosh": (1, _safe(math.cosh)), "tanh": (1, math.tanh),
    "exp": (1, _safe(math.exp)), "log": (1, _safe(lambda x: -math.inf if x == 0 else math.log(x))),
    "log10": (1, _safe(lambda x: -math.inf if x == 0 else math.log10(x))), "sqrt": (1, _safe(math.sqrt)),
    "abs": (1, abs), "min": (2, min), "max": (2, max), "pow": (2, _pow), "hypot": (2, math.hypot),
    "floor": (1, math.floor), "ceil": (1, math.ceil), "sign": (1, lambda x: (x > 0) - (x < 0)),
    "step": (1, lambda x: 1 if x >= 0 else 0), "clamp": (3, lambda x, lo, hi: min(hi, max(lo, x))),
}
CONSTANTS = {"pi": math.pi, "e": math.e}
TOKEN = re.compile(r"\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?|[A-Za-z_][A-Za-z0-9_]*|\*\*|[-+*/^(),]|\S")


def parse(src):
    """A formula as a nested tuple tree."""
    tokens = TOKEN.findall(src)
    pos = [0]

    def peek():
        return tokens[pos[0]] if pos[0] < len(tokens) else None

    def take(want=None):
        got = peek()
        if want is not None and got != want:
            raise ValueError(f'expected "{want}"')
        pos[0] += 1
        return got

    def sum_():
        a = product()
        while peek() in ("+", "-"):
            a = ("op", take(), a, product())
        return a

    def product():
        a = unary()
        while peek() in ("*", "/"):
            a = ("op", take(), a, unary())
        return a

    def unary():
        if peek() == "-":
            take()
            return ("neg", unary())
        if peek() == "+":
            take()
            return unary()
        return power()

    def power():
        a = atom()
        if peek() in ("^", "**"):
            take()
            return ("op", "^", a, unary())
        return a

    def atom():
        t = take()
        if t is None:
            raise ValueError("the formula ends too soon")
        if t == "(":
            e = sum_()
            take(")")
            return e
        if t[0].isdigit() or t[0] == ".":
            return ("num", float(t))
        if t[0].isalpha() or t[0] == "_":
            if peek() == "(":
                n, _ = FUNCTIONS[t]
                take("(")
                args = []
                if peek() != ")":
                    args.append(sum_())
                    while peek() == ",":
                        take()
                        args.append(sum_())
                take(")")
                if len(args) != n:
                    raise ValueError(f"{t} takes {n} arguments")
                return ("call", t, args)
            return ("num", CONSTANTS[t]) if t in CONSTANTS else ("var", t)
        raise ValueError(f'"{t}" cannot appear in a formula')

    e = sum_()
    if pos[0] < len(tokens):
        raise ValueError(f'unexpected "{tokens[pos[0]]}"')
    return e


def evaluate(e, env):
    k = e[0]
    if k == "num":
        return e[1]
    if k == "var":
        return env.get(e[1], math.nan)
    if k == "neg":
        return -evaluate(e[1], env)
    if k == "call":
        return FUNCTIONS[e[1]][1](*[evaluate(a, env) for a in e[2]])
    a, b = evaluate(e[2], env), evaluate(e[3], env)
    op = e[1]
    if op == "+":
        return a + b
    if op == "-":
        return a - b
    if op == "*":
        return a * b
    if op == "/":
        return _div(a, b)
    return _pow(a, b)


def compiled(src):
    tree = parse(src)
    return lambda env: evaluate(tree, env)


def run(bp, values):
    """Sample times, the environment at each, and every observable's values."""
    env0 = dict(values)
    duration = compiled(bp["duration"])(env0)
    names = list(bp["state"].keys())
    ts, envs = [], []
    if names:
        rates = [compiled(bp["rates"][k]) for k in names]
        y0 = [compiled(bp["state"][k]["initial"])(env0) for k in names]

        def at(t, y):
            e = dict(values)
            e["t"] = t
            for k, v in zip(names, y):
                e[k] = v
            return e

        t, ys = integrate(lambda tt, y: [r(at(tt, y)) for r in rates], y0, duration, duration / STEPS, STEPS // KEEP)
        for tt, y in zip(t, ys):
            ts.append(tt)
            envs.append(at(tt, y))
    else:
        for i in range(KEEP + 1):
            tt = duration * i / KEEP
            e = dict(values)
            e["t"] = tt
            ts.append(tt)
            envs.append(e)
    series = {k: [compiled(o["expr"])(e) for e in envs] for k, o in bp["observables"].items()}
    return ts, envs, series


def measure(values, ts, series, a):
    s = series[a["measure"]["of"]]
    kind = a["measure"]["kind"]
    if kind == "final":
        return s[-1]
    if kind == "max":
        return max(s)
    if kind == "min":
        return min(s)
    if kind == "value-at":
        at = compiled(a["measure"].get("at", "0"))(dict(values))
        if not (ts[0] <= at <= ts[-1]):
            return math.nan
        i = max(1, next(j for j, tt in enumerate(ts) if tt >= at))
        t0, t1 = ts[i - 1], ts[i]
        return s[i] if t1 == t0 else s[i - 1] + (s[i] - s[i - 1]) * (at - t0) / (t1 - t0)
    if kind == "period":
        mean = sum(s) / len(s)
        up = upward_crossings(ts, [v - mean for v in s])
        return (up[-1] - up[0]) / (len(up) - 1) if len(up) >= 3 else math.nan
    if kind == "first-crossing":
        for i in range(1, len(s)):
            if (s[i - 1] < 0 <= s[i]) or (s[i - 1] > 0 >= s[i]):
                return ts[i - 1] + (ts[i] - ts[i - 1]) * -s[i - 1] / (s[i] - s[i - 1])
        return math.nan
    return math.nan


def run_generic(settings):
    bp = settings["blueprint"]
    values = {k: settings[k] for k in bp["params"]}
    ts, _, series = run(bp, values)
    answers = {k: measure(values, ts, series, a) for k, a in bp.get("assessments", {}).items() if a and a.get("closedForm")}
    named = {f'{o["label"]} ({o["unit"]})' if o["unit"] else o["label"]: series[k] for k, o in bp["observables"].items()}
    return {"t": ts, "series": named, "answers": answers}


RUNNERS = {"sim-generic": run_generic}
