"""Shared numerical tools: the same integrators and timing the plugin uses.

Pure Python with no dependencies, so the numbers can be checked anywhere.
"""
import math


def rk4(f, t, y, h):
    k1 = f(t, y)
    k2 = f(t + h / 2, [v + h / 2 * k for v, k in zip(y, k1)])
    k3 = f(t + h / 2, [v + h / 2 * k for v, k in zip(y, k2)])
    k4 = f(t + h, [v + h * k for v, k in zip(y, k3)])
    return [v + h / 6 * (a + 2 * b + 2 * c + d) for v, a, b, c, d in zip(y, k1, k2, k3, k4)]


def integrate(f, y0, duration, h, every=1, stop=None):
    """Steps from t = 0 to duration, keeping every `every`th state and the last one.

    `stop(t, y)` ends the run early when it returns True.
    """
    ts, ys = [0.0], [list(y0)]
    y, t, i = list(y0), 0.0, 0
    steps = math.ceil(duration / h - 1e-9)
    while i < steps:
        dt = min(h, duration - t)
        y = rk4(f, t, y, dt)
        t += dt
        i += 1
        if stop is not None and stop(t, y):
            ts.append(t)
            ys.append(list(y))
            break
        if i % every == 0 or i == steps:
            ts.append(t)
            ys.append(list(y))
    return ts, ys


def samples(duration, h):
    """How many steps to skip between kept samples, so runs stay about 400 samples long."""
    return max(1, math.floor(duration / h / 400 + 0.5))


def upward_crossings(t, s):
    """Times where the signal s crosses zero going upwards, linearly interpolated."""
    out = []
    for i in range(1, len(s)):
        if s[i - 1] < 0 <= s[i]:
            out.append(t[i - 1] + (t[i] - t[i - 1]) * -s[i - 1] / (s[i] - s[i - 1]))
    return out
