// The assistant: a small pixel creature in the bottom-right corner of the Study Tutor view, with an
// oval ask bar under it. It replaces Home's "Ask anything" box. Resting, it only pokes its head
// up from the bottom edge; hovering on the head (or focusing it) brings it out with the bar.
//
// What it does with a message is decided in code, with no model call: a request to set up a
// subject opens New topic filled in (nothing is compiled until the learner presses Compile), and
// anything else is a free question, answered as Ask anything answered it (engine-ask.ts: one call,
// the conversation trimmed to fit, skills/ask.md as the prompt) in a free chat on the study screen,
// which can then be made into a course. Asking while a topic question is open counts as help on it.

import { Notice, setIcon } from "obsidian";

/** The pixel creature, row by row: B body, L light body, W eye, K pupil, M mouth, . empty. An original design. */
export const CREATURE = [
  "..B......B..",
  "..BB....BB..",
  "..BBBBBBBB..",
  ".BBBBBBBBBB.",
  "BBWWWBBWWWBB",
  "BBWKWBBWKWBB",
  "BBWWWBBWWWBB",
  "BLBBBMMBBBLB",
  "BBBBBBBBBBBB",
  ".BBBBBBBBBB.",
  "..BB....BB..",
];

const COLOURS: Record<string, string> = { B: "#1e90d6", L: "#5fb7ee", W: "#ffffff", K: "#1a1a1a", M: "#0b5f96" };

/** The creature as an SVG, one square per pixel, scaled crisply. */
export function creatureSvg(px = 4): string {
  const rects: string[] = [];
  CREATURE.forEach((row, y) => [...row].forEach((c, x) => {
    if (COLOURS[c]) rects.push(`<rect x="${x}" y="${y}" width="1.02" height="1.02" fill="${COLOURS[c]}"${c === "K" ? ' class="st-assistant-pupil"' : ""}/>`);
  }));
  const w = CREATURE[0].length, h = CREATURE.length;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w * px}" height="${h * px}" shape-rendering="crispEdges" aria-hidden="true">${rects.join("")}</svg>`;
}

/** What the bar says while it waits, starting with a greeting for the time of day. */
export function assistantPhrases(now: Date = new Date()): string[] {
  const h = now.getHours();
  const greeting = h < 5 ? "Working late?" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
  return [greeting, "Ask me anything", "Set up a new subject?", "Stuck on a question?", "What are we revising today?"];
}

/**
 * What a message asks for, decided by its wording alone. "setup" asks for a course on something
 * ("set up a course on graph theory", "make a topic from my notes"): the subject is what follows.
 */
export function assistantIntent(text: string): { kind: "setup"; subject: string } | { kind: "ask" } {
  const t = text.trim();
  const m = /^(?:(?:please|can you|could you|help me)\s+)?(?:set\s*up|make|create|start|build|compile|add)\s+(?:me\s+)?(?:a\s+|an\s+|the\s+|my\s+)?(?:new\s+)?(?:course|topic|subject|revision course|quick course)\b(?:\s+(?:on|for|about|in|from))?\s*(.*)$/i.exec(t)
    ?? /^(?:(?:please|can you|could you)\s+)?(?:set\s*up|start)\s+(?!a\b|an\b|the\b)(.+?)\s+(?:as\s+a\s+)?(?:course|topic|subject)\s*[.!?]?$/i.exec(t);
  if (!m) return { kind: "ask" };
  return { kind: "setup", subject: m[1].replace(/[.!?]+$/, "").trim() };
}

/** What the assistant needs from the view. Kept narrow, so it can be tested without Obsidian. */
export interface AssistantHost {
  /** Where to dock: the view's container, which does not scroll. */
  dock: HTMLElement;
  /** An image of the learner's choosing (a vault resource URL), or "" for the built-in creature. */
  image(): string;
  enabled(): boolean;
  busy(): boolean;
  /** Asks a free question in its own chat, with where the learner is; false when it was not sent. */
  ask(text: string, context: string): Promise<boolean>;
  /** Where the learner is (course, concept, open question), and why help is closed, if it is. */
  where(): { context: string; closed: string };
  /** Opens New topic with these filled in. Nothing is compiled until the learner presses Compile. */
  setup(seed: { title: string; goal: string; fromAsk?: string }): void;
  /** Records that the learner asked for help while a topic question was open. */
  noteHelp(): Promise<void>;
  render(el: HTMLElement, markdown: string): void;
}

export class Assistant {
  readonly el: HTMLElement;
  private bar!: HTMLInputElement;
  private bubble!: HTMLElement;
  private figure!: HTMLElement;
  private hideTimer: number | null = null;
  private phraseTimer: number | null = null;
  private phrase = 0;
  private working = false;

  constructor(private host: AssistantHost) {
    host.dock.addClass("st-assistant-host");
    this.el = host.dock.createDiv({ cls: "st-assistant is-peeking", attr: { "aria-label": "Study assistant" } });
    this.build();
  }

  private build(): void {
    const el = this.el;
    this.bubble = el.createDiv({ cls: "st-assistant-bubble", attr: { "aria-live": "polite" } });
    this.bubble.style.display = "none";
    this.figure = el.createDiv({ cls: "st-assistant-figure", attr: { role: "button", tabindex: "0", "aria-label": "Open the assistant" } });
    this.drawFigure();
    const form = el.createDiv({ cls: "st-assistant-bar" });
    this.bar = form.createEl("input", { cls: "st-assistant-input", attr: { type: "text", "aria-label": "Ask the assistant", spellcheck: "true" } });
    const go = form.createEl("button", { cls: "st-assistant-go clickable-icon", attr: { "aria-label": "Ask" } });
    setIcon(go, "search");
    go.onclick = () => void this.submit();
    this.bar.onkeydown = (e) => {
      if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); void this.submit(); }
      if (e.key === "Escape") { this.bar.blur(); this.close(true); }
    };
    this.bar.onfocus = () => this.open();
    this.bar.onblur = () => this.scheduleClose();
    this.figure.onmouseenter = () => this.open();
    this.figure.onfocus = () => this.open();
    this.figure.onclick = () => { this.open(); this.bar.focus(); };
    this.figure.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); this.open(); this.bar.focus(); } };
    el.onmouseenter = () => { if (!el.hasClass("is-peeking")) this.cancelClose(); };
    el.onmouseleave = () => this.scheduleClose();
    this.sync();
  }

  /** Redraws the figure: the learner's image if one is set, otherwise the creature. */
  drawFigure(): void {
    this.figure.empty();
    const src = this.host.image();
    if (src) this.figure.createEl("img", { cls: "st-assistant-img", attr: { src, alt: "" } });
    else this.figure.innerHTML = creatureSvg(5);
  }

  /** Shows or hides the whole assistant to match the setting. */
  sync(): void {
    this.el.toggle(this.host.enabled());
  }

  get isOpen(): boolean {
    return !this.el.hasClass("is-peeking");
  }

  open(): void {
    this.cancelClose();
    if (this.isOpen) return;
    this.el.removeClass("is-peeking");
    this.figure.setAttribute("aria-label", "Assistant");
    this.phrase = 0;
    this.showPhrase();
    this.phraseTimer = window.setInterval(() => this.showPhrase(), 3500);
  }

  /** Back to peeking, unless something is still in use (typed text, a reply being written, the bar focused). */
  close(force = false): void {
    this.cancelClose();
    if (!force && (this.working || this.bar.value.trim() || document.activeElement === this.bar)) return;
    if (this.phraseTimer !== null) window.clearInterval(this.phraseTimer);
    this.phraseTimer = null;
    this.bubble.style.display = "none";
    this.el.addClass("is-peeking");
    this.figure.setAttribute("aria-label", "Open the assistant");
  }

  private scheduleClose(): void {
    this.cancelClose();
    // A reply is left up long enough to read; an empty bar goes back quickly.
    this.hideTimer = window.setTimeout(() => this.close(), this.bubble.style.display !== "none" ? 8000 : 1500);
  }

  private cancelClose(): void {
    if (this.hideTimer !== null) window.clearTimeout(this.hideTimer);
    this.hideTimer = null;
  }

  private showPhrase(): void {
    const all = assistantPhrases();
    this.bar.placeholder = all[this.phrase % all.length];
    this.phrase++;
  }

  private say(markdown: string, actions: { label: string; run: () => void }[] = []): void {
    this.bubble.empty();
    this.bubble.style.display = "";
    const close = this.bubble.createEl("button", { cls: "st-assistant-close clickable-icon", attr: { "aria-label": "Close" } });
    setIcon(close, "x");
    close.onclick = () => { this.bubble.style.display = "none"; this.scheduleClose(); };
    const body = this.bubble.createDiv({ cls: "st-assistant-reply" });
    this.host.render(body, markdown);
    if (actions.length) {
      const row = this.bubble.createDiv({ cls: "st-assistant-actions" });
      for (const a of actions) row.createEl("button", { text: a.label }).onclick = a.run;
    }
  }

  /** Sends what is in the bar. Returns what was done, for tests. */
  async submit(): Promise<"empty" | "busy" | "setup" | "asked" | "failed" | "closed"> {
    const text = this.bar.value.trim();
    if (!text) { this.bar.focus(); return "empty"; }
    if (this.working) return "busy";
    const intent = assistantIntent(text);
    if (intent.kind === "setup") {
      this.bar.value = "";
      const title = intent.subject ? intent.subject.replace(/^(?:my\s+)?notes?\s+(?:on|about)\s+/i, "").slice(0, 80) : "";
      this.host.setup({ title, goal: "" });
      this.say(title ? `Setting up **${title}**: check the details and press **Compile** when you are ready. Nothing is spent until then.` : "Choose what to teach from and press **Compile** when you are ready. Nothing is spent until then.");
      return "setup";
    }
    if (this.host.busy()) {
      // The question stays in the bar, as it stayed in the old Ask box.
      new Notice("Wait for the current reply, or stop it, before asking another question.");
      return "busy";
    }
    const where = this.host.where();
    if (where.closed) {
      this.say(where.closed);
      return "closed";
    }
    this.working = true;
    this.el.addClass("is-working");
    try {
      await this.host.noteHelp().catch(() => undefined);
      if (!(await this.host.ask(text, where.context))) return "busy";
      this.bar.value = "";
      this.bar.blur();
      this.close(true);
      return "asked";
    } catch (e) {
      this.say(`That did not work: ${(e as Error).message}`);
      return "failed";
    } finally {
      this.working = false;
      this.el.removeClass("is-working");
    }
  }

  destroy(): void {
    this.cancelClose();
    if (this.phraseTimer !== null) window.clearInterval(this.phraseTimer);
    this.el.remove();
  }
}
