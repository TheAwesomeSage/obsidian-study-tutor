"""Physics scenes: the same models as the plugin's physics kit.

Each run_* function takes the settings dict and returns
{"t": times, "series": {name: values}, "answers": {assessment: value}}.
"""
import math
from kit import integrate, samples, upward_crossings, rk4

DEG = math.pi / 180
K = 8.9875517923e9


def run_oscillator(s):
    m, k, b = s["mass"], s["k"], s["damping"]
    w0 = math.sqrt(k / m)
    h = min(0.01, 2 * math.pi / max(w0, s["driveFreq"], 1e-9) / 200)
    f = lambda t, y: [y[1], (-k * y[0] - b * y[1] + s["driveAmp"] * math.sin(s["driveFreq"] * t)) / m]
    t, ys = integrate(f, [s["x0"], 0], s["duration"], h, samples(s["duration"], h))
    x = [y[0] for y in ys]
    v = [y[1] for y in ys]
    energy = [0.5 * m * vi * vi + 0.5 * k * xi * xi for xi, vi in zip(x, v)]
    return {"t": t, "series": {"position (m)": x, "velocity (m/s)": v, "energy (J)": energy},
            "answers": {"period": 2 * math.pi * math.sqrt(m / k), "natural-frequency": w0}}


def pendulum_run(s, duration):
    w = math.sqrt(s["gravity"] / s["length"])
    h = min(0.005, 2 * math.pi / w / 400)
    f = lambda t, y: [y[1], -(s["gravity"] / s["length"]) * math.sin(y[0]) - s["damping"] * y[1]]
    return integrate(f, [s["angle0"] * DEG, 0], duration, h, samples(duration, h))


def pendulum_period(s):
    small = 2 * math.pi * math.sqrt(s["length"] / s["gravity"])
    t, ys = pendulum_run(s, small * 6)
    up = upward_crossings(t, [y[0] for y in ys])
    return up[1] - up[0] if len(up) >= 2 else float("nan")


def run_pendulum(s):
    t, ys = pendulum_run(s, s["duration"])
    L, g, m = s["length"], s["gravity"], s["mass"]
    th = [y[0] for y in ys]
    om = [y[1] for y in ys]
    energy = [0.5 * m * (L * o) ** 2 + m * g * L * (1 - math.cos(a)) for a, o in zip(th, om)]
    return {"t": t, "series": {"angle (deg)": [a / DEG for a in th], "angular velocity (rad/s)": om, "energy (J)": energy},
            "answers": {"period": pendulum_period(s)}}


def collision_result(s):
    M = s["m1"] + s["m2"]
    p = s["m1"] * s["u1"] + s["m2"] * s["u2"]
    e = s["restitution"]
    return (p + s["m2"] * e * (s["u2"] - s["u1"])) / M, (p + s["m1"] * e * (s["u1"] - s["u2"])) / M


def run_collisions(s):
    v1, v2 = collision_result(s)
    closing = s["u1"] - s["u2"]
    tc = 4 / closing if closing > 0 else float("inf")
    duration = min(tc * 2.2, 30) if math.isfinite(tc) else 4
    t = [duration * i / 300 for i in range(301)]
    va = [s["u1"] if ti < tc else v1 for ti in t]
    vb = [s["u2"] if ti < tc else v2 for ti in t]
    return {"t": t, "series": {"velocity A (m/s)": va, "velocity B (m/s)": vb,
                               "total momentum (kg m/s)": [s["m1"] * a + s["m2"] * b for a, b in zip(va, vb)],
                               "kinetic energy (J)": [0.5 * s["m1"] * a * a + 0.5 * s["m2"] * b * b for a, b in zip(va, vb)]},
            "answers": {"v1-after": v1, "v2-after": v2}}


def orbit_period(s):
    inv = 2 / s["r0"] - s["v0"] ** 2 / s["gm"]
    return 2 * math.pi * math.sqrt((1 / inv) ** 3 / s["gm"]) if inv > 0 else float("inf")


def run_orbit(s):
    gm, r0 = s["gm"], s["r0"]
    h = 2 * math.pi * math.sqrt(r0 ** 3 / gm) / 4000

    def f(t, y):
        r3 = math.hypot(y[0], y[1]) ** 3
        return [y[2], y[3], -gm * y[0] / r3, -gm * y[1] / r3]

    stop = lambda t, y: math.hypot(y[0], y[1]) < r0 * 0.02 or math.hypot(y[0], y[1]) > r0 * 60
    t, ys = integrate(f, [r0, 0, 0, s["v0"]], s["duration"], h, samples(s["duration"], h), stop)
    r = [math.hypot(y[0], y[1]) for y in ys]
    v = [math.hypot(y[2], y[3]) for y in ys]
    return {"t": t, "series": {"distance (u)": r, "speed (u/s)": v, "energy per unit mass": [0.5 * vi * vi - gm / ri for vi, ri in zip(v, r)]},
            "answers": {"period": orbit_period(s), "escape-speed": math.sqrt(2 * gm / r0)}}


def drag_run(s):
    th = s["angle"] * DEG
    flight = 2 * s["speed"] * math.sin(th) / s["gravity"]
    h = flight / 2000

    def f(t, y):
        sp = math.hypot(y[2], y[3])
        return [y[2], y[3], -s["drag"] * sp * y[2], -s["gravity"] - s["drag"] * sp * y[3]]

    t, ys = integrate(f, [0, 0, s["speed"] * math.cos(th), s["speed"] * math.sin(th)], flight * 1.05, h, 1, lambda t, y: t > h and y[1] < 0)
    n = len(ys) - 1
    if n > 0 and ys[n][1] < 0:
        a, b = ys[n - 1], ys[n]
        k = a[1] / (a[1] - b[1])
        ys[n] = [ai + k * (bi - ai) for ai, bi in zip(a, b)]
        ys[n][1] = 0.0
        t[n] = t[n - 1] + k * (t[n] - t[n - 1])
    return t, ys


def run_projectile_drag(s):
    t, ys = drag_run(s)
    speed = [math.hypot(y[2], y[3]) for y in ys]
    return {"t": t, "series": {"height (m)": [y[1] for y in ys], "speed (m/s)": speed, "range so far (m)": [y[0] for y in ys]},
            "answers": {"range-no-drag": s["speed"] ** 2 * math.sin(2 * s["angle"] * DEG) / s["gravity"],
                        "terminal-speed": math.sqrt(s["gravity"] / s["drag"]) if s["drag"] > 0 else float("inf"),
                        "range-with-drag": ys[-1][0]}}


def run_rc_circuit(s):
    tau = s["resistance"] * 1e3 * s["capacitance"] * 1e-6
    T = 5 * tau
    charge = s["mode"] == "charge"
    E = s["emf"]
    t, ys = integrate(lambda t, y: [(E - y[0]) / tau if charge else -y[0] / tau], [0.0 if charge else E], T, T / 300 / 4, 4)
    vc = [y[0] for y in ys]
    vr = [E - v if charge else v for v in vc]
    return {"t": t, "series": {"capacitor voltage (V)": vc, "resistor voltage (V)": vr, "current (mA)": [v / (s["resistance"] * 1e3) * 1e3 for v in vr]},
            "answers": {"time-constant": tau, "voltage-at-tau": E * (1 - math.exp(-1)) if charge else E * math.exp(-1)}}


def wave_at(s, x, t):
    k = 2 * math.pi / s["wavelength"]
    w = 2 * math.pi * s["frequency"]
    y1 = s["amplitude1"] * math.sin(k * x - w * t)
    y2 = s["amplitude2"] * math.sin((k * x - w * t if s["direction2"] == "same" else k * x + w * t) + s["phase"] * DEG)
    return y1, y2


def run_waves(s):
    T = 3 / s["frequency"]
    t = [T * i / 240 for i in range(241)]
    both = [wave_at(s, s["probe"], ti) for ti in t]
    return {"t": t, "series": {"displacement at probe (m)": [a + b for a, b in both], "wave 1 (m)": [a for a, _ in both], "wave 2 (m)": [b for _, b in both]},
            "answers": {"wave-speed": s["wavelength"] * s["frequency"], "node-spacing": s["wavelength"] / 2}}


def field_at(s, x, y):
    ex = ey = 0.0
    for q, cx in ((s["q1"], -s["separation"] / 2), (s["q2"], s["separation"] / 2)):
        dx, dy = x - cx, y
        d = math.hypot(dx, dy)
        ex += K * q * 1e-6 * dx / d ** 3
        ey += K * q * 1e-6 * dy / d ** 3
    return ex, ey


def run_charges(s):
    d = s["separation"]
    qm = 1e-6 / 1e-3

    def f(t, y):
        ex, ey = field_at(s, y[0], y[1])
        return [y[2], y[3], qm * ex, qm * ey]

    stop = lambda t, y: math.hypot(y[0] + d / 2, y[1]) < d * 0.06 or math.hypot(y[0] - d / 2, y[1]) < d * 0.06 or math.hypot(y[0], y[1]) > d * 4
    t, ys = integrate(f, [0, s["startY"], 0, 0], s["duration"], s["duration"] / 4000, 10, stop)
    return {"t": t, "series": {"test charge speed (m/s)": [math.hypot(y[2], y[3]) for y in ys], "field strength there (N/C)": [math.hypot(*field_at(s, y[0], y[1])) for y in ys]},
            "answers": {"force-between": K * abs(s["q1"] * s["q2"]) * 1e-12 / d ** 2, "field-at-midpoint": math.hypot(*field_at(s, 0, 0))}}


def run_incline(s):
    th = s["angle"] * DEG
    slides = math.tan(th) > s["muStatic"]
    a = s["gravity"] * (math.sin(th) - s["muKinetic"] * math.cos(th)) if slides else 0.0
    a = max(0.0, a)
    T = math.sqrt(2 * s["length"] / a) if a > 0 else 3
    t = [T * i / 200 for i in range(201)]
    d = [min(s["length"], 0.5 * a * ti * ti) for ti in t]
    return {"t": t, "series": {"distance down the slope (m)": d, "speed (m/s)": [a * ti for ti in t]},
            "answers": {"acceleration": a}}


RUNNERS = {
    "sim-oscillator": run_oscillator, "sim-pendulum": run_pendulum, "sim-collisions": run_collisions,
    "sim-orbit": run_orbit, "sim-projectile-drag": run_projectile_drag, "sim-rc-circuit": run_rc_circuit,
    "sim-waves": run_waves, "sim-charges": run_charges, "sim-incline": run_incline,
}
