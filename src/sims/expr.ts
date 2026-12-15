// A small arithmetic language for generated simulations. A model writes formulas as text; this
// file parses them into a tree of numbers, names, operators and a fixed list of maths functions,
// and evaluates that tree. Nothing is ever handed to eval, Function or any other code runner, and
// a formula can name only the variables it is given. Pure, no DOM.

export type Expr =
  | { k: "num"; v: number }
  | { k: "var"; name: string }
  | { k: "neg"; a: Expr }
  | { k: "op"; op: "+" | "-" | "*" | "/" | "^"; a: Expr; b: Expr }
  | { k: "call"; fn: string; args: Expr[] };

/** The functions a formula may call, with how many arguments each takes. */
export const FUNCTIONS: Record<string, { n: number; f: (...a: number[]) => number }> = {
  sin: { n: 1, f: Math.sin }, cos: { n: 1, f: Math.cos }, tan: { n: 1, f: Math.tan },
  asin: { n: 1, f: Math.asin }, acos: { n: 1, f: Math.acos }, atan: { n: 1, f: Math.atan }, atan2: { n: 2, f: Math.atan2 },
  sinh: { n: 1, f: Math.sinh }, cosh: { n: 1, f: Math.cosh }, tanh: { n: 1, f: Math.tanh },
  exp: { n: 1, f: Math.exp }, log: { n: 1, f: Math.log }, log10: { n: 1, f: Math.log10 }, sqrt: { n: 1, f: Math.sqrt },
  abs: { n: 1, f: Math.abs }, min: { n: 2, f: Math.min }, max: { n: 2, f: Math.max }, pow: { n: 2, f: Math.pow }, hypot: { n: 2, f: Math.hypot },
  floor: { n: 1, f: Math.floor }, ceil: { n: 1, f: Math.ceil }, sign: { n: 1, f: Math.sign },
  /** 1 when x ≥ 0, else 0: switches a term on or off. */
  step: { n: 1, f: (x) => (x >= 0 ? 1 : 0) },
  clamp: { n: 3, f: (x, lo, hi) => Math.min(hi, Math.max(lo, x)) },
};
export const CONSTANTS: Record<string, number> = { pi: Math.PI, e: Math.E };
/** Names a formula's own variables may not take. */
export const RESERVED = new Set(["constructor", "prototype", "__proto__", "toString", "valueOf", "hasOwnProperty", ...Object.keys(FUNCTIONS), ...Object.keys(CONSTANTS), "t", "x"]);
export const MAX_FORMULA = 300;
/** Own keys only: a name such as "constructor" must never reach an object's prototype. */
const own = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);
const MAX_NODES = 200;

/** Parses a formula. Throws with a short reason when it is not one. */
export function parseExpr(src: string): Expr {
  if (typeof src !== "string") throw new Error("a formula must be text");
  if (src.length > MAX_FORMULA) throw new Error(`a formula is longer than ${MAX_FORMULA} characters`);
  const tokens = src.match(/\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?|[A-Za-z_][A-Za-z0-9_]*|\*\*|[-+*/^(),]|\S/g) ?? [];
  let i = 0, nodes = 0;
  const node = <T extends Expr>(e: T): T => {
    if (++nodes > MAX_NODES) throw new Error("the formula is too long");
    return e;
  };
  const peek = () => tokens[i];
  const take = (t?: string) => {
    const got = tokens[i];
    if (t !== undefined && got !== t) throw new Error(got === undefined ? `expected "${t}" at the end` : `expected "${t}" but found "${got}"`);
    i++;
    return got;
  };
  const sum = (): Expr => {
    let a = product();
    while (peek() === "+" || peek() === "-") {
      const op = take() as "+" | "-";
      a = node({ k: "op", op, a, b: product() });
    }
    return a;
  };
  const product = (): Expr => {
    let a = unary();
    while (peek() === "*" || peek() === "/") {
      const op = take() as "*" | "/";
      a = node({ k: "op", op, a, b: unary() });
    }
    return a;
  };
  const unary = (): Expr => {
    if (peek() === "-") { take(); return node({ k: "neg", a: unary() }); }
    if (peek() === "+") { take(); return unary(); }
    return power();
  };
  const power = (): Expr => {
    const a = atom();
    if (peek() === "^" || peek() === "**") { take(); return node({ k: "op", op: "^", a, b: unary() }); }
    return a;
  };
  const atom = (): Expr => {
    const t = take();
    if (t === undefined) throw new Error("the formula ends too soon");
    if (t === "(") { const e = sum(); take(")"); return e; }
    if (/^[\d.]/.test(t)) {
      const v = Number(t);
      if (!Number.isFinite(v)) throw new Error(`"${t}" is not a number`);
      return node({ k: "num", v });
    }
    if (/^[A-Za-z_]/.test(t)) {
      if (peek() === "(") {
        const fn = own(FUNCTIONS, t) ? FUNCTIONS[t] : undefined;
        if (!fn) throw new Error(`"${t}" is not one of the allowed functions`);
        take("(");
        const args: Expr[] = [];
        if (peek() !== ")") { args.push(sum()); while (peek() === ",") { take(); args.push(sum()); } }
        take(")");
        if (args.length !== fn.n) throw new Error(`${t} takes ${fn.n} argument${fn.n === 1 ? "" : "s"}`);
        return node({ k: "call", fn: t, args });
      }
      return node(own(CONSTANTS, t) ? { k: "num", v: CONSTANTS[t] } : { k: "var", name: t });
    }
    throw new Error(`"${t}" cannot appear in a formula`);
  };
  const e = sum();
  if (i < tokens.length) throw new Error(`unexpected "${tokens[i]}"`);
  return e;
}

/** Every variable name a formula uses. */
export function namesIn(e: Expr, out = new Set<string>()): Set<string> {
  if (e.k === "var") out.add(e.name);
  else if (e.k === "neg") namesIn(e.a, out);
  else if (e.k === "op") { namesIn(e.a, out); namesIn(e.b, out); }
  else if (e.k === "call") e.args.forEach((a) => namesIn(a, out));
  return out;
}

export type Env = Record<string, number>;

/** Evaluates a parsed formula. A name missing from `env` is NaN, which the checks then reject. */
export function evalExpr(e: Expr, env: Env): number {
  switch (e.k) {
    case "num": return e.v;
    case "var": return own(env, e.name) ? env[e.name] : NaN;
    case "neg": return -evalExpr(e.a, env);
    case "call": return FUNCTIONS[e.fn].f(...e.args.map((a) => evalExpr(a, env)));
    case "op": {
      const a = evalExpr(e.a, env), b = evalExpr(e.b, env);
      return e.op === "+" ? a + b : e.op === "-" ? a - b : e.op === "*" ? a * b : e.op === "/" ? a / b : Math.pow(a, b);
    }
  }
}

/** Parses once and returns an evaluator. */
export function compile(src: string): (env: Env) => number {
  const e = parseExpr(src);
  return (env) => evalExpr(e, env);
}

/** A parse error, or the names the formula uses that are not in `allowed`. Empty when it is fine. */
export function checkFormula(src: unknown, allowed: Set<string>, where: string): string[] {
  if (typeof src !== "string" || !src.trim()) return [`${where}: a formula is needed`];
  try {
    const bad = [...namesIn(parseExpr(src))].filter((n) => !allowed.has(n));
    return bad.length ? [`${where}: ${bad.map((n) => `"${n}"`).join(", ")} ${bad.length === 1 ? "is" : "are"} not defined here`] : [];
  } catch (err) {
    return [`${where}: ${(err as Error).message}`];
  }
}
