// Drives the real plugin and view code under jsdom with a stubbed "obsidian" module and a
// stubbed model call. It checks the click paths, not the look, and not Obsidian itself.

/* eslint-disable @typescript-eslint/no-explicit-any */
import { test } from "node:test";
import assert from "node:assert/strict";
import { menus, notices } from "./obsidian-stub";
import StudyTutorPlugin, { readSympyBundle } from "../src/main";
import nodefs from "node:fs";
import nodeos from "node:os";
import nodepath from "node:path";
import { createHash } from "node:crypto";
import { parseCompileOutput, parseState } from "../src/formats";
import { MemFS } from "./memfs";
import { FIXTURES } from "../src/visuals/fixtures";
import { dropRemote } from "../src/safemd";
import {attachmentMaterial, chooseAttachment} from "../src/attachments";
import {mountCodeWorkspace} from '../src/codeworkspace';

const COMPILED = `# Linear maps
subject: linear-algebra

## Overview
Linear maps preserve addition and scaling.

## Subskills

### 1. Definition of a linear map
prerequisites: none
- $T(u+v)=T(u)+T(v)$ ([[Linear maps]])

### 2. Kernel and image
prerequisites: 1
relations: contrasts_with 1
- $\\ker T=\\{v : T(v)=0\\}$

=====QUESTIONS=====

### Q1
subskill: 1
type: mcq
question: Which map is linear?
options:
- A. $f(x)=x+1$
- B. $f(x)=3x$
answer: B
explanation: Only $3x$ preserves sums.

### Q2
subskill: 2
type: short
question: What is $\\dim\\ker$ of the identity?
answer: 0
explanation: Only zero maps to zero.

### Q3
subskill: 2
type: open
question: Why is the kernel a subspace?
answer: It is closed under addition and scaling.
explanation: Uses linearity.
`;

const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));
/** Asks a free question the way a learner does: typed into the assistant's bar and sent. */
const askVia = (root: any, text: string) => {
  const input = root.querySelector(".st-assistant-input");
  input.value = text;
  root.querySelector(".st-assistant-go").click();
};
const $ = (root: any, sel: string): any => root.querySelector(sel);
const $$ = (root: any, sel: string): any[] => [...root.querySelectorAll(sel)];
const button = (root: any, text: string): any => {
  const b = $$(root, "button").find((x) => x.textContent.trim().startsWith(text));
  assert.ok(b, `button "${text}" should exist; found: ${$$(root, "button").map((x) => x.textContent.trim() || x.getAttribute("aria-label")).join(" | ")}`);
  return b;
};
const labelled = (root: any, label: string): any => {
  const b = $$(root, "[aria-label]").find((x) => x.getAttribute("aria-label").startsWith(label));
  assert.ok(b, `a control labelled "${label}" should exist`);
  return b;
};
const fire = (el: any, type: string, init: any = {}) => el.dispatchEvent(new (globalThis as any).window.Event(type, { bubbles: true, ...init }));
const session = (o: object) => `<session>${JSON.stringify({ helpGiven: [], nextAction: "next", completedStep: false, ...o })}</session>`;

function makeApp(fs: MemFS, leaves: any[], opened: string[], getPlugin: () => any): any {
  const app: any = {
    vault: { adapter: fs, getMarkdownFiles: () => [], cachedRead: async () => "", getAbstractFileByPath: () => null },
    metadataCache: { resolvedLinks: {}, getFirstLinkpathDest: () => null },
    workspace: {
      onLayoutReady: (cb: () => void) => cb(),
      on: () => ({}),
      getLeavesOfType: () => leaves,
      getActiveFile: () => null,
      revealLeaf: async () => {},
      openLinkText: async (href: string) => {
        opened.push(href);
      },
      getLeaf: () => {
        const leaf: any = { app, view: null, getRoot: () => app.workspace.rootSplit };
        leaf.setViewState = async ({ type }: { type: string }) => {
          leaf.view = getPlugin().viewCreators[type](leaf);
          leaves.push(leaf);
          await leaf.view.onOpen();
        };
        return leaf;
      },
    },
  };
  return app;
}

test("graph layout choices and each layout's coordinates survive plugin reload",async()=>{
  const fs=new MemFS(),leaves:any[]=[],opened:string[]=[];
  let plugin:any=null;
  const app=makeApp(fs,leaves,opened,()=>plugin);
  plugin=new (StudyTutorPlugin as any)(app,{id:"study-tutor"});
  const positions={tree:{a:[0,0],b:[0,85]},connected:{a:[12,34],b:[56,78]}};
  await plugin.saveData({settingsVersion:3,graphLayoutMode:"connected",graphLayout:positions.connected,graphLayouts:positions});
  await plugin.onload();
  assert.equal(plugin.data.graphLayoutMode,"connected");
  assert.deepEqual(plugin.data.graphLayouts,positions);
  assert.deepEqual(plugin.data.graphLayout,positions.connected);
});

test("FSRS is default for fresh and missing settings while explicit scheduler and handoff choices survive", async()=>{
  const cases = [
    {saved:null,id:"fsrs",external:false},
    {saved:{settings:{},settingsVersion:3},id:"fsrs",external:false},
    {saved:{settings:{scheduler:"invalid"},settingsVersion:3},id:"fsrs",external:false},
    {saved:{settings:{scheduler:"sm2",useSpacedRepetition:false},settingsVersion:3},id:"sm2",external:false},
    {saved:{settings:{scheduler:"fsrs",useSpacedRepetition:true,desiredRetention:.85},settingsVersion:3},id:"fsrs",external:true},
  ];
  for (const item of cases) {
    const fs=new MemFS(),leaves:any[]=[],opened:string[]=[];let plugin:any=null;
    const app=makeApp(fs,leaves,opened,()=>plugin);
    app.plugins={enabledPlugins:new Set(["obsidian-spaced-repetition"])};
    plugin=new (StudyTutorPlugin as any)(app,{id:"study-tutor"});
    if(item.saved) await plugin.saveData(item.saved);
    await plugin.onload();
    assert.equal(plugin.opts.scheduler,item.id);
    assert.equal(plugin.schedulerChoice().id,item.id);
    assert.equal(plugin.usesSr(),item.external,"external review is an explicit choice even when its plugin is enabled");
    assert.equal(plugin.schedulerChoice().retention,item.external?.85:.9);
    const out=parseCompileOutput(COMPILED);
    const dir=await plugin.store.saveCompiled({title:"Linear maps",fm:{},topicBody:out.topicBody,questionsBody:out.questionsBody,target:4});
    const state=await plugin.store.loadState(dir,4);
    assert.equal(state.scheduler?.id ?? "sm2",item.id,"new topics use the configured scheduler");
    const tab=plugin.settingTabs[0];tab.display();
    const row=$$(tab.containerEl,".setting-item").find((el:any)=>/^Card scheduler/.test(el.textContent));
    assert.match($(row,'option[value="fsrs"]').textContent,/FSRS-6.*default/);
    assert.equal($(row,'option[value="sm2"]').textContent,"SM-2");
    plugin.onunload();
  }
});

test("home, study, review, topic page and graph work together from the normal entry points", async () => {
  const fs = new MemFS();
  const leaves: any[] = [];
  const opened: string[] = [];
  let plugin: any = null;
  const app = makeApp(fs, leaves, opened, () => plugin);
  plugin = new (StudyTutorPlugin as any)(app, { id: "study-tutor" }) as StudyTutorPlugin;
  await plugin.onload();
  await tick();
  assert.ok(await fs.exists("Tutor/_skills/core.md"), "skills are installed into the vault");
  assert.ok(await fs.exists("Tutor/_skills/policy.md"), "so is the note describing the enforced rules");
  assert.ok(await fs.exists("Tutor/Dashboard.base"));

  // ----- empty vault: home explains what to do, and only that -----
  const view: any = await plugin.activateView();
  assert.ok(view, "the view opens");
  const root = view.contentEl;
  assert.equal(root.getAttribute("data-screen"), "home");
  assert.match(root.textContent, /Start with a topic/);
  assert.equal($$(root, ".st-tile").length, 0, "no study actions are offered before there is anything to study");
  assert.deepEqual($$(root, ".st-nav-tab").map((b: any) => [b.textContent, b.disabled]), [["Home", false], ["Study", true], ["Review", true], ["Graph", false]]);
  view.go("study");
  assert.equal(root.getAttribute("data-screen"), "home", "a screen that needs a topic falls back to home");
  view.go("graph");
  await tick();
  assert.match(root.textContent, /The graph is empty/);

  // ----- a topic appears -----
  const out = parseCompileOutput(COMPILED);
  const dir = await plugin.store.saveCompiled({ title: "Linear maps", fm: { source: "notes", subject: out.subject, kind: "subject" }, topicBody: out.topicBody, questionsBody: out.questionsBody, target: 4 });
  const calls: { system: string; input: string; model: string }[] = [];
  const usage = (n: number) => ({ input: 10, cacheRead: n > 1 ? 3000 : 0, cacheWrite: 1000, output: 50, costUsd: 0.01, calls: 1 });
  const replies = [
    `Is $f(x)=x+1$ linear?\n<state>{"focus":1}</state>\n${session({ pendingQuestion: "Is $f(x)=x+1$ linear?" })}`,
    `Not quite: $f(0)=1$. Why does that matter?\n<attempt>{"skill":1,"result":"incorrect","assisted":false,"transfer":false,"error_type":"conceptual","error":"thinks translation is linear"}</attempt>\n<state>{"levels":{"1":4},"add_misconceptions":["thinks translation is linear"]}</state>\n${session({ pendingQuestion: "Why does $f(0)=1$ matter?" })}`,
  ];
  plugin.engine.call = async (o: any) => {
    calls.push(o);
    return { text: replies[calls.length - 1] ?? "ok", usage: usage(calls.length) };
  };
  plugin.opts.codePlacement = false; // placement has its own tests; here the first turn is the model's
  view.go("home");
  await view.reload();
  // Home suggests exactly what Adaptive study would do first (0.6): one diagnostic question, not a separate ranking.
  assert.match($(root, ".st-next").textContent, /Suggested next.*Diagnosis · Linear maps.*no evidence on Definition of a linear map yet, so one question finds your starting point.*Start: Diagnosis/s);
  assert.equal($(root, ".st-resume"), null, "nothing to resume yet");
  assert.deepEqual($$(root, ".st-tile-label").map((e: any) => e.textContent), ["Adaptive study", "Learn", "Practise", "Review", "Ask about this topic", "Knowledge graph"]);
  assert.match($(root, ".st-topics .st-row-item").textContent, /Linear maps0%.*2 concepts · 0 secured · practised not yet/s);
  assert.match($(root, ".st-recent").textContent, /Sessions you start will be listed here/);
  assert.equal($(root, ".st-topic-select").value, dir);
  // The topic search filters by topic and by concept name, without rebuilding the page.
  const search = $(root, ".st-topics .st-search");
  search.value = "kernel";
  fire(search, "input");
  assert.equal($$(root, ".st-topics .st-row-item").length, 1);
  search.value = "zzz";
  fire(search, "input");
  assert.match($(root, ".st-topics .st-list").textContent, /No topic or concept matches "zzz"/);
  search.value = "";
  fire(search, "input");
  // The time available is a real setting, kept.
  button(root, "10 min").click();
  await tick();
  assert.equal(plugin.opts.minutes, 10);
  button(root, "25 min").click();
  await tick();

  // ----- Adaptive study: start, answer with a confidence, see what was recorded -----
  $$(root, ".st-tile")[0].click();
  await tick(40);
  assert.equal(root.getAttribute("data-screen"), "study");
  assert.match($(root, ".st-tail .st-empty").textContent, /Adaptive · Linear maps/);
  const confOn = () => $(root,".st-conf").classList.contains("is-set")?[$(root,".st-conf-slider").getAttribute("aria-valuetext")]:[];
  const confPick = (label: string) => {const slider=$(root,".st-conf-slider");slider.value=String(["None","Low","Medium","High","Very high"].indexOf(label));fire(slider,"input");};
  assert.equal($$(root,".st-conf-opt").length,0,"confidence labels are no longer separate buttons");
  assert.deepEqual(confOn(), ["Medium"], "new answers default to 50% confidence");
  assert.equal($(root, ".st-conf-slider").step, "1");
  const confSlider = () => $(root, ".st-conf-slider");
  assert.equal(confSlider().type, "range");
  assert.equal(confSlider().getAttribute("aria-valuetext"), "Medium");
  assert.equal(confSlider().hasAttribute("title"), false, "no native confidence tooltip");
  assert.equal(confSlider().hasAttribute("aria-label"), false, "Obsidian must not add a hover tooltip");
  assert.equal($(root, ".st-attach").disabled, false, "the attachment picker works with no active note");
  assert.equal($(root, ".st-conf-label").htmlFor, confSlider().id, "the visible label still names the slider accessibly");
  button(root, "Start session").click();
  await tick(80);
  assert.match($(root, ".st-messages").textContent, /Is \$f\(x\)=x\+1\$ linear\?/);
  assert.ok(!/<state>|<session>|<attempt>/.test(root.textContent), "hidden lines are never shown");
  // The chosen step is one small button in the header; its reasons stay folded away until asked for.
  assert.equal($(root, ".st-why").textContent, "", "no strip of reasoning above the chat by default");
  assert.equal($(root, ".st-why-btn").textContent, "Diagnosis");
  assert.match(calls[0].system, /# Tutor core[\s\S]*# Subject card: linear-algebra[\s\S]*# Topic card[\s\S]*# Mode: Adaptive study guide/);
  assert.match(calls[0].input, /just opened this chat\. Begin\./);
  assert.equal(calls[0].model, "sonnet");
  // The open question is not pinned again above the answer box; help sits beside the box.
  assert.equal(root.querySelector(".st-pending"), null);
  assert.ok($(root, ".st-composer > .st-quick.st-side"), "help buttons sit at the side of the answer box");
  assert.ok($(root, ".st-composer > .st-side.is-right .st-send"), "Send sits at the other side");
  assert.deepEqual($$(root, ".st-quick .st-btn").map((b: any) => [b.textContent, b.disabled]), [["Coding coach", false], ["Code walkthrough", false], ["Hint", false], ["Explain", false], ["Skip", false], ["Visual", false]]);
  // The reasoning behind the action is one click away.
  $(root, ".st-why-btn").click();
  assert.equal($(root, ".st-why-btn").getAttribute("aria-expanded"), "true");
  assert.match($(root, ".st-why-detail").textContent, /^Diagnosis: Chosen because other concepts rest on it\. There is no evidence on Definition of a linear map yet[\s\S]*Policy version 5\./);
  $(root, ".st-why-btn").click();
  assert.equal(root.querySelector(".st-why-detail"), null);

  // Confidence: dragging selects a stop; Clear and Delete unset it; arrows move it.
  assert.equal(confSlider().disabled, false);
  confSlider().value = "1";
  fire(confSlider(), "input");
  assert.deepEqual(confOn(), ["Low"], "dragging the slider selects a confidence stop");
  confPick("High");
  assert.equal(confSlider().value, "3", "clicking a label also moves the slider");
  assert.deepEqual(confOn(), ["High"]);
  assert.ok($(root, ".st-conf").classList.contains("is-set"));
  confSlider().dispatchEvent(new (globalThis as any).window.KeyboardEvent("keydown",{key:"Delete",bubbles:true}));
  assert.deepEqual(confOn(), [], "Delete unsets the value without a separate button");
  confPick("Medium");
  confSlider().dispatchEvent(new (globalThis as any).window.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  assert.deepEqual(confOn(), ["High"], "arrow keys move between points");
  confSlider().dispatchEvent(new (globalThis as any).window.KeyboardEvent("keydown", { key: "Delete", bubbles: true }));
  assert.deepEqual(confOn(), []);
  assert.ok(!$(root, ".st-conf").classList.contains("is-set"));
  confSlider().value = "4";
  fire(confSlider(), "input");

  // A draft survives leaving the screen and coming back; so does the confidence.
  const input = () => $(root, ".st-composer textarea");
  input().value = "Yes, it is li";
  fire(input(), "input");
  button(root, "Home").click();
  await tick();
  assert.equal(root.getAttribute("data-screen"), "home");
  assert.match($(root, ".st-resume").textContent, /Pick up where you left offLinear mapsAdaptiveDiagnosis.*Is \$f\(x\)=x\+1\$ linear\?/s, "the unfinished session is first on the home screen, with where it was left");
  assert.match($(root, ".st-recent .st-row-item").textContent, /Adaptive · Linear maps.*Unfinished/s);
  button(root, "Resume session").click();
  await tick(40);
  assert.equal(root.getAttribute("data-screen"), "study");
  assert.equal(input().value, "Yes, it is li");
  assert.deepEqual(confOn(), ["Very high"]);
  assert.equal(confSlider().value, "4", "the dragged value survives leaving and resuming chat");
  assert.equal($$(root, ".st-msg").length, 1);

  // A failed send keeps the message, the confidence and the open question.
  plugin.engine.call = async () => {
    throw new Error("usage limit reached");
  };
  input().value = "Yes, it is linear.";
  button(root, "Send").click();
  await tick(80);
  assert.match($(root, ".st-notice.is-error").textContent, /That did not go through.*usage limit reached Your message was saved/s);
  const chats = await plugin.store.listChats(dir);
  assert.equal(chats.length, 1);
  assert.match(await fs.read(chats[0]), /%%msg:you%%\n###### You\nYes, it is linear\./);
  assert.deepEqual(confOn(), ["Very high"], "the confidence is kept for the retry");
  assert.match($(root, ".st-messages").textContent, /Is \$f\(x\)=x\+1\$ linear\?/);

  // Retry: the same answer is marked, with the confidence given before feedback.
  plugin.engine.call = async (o: any) => {
    calls.push(o);
    return { text: replies[calls.length - 1] ?? "ok", usage: usage(calls.length) };
  };
  button(root, "Retry").click();
  await tick(80);
  assert.equal($$(root, ".st-msg").length, 3);
  assert.match(calls[1].input, /LEARNER: Yes, it is linear\.[\s\S]*Reply to the learner's last message\.[\s\S]*Instructional action: check\./);
  assert.equal(calls[1].system, calls[0].system, "the stable part of the prompt is byte-identical between turns");
  assert.match($(root, ".st-feedback").textContent, /Marked incorrectgraded by the model, unverified · your confidence: very high/);
  assert.match($(root, ".st-feedback-more").textContent, /How this was checkedBasis: one model judgement, not independently checked\.This counts as unaided evidence\.thinks translation is linear/);
  assert.deepEqual(confOn(), ["Medium"], "confidence resets to 50% for the next answer");
  assert.equal(confSlider().getAttribute("aria-valuetext"), "Medium", "the slider also resets after marking");
  const state1 = parseState(await fs.read(`${dir}/state.md`));
  assert.equal(state1.levels[1], 1, "a first wrong answer places the concept at 1; the model's proposed level 4 is ignored");
  assert.deepEqual(state1.misconceptions, ["thinks translation is linear"]);
  const evidence = await fs.read(`${dir}/evidence.md`);
  assert.match(evidence, /"result":"incorrect","errorType":"conceptual".*"confidence":1/);
  // Diagnostics are there, tucked away, with measured cache use.
  assert.match($(root, ".st-diag").textContent, /DetailsLast turn: 4\.0k tokens in \(3\.0k read from cache, 1\.0k written to cache, 10 uncached\) · 50 out · 1 call\.Measured cache share of input this turn: 75%\./);
  assert.equal($(root, ".st-diag").hasAttribute("open"), false);

  // Disputing the mark sets it aside and tells the tutor to look again.
  button(root, "Dispute this mark").click();
  await tick(60);
  assert.match($(root, ".st-feedback").textContent, /Mark set aside.*The tutor will look at your answer again on your next message\./s);
  assert.match(await fs.read(`${dir}/evidence.md`), /"verification":"disputed"/);
  assert.equal(parseState(await fs.read(`${dir}/state.md`)).levels[1], null, "the level change the disputed mark caused is undone");

  // Switching mode keeps the chat and its open question, and changes only the mode's instructions.
  const modeSel = $(root, ".st-mode-select");
  modeSel.value = "expert";
  fire(modeSel, "change");
  await tick();
  assert.equal($(root, ".st-conf").classList.contains("is-hidden"), true, "asking a question needs no confidence");
  input().value = "What is a kernel?";
  button(root, "Send").click();
  await tick(80);
  assert.match(calls[2].system, /# Mode: Subject expert/);
  assert.match(calls[2].input, /# Disputed grading/);
  assert.match(calls[2].input, /"pendingQuestion":"Why does \$f\(0\)=1\$ matter\?"/, "the open question travelled with the chat into the other mode");

  // A [[note]] the tutor cites opens when clicked.
  plugin.engine.call = async () => ({ text: "See [[Linear maps]] for the definition.", usage: usage(1) });
  input().value = "Where is that in my notes?";
  button(root, "Send").click();
  await tick(80);
  const link = $(root, ".st-messages a.internal-link");
  assert.ok(link, "the cited note is rendered as a link");
  link.dispatchEvent(new (globalThis as any).window.MouseEvent("click", { bubbles: true, cancelable: true }));
  assert.deepEqual(opened, ["Linear maps"]);
  assert.equal(view.children.length, 1, "leaving a screen releases what its markdown created");

  // ----- review: no model calls, and each card says how it was marked -----
  let modelCalls = 0;
  plugin.engine.call = async () => {
    modelCalls++;
    throw new Error("review must not call the model");
  };
  button($(root, ".st-nav"), "Review").click();
  await tick(40);
  assert.equal(root.getAttribute("data-screen"), "review");
  assert.match(root.textContent, /3 leftDefinition of a linear map/);
  $$(root, ".st-option")[1].click(); // option B
  assert.match(root.textContent, /Correct\./);
  assert.match($(root, ".st-answer .st-reveal").textContent, /B\. \$f\(x\)=3x\$/, "the answer shows the whole option, not just its letter");
  button(root, "Next").click();
  await tick(30);
  const short = $(root, ".st-answer textarea");
  short.value = " $0$ ";
  button(root, "Check").click();
  await tick();
  assert.match(root.textContent, /Correct\./);
  button(root, "Next").click();
  await tick(30);
  button(root, "Show answer").click();
  assert.match(root.textContent, /A self-rating schedules the card; it does not count as evidence for a level\./);
  button(root, "Again").click();
  await tick(30);
  assert.match(root.textContent, /1 left/, "a failed card comes back once");
  button(root, "Show answer").click();
  button(root, "Good").click();
  await tick(30);
  assert.match(root.textContent, /Done\. 4 cards reviewed\./);
  assert.equal(modelCalls, 0);
  const state2 = await plugin.store.loadState(dir, 4);
  assert.deepEqual(Object.keys(state2.cards).sort(), ["Q1", "Q2", "Q3"]);
  assert.deepEqual(state2.bank[1], { right: 1, total: 1 });
  assert.deepEqual(state2.bank[2], { right: 1, total: 2 });
  assert.equal(state2.newCount, 3);
  const reviews = state2.attempts.filter((a: any) => a.activity === "review");
  assert.deepEqual(reviews.map((a: any) => [a.questionId, a.grading, a.answerExposed]), [["Q1", "deterministic", false], ["Q2", "deterministic", false], ["Q3", "self", true], ["Q3", "self", true]]);
  assert.deepEqual([state2.levels[1], state2.levels[2]], [2, 2], "answers marked by code are evidence; self-ratings moved nothing");

  // ----- topic page: levels with the evidence behind them -----
  button($(root, ".st-nav"), "Home").click();
  await tick();
  $(root, ".st-topics .st-row-main").click();
  await tick(40);
  assert.equal(root.getAttribute("data-screen"), "topic");
  const rows = $$(root, ".st-table tbody tr");
  assert.equal(rows.length, 2);
  assert.match(rows[0].textContent, /1\. Definition of a linear map.* 21 of 1 unaided correcttoo few unaided answers for an estimateFor level 3: 1 more fully correct answer on different questions\./s);
  assert.match(root.textContent, /thinks translation is linear/);
  button(root, "Export flashcards").click();
  await tick();
  assert.ok(await fs.exists(`${dir}/flashcards.md`));
  // Study a concept straight from its row: it becomes the focus of a new Adaptive chat.
  plugin.engine.call = async (o: any) => (calls.push(o), { text: `Lesson on kernels. Your turn: what is $\\ker$ of the zero map?\n${session({ pendingQuestion: "What is $\\ker$ of the zero map?" })}`, usage: usage(2) });
  labelled(rows[1], "Study Kernel and image").click();
  await tick(60);
  assert.equal(root.getAttribute("data-screen"), "study");
  assert.equal((await plugin.store.loadState(dir, 4)).focus, 2);
  assert.match($(root, ".st-tail .st-empty").textContent, /Adaptive · Linear maps/, "a fresh chat, not the old one");
  assert.equal((await plugin.store.listChats(dir)).length, 2);

  // ----- graph: concepts, relations and the details panel, without a model -----
  modelCalls = 0;
  plugin.engine.call = async () => {
    modelCalls++;
    throw new Error("the graph must not call the model");
  };
  button($(root, ".st-nav"), "Graph").click();
  await tick(60);
  assert.equal(root.getAttribute("data-screen"), "graph");
  assert.ok($(root, "canvas.st-graph-canvas"));
  assert.match($(root, ".st-graph-panel").textContent, /2 concepts across 1 topic\./);
  assert.deepEqual($$(root, ".st-graph-rels .st-toggle").map((b: any) => b.textContent), ["Requires", "Supports", "Applies to", "Contrasts with", "Derived from", "Synoptic connections"]);
  // The map has the room: search, colour, relations and details sit in a sidebar to its right,
  // and the view buttons in a small island over its top-left corner.
  assert.ok($(root, ".st-graph-body > .st-graph-stage > canvas.st-graph-canvas"));
  assert.ok($(root, ".st-graph-body > .st-graph-side .st-graph-bar .st-graph-rels"), "the graph controls are in the sidebar");
  assert.ok($(root, ".st-graph-side .st-graph-panel"), "concept details share the sidebar");
  assert.equal(root.querySelector(".st-graph-heading"), null, "no title bar above the map");
  assert.deepEqual($$(root, ".st-graph-stage > .st-graph-island button").map((b: any) => b.getAttribute("aria-label").split(":")[0]), ["Neighbourhood", "Fit the graph to the view", "Zoom in", "Zoom out", "Lay the graph out again from scratch", "Expand the graph to fill the pane"]);
  assert.equal(labelled(root, "Neighbourhood").disabled, true, "neighbourhood needs a selected concept");
  const colour = labelled(root, "Colour concepts by");
  assert.deepEqual($$(colour, "option").map((o: any) => [o.value, o.disabled]), [["topic", false], ["level", false], ["estimate", true], ["recency", false], ["calibration", true]], "modes without enough data are not offered");
  assert.equal(colour.value, "level", "with a single topic, colouring by topic would paint every concept alike, so level is the default");
  assert.ok(Object.keys(plugin.data.graphLayout).length === 2, "positions are saved so the map stays put");
  // Search lists concepts; choosing one opens its details.
  const find = $(root, ".st-graph-find .st-search");
  find.value = "kern";
  fire(find, "input");
  assert.deepEqual($$(root, ".st-graph-result").map((b: any) => b.textContent), ["Kernel and imageLinear maps"]);
  $(root, ".st-graph-result").click();
  await tick(40);
  const panel = $(root, ".st-graph-panel");
  assert.match(panel.textContent, /Kernel and imageLinear maps.*Level 2 of 4 target.*Suggested next/s);
  assert.match(panel.textContent, /Guided practice\. You can follow Kernel and image, so the next step is practice with help on hand\./);
  assert.match(panel.textContent, /Evidence1 correct unaided/);
  assert.match(panel.querySelector(".st-graph-statistics")!.textContent!, /Unaided1 of 1 correctEstimatenot shown: 1 of 3 unaided answers needed/);
  assert.match(panel.textContent, /Latest answers.*correct.*checked by the plugin/s);
  assert.match(panel.textContent, /Rests onDefinition of a linear maplevel 2 · inferred, not yet reviewed · from topic card/);
  assert.match(panel.textContent, /Other relationscontrasts with Definition of a linear map/);
  // Reviewing a relation is stored in the course graph, not the learner state.
  labelled(panel, "Confirm that Kernel and image requires Definition of a linear map").click();
  await tick(60);
  assert.match(await fs.read(`${dir}/graph.md`), /"type": "requires",\s+"status": "reviewed"/);
  assert.match($(root, ".st-graph-panel").textContent, /reviewed by you/);
  // Priority is a ranking input; it is saved and changes no level.
  const pr = $(root, ".st-graph-panel .st-number");
  pr.value = "3";
  fire(pr, "change");
  await tick(60);
  const state3 = await plugin.store.loadState(dir, 4);
  assert.deepEqual([state3.priorities[2], state3.levels[2]], [3, 2]);
  assert.equal(modelCalls, 0, "nothing in the graph calls the model");
  button($(root, ".st-graph-panel"), "Study this").click();
  await tick(60);
  assert.equal(root.getAttribute("data-screen"), "study");

  // ----- deleting a session: asks first, trashes the chat, keeps the evidence, starts afresh -----
  const doc = root.ownerDocument;
  const doomed = view.chatPath;
  const chatsBefore = await plugin.store.listChats(dir);
  const evidenceBefore = await fs.read(`${dir}/evidence.md`);
  assert.ok(chatsBefore.includes(doomed));
  labelled(root, "Delete this session and start a new one").click();
  await tick();
  assert.match(doc.body.textContent, /The conversation, its earlier parts and its session notes are moved to the trash/);
  [...doc.querySelectorAll("button")].find((b: any) => b.textContent === "Cancel").click();
  await tick(40);
  assert.ok(await fs.exists(doomed), "cancelling deletes nothing");
  labelled(root, "Delete this session and start a new one").click();
  await tick();
  doc.querySelector("button.mod-warning").click();
  await tick(80);
  assert.ok(fs.trashed.includes(doomed), "the chat went to the trash");
  // The new session is named by the minute it starts, so here it may reuse the deleted name.
  assert.ok(view.chatPath, "a new session has started");
  assert.equal((await plugin.store.loadChat(view.chatPath)).messages.length, 0, "and it starts empty");
  assert.equal(root.getAttribute("data-screen"), "study");
  assert.equal($$(root, ".st-msg").length, 0);
  assert.equal(await fs.read(`${dir}/evidence.md`), evidenceBefore, "answers and levels are kept");
  const chatsAfter = await plugin.store.listChats(dir);
  assert.equal(chatsAfter.length, chatsBefore.length, "one deleted, one new");
  // From the home screen, any past session can be deleted too.
  button($(root, ".st-nav"), "Home").click();
  await tick(40);
  const recentRows = $$(root, ".st-recent .st-row-item").length;
  const oldest = chatsAfter[0];
  labelled($$(root, ".st-recent .st-row-item").at(-1), "Delete this").click();
  await tick();
  doc.querySelector("button.mod-warning").click();
  await tick(80);
  assert.equal($$(root, ".st-recent .st-row-item").length, recentRows - 1);
  assert.equal((await plugin.store.listChats(dir)).length, chatsAfter.length - 1);
  assert.ok(fs.trashed.includes(oldest), "the oldest session, last in the list, was deleted");
  assert.equal(await fs.read(`${dir}/evidence.md`), evidenceBefore);

  // ----- the More menu, the new-topic modal and settings -----
  labelled(root, "More tools").click();
  const menu = menus[menus.length - 1];
  assert.deepEqual(menu.items.map((i) => i.title), ["Study Tutor settings", "Topic overview", "Open topic card", "Open question bank", "Open evidence log", "How levels and choices are decided", "Compare policy with logged decisions", "Edit teaching instructions", "Reload from vault"]);
  opened.length = 0;
  menu.items.find((i) => i.title === "Compare policy with logged decisions")!.run();
  await tick(60);
  assert.deepEqual(opened, ["Tutor/_logs/Policy comparison.md"]);
  assert.match(await fs.read("Tutor/_logs/Policy comparison.md"), /# Policy comparison[\s\S]*## Your current weights\n\n\d+ of \d+ logged decisions would be the same\./);
  plugin.openNewTopic();
  assert.ok(notices.every((n) => !/could not/i.test(n)), notices.join(" | "));
  const tab = plugin.settingTabs[0];
  tab.display();
  const item = (re: RegExp) => $$(tab.containerEl, ".setting-item").find((e: any) => re.test(e.textContent));
  assert.ok(item(/Observed errors/), "policy weights are editable");
  const errors = $(item(/Observed errors/), "input");
  errors.value = "2";
  await errors.onchange();
  assert.equal(plugin.opts.weights.errors, 2);
  errors.value = "-1";
  await errors.onchange();
  assert.equal(plugin.opts.weights.errors, 2, "an invalid weight is ignored");
  const sympySetting = () => item(/Compute and check maths with SymPy/);
  // This test vault has no plugin folder, so there is no bundled copy, and the setting says so.
  assert.match(sympySetting().textContent, /The bundled copy was not found[\s\S]*Status: not loaded yet\./);
  assert.equal(plugin.opts.mathCheck, true, "on by default: SymPy ships with the plugin");
  // There are no web workers under jsdom: switching it off and on again must fail quietly, never throw.
  const toggle = $(sympySetting(), "input[type=checkbox]");
  toggle.checked = false;
  await toggle.onchange();
  assert.equal(plugin.opts.mathCheck, false);
  toggle.checked = true;
  await toggle.onchange();
  assert.equal(plugin.opts.mathCheck, true);
  assert.match(sympySetting().textContent, /Status: unavailable: /);
  assert.equal(await plugin.engine.mathEquivalent("1/2", "0.5"), null, "an unavailable checker decides nothing");
  plugin.opts.mathCheck = false;

  // ----- with the Spaced Repetition plugin enabled, review is handed to it -----
  assert.equal(plugin.usesSr(), false, "without that plugin the built-in review is used");
  const ran: string[] = [];
  app.plugins = { enabledPlugins: new Set(["obsidian-spaced-repetition"]) };
  app.commands = { executeCommandById: (id: string) => (ran.push(id), true) };
  assert.equal(plugin.usesSr(), false, "installing Spaced Repetition does not override the built-in FSRS default");
  plugin.opts.useSpacedRepetition = true;
  assert.equal(plugin.usesSr(), true);
  // Pretend that plugin has already reviewed the first card and scheduled it for a past date.
  const note = await fs.read(`${dir}/flashcards.md`);
  fs.files.set(`${dir}/flashcards.md`, note.replace("\n\nWhat is $\\dim", "\n<!--SR:!2020-01-01,3,250-->\n\nWhat is $\\dim"));
  button($(root, ".st-nav"), "Review").click();
  await tick(60);
  assert.match(root.textContent, /Flashcards · Spaced Repetition/);
  assert.deepEqual($$(root, ".st-count-num").map((e: any) => e.textContent), ["1", "2", "3"], "one due, two new, three cards");
  await view.stateChanged();
  assert.match($(root, ".st-nav").textContent, /Review1/, "the due count is on the navigation tab");
  opened.length = 0;
  button(root, "Review this topic").click();
  await tick(450);
  assert.deepEqual(opened, [`${dir}/flashcards.md`]);
  assert.deepEqual(ran, ["obsidian-spaced-repetition:srs-review-flashcards-in-note"]);
  assert.match(await fs.read(`${dir}/flashcards.md`), /<!--SR:!2020-01-01,3,250-->/, "syncing the note keeps the review history");
  plugin.opts.useSpacedRepetition = false;
  assert.equal(plugin.usesSr(), false, "the setting switches back to the built-in review");
});

test("SymPy ships with the plugin: its files are read and checked, and an older install has it switched on once", async () => {
  const base = nodefs.mkdtempSync(nodepath.join(nodeos.tmpdir(), "study-tutor-bundle-"));
  try {
    const pluginDir = ".obsidian/plugins/study-tutor";
    const folder = nodepath.join(base, pluginDir, "pyodide");
    nodefs.mkdirSync(folder, { recursive: true });
    const content: Record<string, string> = { "pyodide.js": "self.loadPyodide = () => {};", "sympy-1.12-py3-none-any.whl": "a wheel" };
    const sha = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");
    for (const [n, c] of Object.entries(content)) nodefs.writeFileSync(nodepath.join(folder, n), c);
    nodefs.writeFileSync(nodepath.join(folder, "bundle.json"), JSON.stringify({ files: Object.fromEntries(Object.entries(content).map(([n, c]) => [n, sha(c)])) }));

    // The files are read whole, as memory the worker can own, and checked against their hashes.
    const files = await readSympyBundle(folder);
    assert.deepEqual(Object.keys(files!).sort(), Object.keys(content).sort());
    assert.equal(Buffer.from(files!["pyodide.js"]).toString(), content["pyodide.js"]);
    assert.ok(files!["pyodide.js"] instanceof ArrayBuffer);
    assert.equal(await readSympyBundle(nodepath.join(base, "no such folder")), null, "no folder: no bundle, not an error");
    const wheel = nodepath.join(folder, "sympy-1.12-py3-none-any.whl");
    nodefs.writeFileSync(wheel, "a damaged wheel");
    await assert.rejects(readSympyBundle(folder), /sympy-1\.12-py3-none-any\.whl is damaged/);
    nodefs.rmSync(wheel);
    await assert.rejects(readSympyBundle(folder), /is missing/);
    nodefs.writeFileSync(wheel, content["sympy-1.12-py3-none-any.whl"]);

    // An install from before SymPy shipped, with it off: switched on once, with a notice.
    const load = async (saved: unknown, adapterBase: string) => {
      const fs = new MemFS();
      let p: any = null;
      const app = makeApp(fs, [], [], () => p);
      (app.vault.adapter as any).getBasePath = () => adapterBase;
      p = new (StudyTutorPlugin as any)(app, { id: "study-tutor", dir: pluginDir });
      if (saved) await p.saveData(saved);
      await p.onload();
      return p;
    };
    notices.length = 0;
    const old = await load({ settings: { mathCheck: false }, settingsVersion: 2 }, base);
    assert.equal(old.opts.mathCheck, true);
    assert.equal(old.sympy.hasBundle(), true);
    assert.equal((await old.loadData()).settingsVersion, 3);
    assert.ok(notices.some((n) => /SymPy now ships with the plugin and runs offline/.test(n)), notices.join(" | "));
    // Turned off again afterwards, it stays off.
    const chosen = await load({ settings: { mathCheck: false }, settingsVersion: 3 }, base);
    assert.equal(chosen.opts.mathCheck, false);
    // Without the bundled copy, an older install is left as it was; nothing would download unasked.
    const bare = await load({ settings: { mathCheck: false }, settingsVersion: 2 }, nodepath.join(base, "elsewhere"));
    assert.equal(bare.opts.mathCheck, false);
    assert.equal(bare.sympy.hasBundle(), false);
    // A fresh install starts with it on.
    assert.equal((await load(null, base)).opts.mathCheck, true);
    for (const p of [old, chosen, bare]) p.onunload();
  } finally {
    nodefs.rmSync(base, { recursive: true, force: true });
  }
});

test("a chat saved by an older version reopens with its question open, and nothing in the vault is lost", async () => {
  const fs = new MemFS();
  const leaves: any[] = [];
  const opened: string[] = [];
  let plugin: any = null;
  const app = makeApp(fs, leaves, opened, () => plugin);
  plugin = new (StudyTutorPlugin as any)(app, { id: "study-tutor" });
  // Settings saved by 0.4.0: no weights, no drafts, no layout.
  plugin.stored = { settings: { root: "Tutor", chatModel: "opus" }, activeTopic: "Tutor/Topics/Linear maps", activeChat: {}, skills: {}, settingsVersion: 2 };
  await plugin.onload();
  await tick();
  assert.equal(plugin.opts.chatModel, "opus", "saved settings are kept");
  assert.equal(plugin.opts.weights.errors, 1.5, "and new ones take their defaults");
  const tab = plugin.settingTabs[0];
  tab.display();
  const field = (label: string, control: string) => {
    const rows = Array.from(tab.containerEl.querySelectorAll(".setting-item")) as HTMLElement[];
    return rows.find(row => row.firstElementChild?.textContent === label)?.querySelector(control) as HTMLInputElement | HTMLSelectElement;
  };
  const change = (control: HTMLInputElement | HTMLSelectElement, value: string) => {
    control.value = value;
    control.dispatchEvent(new control.ownerDocument.defaultView!.Event("change"));
  };
  assert.equal(field("Model provider", "select").value, "claude");
  change(field("Model provider", "select"), "codex");
  await tick();
  assert.equal(field("Chat model", "input").value, "");
  change(field("Chat model", "input"), "gpt-test");
  await tick();
  change(field("Model provider", "select"), "claude");
  await tick();
  assert.equal(field("Chat model", "input").value, "opus");
  assert.equal(plugin.stored.settings.codexChatModel, "gpt-test");
  const out = parseCompileOutput(COMPILED);
  const dir = await plugin.store.saveCompiled({ title: "Linear maps", fm: { subject: "none" }, topicBody: out.topicBody, questionsBody: out.questionsBody, target: 4 });
  // A user-edited teaching file, and a chat with no session record, exactly as 0.4.0 wrote them.
  fs.files.set("Tutor/_skills/mode-teach.md", "# Mode: Teacher\n\nMy own rules.");
  const old = ["---", "tutor: chat", "topic: Linear maps", "mode: tutor", "part: 1", 'previous: ""', 'next: ""', "created: 2026-11-12", "---", "## Summary of earlier parts", "", "None.", "", "## Transcript", "", "%%msg:tutor%%", "###### Tutor", "Question 2 is still open, so here it is again:", "", "```c", "int x = 5;", "```", "", "What does it print, and why?", ""].join("\n");
  fs.dirs.add(`${dir}/chats`);
  fs.files.set(`${dir}/chats/2026-11-12 1701 tutor.md`, old);
  await plugin.store.installSkills(plugin.data.skills);
  assert.equal(await fs.read("Tutor/_skills/mode-teach.md"), "# Mode: Teacher\n\nMy own rules.", "edited teaching instructions are never overwritten");

  const view: any = await plugin.activateView();
  await view.reload();
  const root = view.contentEl;
  assert.match($(root, ".st-resume").textContent, /Linear mapsMaster.*What does it print, and why\?/s, "the old chat is offered for resuming");
  $(root, ".st-recent .st-row-main").click();
  await tick(60);
  assert.equal(root.getAttribute("data-screen"), "study");
  assert.equal($$(root, ".st-msg").length, 1);
  assert.match($(root, ".st-messages").textContent, /What does it print, and why\?/);
  assert.equal($(root, ".st-conf-slider").disabled, false);
  assert.equal(await fs.read(`${dir}/chats/2026-11-12 1701 tutor.md`), old, "opening a chat does not rewrite it");
  // Answering it carries the question into the record, and the transcript keeps every earlier line.
  let seen = "";
  plugin.engine.call = async (o: any) => ((seen = o.input), { text: `Right.\n<attempt>{"skill":1,"result":"correct","assisted":false,"transfer":false,"error_type":"","error":""}</attempt>\n${session({ pendingQuestion: "", completedStep: true })}`, usage: { input: 1, cacheRead: 0, cacheWrite: 0, output: 1, costUsd: 0, calls: 1 } });
  $(root, ".st-composer textarea").value = "5, because x is passed by value";
  button(root, "Send").click();
  await tick(80);
  assert.match(seen, /"pendingQuestion":"What does it print, and why\?"/);
  const saved = await fs.read(`${dir}/chats/2026-11-12 1701 tutor.md`);
  assert.match(saved, /Question 2 is still open[\s\S]*```c\nint x = 5;\n```[\s\S]*5, because x is passed by value[\s\S]*Right\./);
  assert.match($(root, ".st-feedback").textContent, /Marked correct/);
  assert.ok(button(root, "Continue"), "with nothing open, the next step is one click away");

  // A proposed joint problem is reviewed in the graph and opens without rewriting this chat.
  const graph = await plugin.store.loadGraph(dir);
  const [a, b] = graph.concepts;
  const jointQuestion = "Use linearity to show that the kernel is closed under addition.";
  plugin.engine.call = async () => ({ structured: { target: b.id, rationale: "Linearity explains the subspace structure of the kernel.", challenge: jointQuestion }, usage: { input: 1, cacheRead: 0, cacheWrite: 0, output: 1, costUsd: 0, calls: 1 } });
  view.graphFocus = a.id;
  view.go("graph");
  await tick(60);
  button(root, "Suggest a synoptic connection").click();
  await tick(80);
  assert.equal(button(root, "Study connection").disabled, true);
  labelled(root, `Confirm that ${a.name} connects in a synoptic problem`).click();
  await tick(80);
  assert.equal(button(root, "Study connection").disabled, false);
  button(root, "Study connection").click();
  await tick(80);
  assert.equal(root.getAttribute("data-screen"), "study");
  assert.match($(root, ".st-messages").textContent, /Use linearity/);
  assert.notEqual(view.chatPath, `${dir}/chats/2026-11-12 1701 tutor.md`);
  assert.equal(await fs.read(`${dir}/chats/2026-11-12 1701 tutor.md`), saved);
  assert.equal(JSON.parse(String(view.chat.fm.session)).pendingQuestion, jointQuestion);
  plugin.engine.call = async () => ({ text: `Correct.\n<attempt>{"skill":${b.n},"result":"correct","assisted":false,"transfer":true,"error_type":"","error":""}</attempt>\n${session({ pendingQuestion: "", completedStep: true })}`, usage: { input: 1, cacheRead: 0, cacheWrite: 0, output: 1, costUsd: 0, calls: 1 } });
  $(root, ".st-composer textarea").value = "T(u+v) = T(u)+T(v) = 0+0 = 0.";
  button(root, "Send").click();
  await tick(100);
  const jointAttempt = (await plugin.store.loadState(dir, 4)).attempts.at(-1);
  assert.equal(jointAttempt.concept, a.id, "joint practice assesses the selected concept even if a model tags the other one");
  assert.equal(jointAttempt.question, jointQuestion);
});

test("normal study entry mounts the real player, caches configurations and records helped evidence", async () => {
  const fs=new MemFS(), leaves:any[]=[], opened:string[]=[];let plugin:any=null;
  const app=makeApp(fs,leaves,opened,()=>plugin);plugin=new (StudyTutorPlugin as any)(app,{id:"study-tutor"});await plugin.onload();await tick();
  const dir=await plugin.store.saveCompiled({title:"Numeric array indexing",fm:{subject:"computing"},topicBody:"# Numeric array indexing\n\n## Subskills\n\n### 1. Zero-based numeric array indexing\nprerequisites: none\n- Read an element using its zero-based numeric array index.\n\n### 2. Linear search\nprerequisites: 1\n- Compare each numeric array element with a target.",questionsBody:"",target:4});
  let localCalls=0,claudeCalls=0;
  plugin.engine.call=async()=>{claudeCalls++;throw new Error("No paid model in this path");};
  plugin.engine.local={model:"qwen2.5:3b",chatJson:async()=>{localCalls++;return {text:JSON.stringify({fits:true,objective:"Read an element using its zero-based numeric array index",settings:{algorithm:"index",values:[4,7,9],index:1,target:0},assetIds:[],assessmentId:"trace-result",predictionQuestion:"What value does the numeric array contain at index 1?",hint:"Count positions starting with zero.",missingOperation:""}),model:"qwen2.5:3b",doneReason:"stop",timing:{wallMs:1,loadMs:0,promptTokens:1,promptMs:0,evalTokens:1,evalMs:0,totalMs:1}};}};
  const view:any=await plugin.activateView();await view.reload();view.go("graph");await tick(60);view.go("topic");await tick();assert.equal(localCalls,0,"navigation never generates an activity");
  view.go("study");await view.study.send("Show me a simulation of zero-based numeric array indexing.");await tick(80);
  const player=document.querySelector<HTMLElement>(".stv-player")!;assert.ok(player,"production ActivityModal mounts production player");assert.equal(localCalls,1);assert.equal(claudeCalls,0);
  labelled(player,"Your prediction").value="7 because index 1 is the second element";button(player,"Save prediction").click();button(player,"Step").click();button(player,"Step").click();
  assert.match(player.textContent!,/result 7/);
  const reflection=player.querySelector(".stv-reflection")!;(reflection.querySelector("textarea") as HTMLTextAreaElement).value="Zero-based indices put the second value at index one.";(reflection.querySelector("input") as HTMLInputElement).value="7";button(reflection,"Check practice answer").click();await tick(100);
  const state=await plugin.store.loadState(dir,4);assert.equal(state.attempts.length,1);assert.equal(state.attempts[0].assisted,true);assert.equal(state.attempts[0].result,"correct");assert.equal(state.attempts[0].taskType,"interactive");
  const again=await plugin.engine.requestActivity(dir,{kind:"simulation",concept:1,chatPath:view.chatPath});assert.ok(again.cacheHit);assert.equal(localCalls,1);assert.equal(claudeCalls,0);
  assert.ok(plugin.commands.find((c:any)=>c.id==="open-saved-activity"));
  assert.equal(FIXTURES.projectile.moduleId,"projectile");
  player.parentElement?.remove();await view.onClose();
});

test("what was rendered is checked again: anything still pointing outside the vault is taken out", () => {
  const box = document.createElement("div");
  box.innerHTML =
    '<p>Before <img src="https://host.example/x.png"> and <img src="app://local/vault/diagram.png" alt="kept"> and <img src="data:image/png;base64,AAAA" alt="inline"></p>' +
    '<iframe src="https://host.example/frame"></iframe><video poster="//host.example/p.png"></video>' +
    '<img src="diagram.png" srcset="diagram.png 1x, https://host.example/d2.png 2x">' +
    '<a href="https://host.example/page">a link stays a link</a>' +
    '<svg><use href="#local-shape"></use><image href="https://host.example/i.png"></image></svg>';
  dropRemote(box);
  assert.equal(box.querySelectorAll("iframe, video, image").length, 0);
  assert.deepEqual(Array.from(box.querySelectorAll("img"), (i) => i.getAttribute("alt")), ["kept", "inline"]);
  assert.equal(box.querySelectorAll("a, use").length, 2, "a link is only followed on a click, and a shape in the same picture is local");
  assert.equal((box.textContent ?? "").split("[remote content blocked]").length - 1, 5);
});

test("cold probes: the topic page shows the unseen-task score and starts a probe, Home says when one is due, and the study screen offers no help during it", async () => {
  const fs = new MemFS();
  const leaves: any[] = [];
  let plugin: any = null;
  const app = makeApp(fs, leaves, [], () => plugin);
  plugin = new (StudyTutorPlugin as any)(app, { id: "study-tutor" }) as StudyTutorPlugin;
  await plugin.onload();
  await tick();
  const out = parseCompileOutput(COMPILED);
  const dir = await plugin.store.saveCompiled({ title: "Linear maps", fm: { source: "notes", subject: out.subject, kind: "subject" }, topicBody: out.topicBody, questionsBody: out.questionsBody, target: 4 });
  const status = (o: object) => ({ count: 0, due: false, why: "", asked: 0, correct: 0, lastProbe: null, notTransferring: [], sealedTotal: 0, ...o });
  let now: any = status({});
  let started = 0;
  const startedFor: string[] = [];
  plugin.engine.probeStatus = async () => now;
  plugin.engine.startProbe = async (d: string) => {
    started++;
    startedFor.push(d);
    const chatPath = await plugin.store.newChat(d, "Linear maps", "quiz");
    const chat = await plugin.store.loadChat(chatPath);
    chat.fm.probe = "yes";
    chat.fm.card = "s1";
    chat.messages.push({ role: "tutor", text: "**Cold probe** · 2 questions · no hints or explanations until you finish.\n\nWhy is the kernel a subspace?" });
    await plugin.store.saveChat(chatPath, chat);
    return { chatPath, count: 2 };
  };
  const view: any = await plugin.activateView();
  const root = view.contentEl;
  await view.reload();
  const topicPage = async () => {
    view.go("home");
    view.go("topic");
    await tick();
  };
  const unseen = () => $(root, ".st-probe-status")?.textContent ?? "";
  const takeButton = () => $$(root, "button").some((b: any) => /Take a cold probe/.test(b.textContent));
  await topicPage();
  assert.equal(unseen(), "No sealed questions yet. Recompile the topic to add cold probes.");
  assert.equal(takeButton(), false, "no button without questions");

  now = status({ sealedTotal: 4, count: 2, asked: 1, correct: 1, lastProbe: "2026-11-20" });
  await topicPage();
  assert.equal(unseen(), "Unseen-task score: after 3 cold-probe answers (1 so far).");

  now = status({ sealedTotal: 4, count: 2, asked: 3, correct: 2, lastProbe: "2026-11-20", notTransferring: [2, 99] });
  await topicPage();
  assert.equal(unseen(), "Unseen-task score: 2/3 on sealed questions (last probe 2026-11-20).");
  assert.deepEqual($$(root, ".st-td-level .st-chip").map((c: any) => c.textContent), ["not transferring"], "only a row in the table is tagged");
  assert.match($$(root, ".st-table tbody tr")[1].textContent, /not transferring/);

  // asked 3 with no last-probe date must never print "null"; no questions left means no button.
  now = status({ sealedTotal: 4, count: 0, asked: 3, correct: 3, lastProbe: null });
  await topicPage();
  assert.doesNotMatch(unseen(), /null/);
  assert.equal(takeButton(), false);

  now = status({ sealedTotal: 4, count: 2, asked: 3, correct: 2, lastProbe: "2026-11-20", due: true, why: "no probe yet" });
  await topicPage();
  button(root, "Take a cold probe (2)").click();
  await tick(60);
  assert.equal(started, 1);
  assert.equal(root.getAttribute("data-screen"), "study");
  assert.equal(view.chat.fm.probe, "yes");
  assert.match(root.textContent, /Cold probe: sealed questions, no help, levels unchanged\./);
  const quick = () => Object.fromEntries($$(root, ".st-quick .st-btn").map((b: any) => [b.textContent.trim(), b]));
  for (const name of ["Hint", "Explain", "Visual"]) {
    assert.equal(quick()[name].disabled, true, `${name} is off in a probe`);
    assert.equal(quick()[name].getAttribute("title"), "No help during a cold probe");
  }
  assert.equal(quick().Skip.disabled, false, "Skip stays on");
  // The assistant stays quiet during a probe: nothing is asked and nothing is spent.
  $(root, ".st-assistant-input").value = "What is the answer?";
  assert.equal(await view.assistant.submit(), "closed");
  assert.match($(root, ".st-assistant-reply").textContent, /cold probe is open/);
  assert.equal(view.chat.fm.probe, "yes", "the probe stays open");

  // Home: a card when due, naming its topic, whose Start begins a probe; nothing when nothing is due.
  const dueTitle = () => $(root, ".st-probe-due .st-card-title")?.textContent ?? null;
  view.go("home");
  await tick();
  assert.equal(dueTitle(), "Linear maps: Cold probe due · 2 questions · no probe yet");
  now = status({ sealedTotal: 4, count: 1, due: true, why: "14 days since the last probe" });
  view.go("topic");
  view.go("home");
  await tick();
  assert.equal(dueTitle(), "Linear maps: Cold probe due · 1 question · 14 days since the last probe");
  button($(root, ".st-probe-due"), "Start").click();
  await tick(60);
  assert.equal(started, 2);
  assert.deepEqual(startedFor, [dir, dir]);
  assert.equal(root.getAttribute("data-screen"), "study");
  assert.equal(view.chat.fm.probe, "yes");
  now = status({ sealedTotal: 4, count: 0 });
  view.go("home");
  await tick();
  assert.equal($(root, ".st-probe-due"), null, "no card when nothing is due");

  // With two topics, the card is for the topic with a probe due even when another one is open, and Start begins that topic's probe.
  const other = await plugin.store.saveCompiled({ title: "Eigenvalues", fm: { source: "notes", subject: out.subject, kind: "subject" }, topicBody: out.topicBody.replace("# Linear maps", "# Eigenvalues"), questionsBody: out.questionsBody, target: 4 });
  await view.reload();
  view.go("home");
  assert.equal(view.dir, dir, "Linear maps is still the open topic");
  plugin.engine.probeStatus = async (d: string) => (d === other ? status({ sealedTotal: 2, count: 1, due: true, why: "14 days since the last probe" }) : status({ sealedTotal: 4 }));
  view.go("topic");
  view.go("home");
  await tick();
  assert.equal(dueTitle(), "Eigenvalues: Cold probe due · 1 question · 14 days since the last probe");
  button($(root, ".st-probe-due"), "Start").click();
  await tick(60);
  assert.deepEqual(startedFor.slice(-1), [other]);
  assert.equal(view.dir, other);
  assert.equal(root.getAttribute("data-screen"), "study");
});

/** A topic with a sealed probe on each of its two concepts, both at level 3 with unaided successes before today. */
async function probeReady(plugin: any): Promise<string> {
  const out = parseCompileOutput(COMPILED);
  const probes = "\n\n### Q4\nsubskill: 1\ntype: short\ntask: probe\nquestion: Does doubling every input of g(x) = 5x double every output? Answer yes or no.\nanswer: yes\nexplanation: g(2x) = 2g(x).\n\n"
    + "### Q5\nsubskill: 2\ntype: short\ntask: probe\nquestion: How many vectors does an invertible 2 by 2 matrix send to zero?\nanswer: 1\nexplanation: Only the zero vector.\n";
  const dir = await plugin.store.saveCompiled({ title: "Linear maps", fm: { source: "notes", subject: out.subject, kind: "subject" }, topicBody: out.topicBody, questionsBody: out.questionsBody + probes, target: 4 });
  const state = await plugin.store.loadState(dir, 4);
  for (const n of [1, 2]) {
    state.levels[n] = 3;
    for (const [k, day] of [["a", "2026-11-15"], ["b", "2026-11-16"]]) state.attempts.push({
      v: 2, id: `u${n}${k}`, skill: n, concept: state.concepts[n], questionId: `q-${n}${k}`, question: `practice ${n}${k}`, answer: "a", activity: "independent-practice", mode: "quiz", difficulty: null,
      result: "correct", errorType: "", note: "", confidence: null, assisted: false, assistance: [], answerExposed: false, transfer: false, seconds: null,
      timestamp: `${day}T10:00:00.000Z`, grading: "deterministic", verification: "verified", assumptions: "",
    });
  }
  await plugin.store.saveState(dir, state);
  plugin.engine.today = () => "2026-11-17";
  plugin.engine.call = async () => { throw new Error("no model call expected"); };
  return dir;
}

test("cold probes: Practise never reopens a probe chat, and disputing a probe mark says it leaves the score instead of promising a tutor", async () => {
  const fs = new MemFS();
  const leaves: any[] = [];
  let plugin: any = null;
  const app = makeApp(fs, leaves, [], () => plugin);
  plugin = new (StudyTutorPlugin as any)(app, { id: "study-tutor" }) as StudyTutorPlugin;
  await plugin.onload();
  await tick();
  const dir = await probeReady(plugin);
  const view: any = await plugin.activateView();
  const root = view.contentEl;
  await view.reload();
  const sealed = await plugin.store.loadSealed(dir);
  const answer = () => sealed.find((q: any) => q.id === view.chat.fm.card).answer;
  const helpOn = () => {
    assert.equal($(root, ".st-probe-banner"), null, "no probe banner");
    const visual = $$(root, ".st-quick .st-btn").find((b: any) => b.textContent.trim() === "Visual");
    assert.equal(visual.disabled, false, "help is offered");
    assert.notEqual($$(root, ".st-quick .st-btn").find((b: any) => b.textContent.trim() === "Hint").getAttribute("title"), "No help during a cold probe");
  };

  await view.startProbe(dir);
  await tick(60);
  const probePath = view.chatPath;
  assert.equal(view.chat.fm.probe, "yes");
  await view.study.send(answer());
  await tick(60);
  assert.match($(root, ".st-feedback").textContent, /Marked correct/);
  assert.match($(root, ".st-feedback").textContent, /This counts toward the unseen-task score only\./);
  assert.doesNotMatch($(root, ".st-feedback").textContent, /unaided evidence/, "a probe answer is not called evidence for a level");

  // Disputing a probe mark: the answer leaves the unseen-task score, and nothing says the tutor will look again.
  button($(root, ".st-feedback"), "Dispute this mark").click();
  await tick(60);
  const note = $(root, ".st-feedback").textContent;
  assert.match(note, /This answer no longer counts in the unseen-task score\./);
  assert.doesNotMatch(note, /tutor will look/);
  assert.equal($$(root, ".st-feedback button").some((b: any) => /Regrade/.test(b.textContent)), false, "no regrade for a sealed question");
  const st = await plugin.engine.probeStatus(dir);
  assert.equal(st.asked, 0, "the disputed answer is out of the score");
  assert.equal((await plugin.store.loadState(dir, 4)).attempts.filter((a: any) => a.probe).length, 1, "it is still on record");

  // Practise in the middle of a probe opens a normal chat with help.
  view.go("home");
  await tick();
  button(root, "Practise").click();
  await tick(60);
  assert.notEqual(view.chatPath, probePath, "Practise does not resume the probe");
  assert.equal(view.chat.fm.probe, undefined);
  button(root, "Start quiz").click();
  await tick(60);
  assert.ok(view.chat.messages.length > 0);
  helpOn();

  // Back to the probe (starting one resumes it), finish it, then Practise again: a new normal chat, and the probe is no longer the topic's chat.
  await view.startProbe(dir);
  await tick(60);
  assert.equal(view.chatPath, probePath);
  await view.study.send(answer());
  await tick(60);
  assert.match(view.chat.messages[view.chat.messages.length - 1].text, /Cold probe finished/);
  assert.equal(view.chat.fm.probe_done, "2026-11-17");
  assert.notEqual(plugin.data.activeChat[dir], probePath, "a finished probe is not the topic's active chat");
  view.go("home");
  await tick();
  button(root, "Practise").click();
  await tick(60);
  assert.notEqual(view.chatPath, probePath);
  assert.equal(view.chat.fm.probe, undefined);
  button(root, "Start quiz").click();
  await tick(60);
  helpOn();
  // Reopening the topic does not pick the finished probe either, even when it is the only chat left.
  for (const p of await plugin.store.listChats(dir)) if (p !== probePath) await view.deleteChat(p);
  assert.deepEqual(await plugin.store.listChats(dir), [probePath]);
  await view.reload();
  assert.equal(view.chatPath, null);
});

test("ask anything: with no topic, Home asks a question straight away, the study screen shows a free chat without topic controls, and a topic's Home still works", async () => {
  const fs = new MemFS();
  const leaves: any[] = [];
  let plugin: any = null;
  const app = makeApp(fs, leaves, [], () => plugin);
  plugin = new (StudyTutorPlugin as any)(app, { id: "study-tutor" }) as StudyTutorPlugin;
  await plugin.onload();
  await tick();
  const calls: any[] = [];
  const replies = [
    `<ask>{"kind":"broad","goal":"Defend a concurrent queue in an interview","first_step":"Data races"}</ask>\nFirst learn **data races**, because every queue bug is one. See ![the race](https://host.example/race.png).\n\nTry this: list what two threads share.`,
    "A lock makes the two writes take turns.",
  ];
  plugin.engine.call = async (o: any) => {
    calls.push(o);
    return { text: replies[calls.length - 1] ?? "ok", usage: { input: 10, cacheRead: 0, cacheWrite: 0, output: 20, costUsd: 0, calls: 1 } };
  };
  let other = 0;
  plugin.engine.local = { model: "qwen", chatJson: async () => { other++; throw new Error("no Ollama"); } };
  plugin.engine.compile = async () => { other++; throw new Error("no compile"); };
  plugin.engine.placementTurn = async () => { other++; throw new Error("no placement"); };
  const before = new Map(fs.files);

  const view: any = await plugin.activateView();
  const root = view.contentEl;
  assert.equal(root.getAttribute("data-screen"), "home");
  assert.match(root.textContent, /Start with a topic/);
  // Questions are asked through the assistant in the corner, which replaced Home's Ask anything box.
  assert.equal(root.querySelector(".st-ask"), null);
  assert.ok($(root, ".st-assistant-input"), "the assistant is there with no topic");
  button(root, "New topic");
  assert.equal($$(root, ".st-tile").length, 0, "still no study tiles before there is a topic");

  askVia(root, "Teach me concurrency well enough to defend my queue in an interview next Friday");
  await tick(80);
  assert.equal(root.getAttribute("data-screen"), "study", "the free chat opens on the study screen");
  assert.equal(calls.length, 1, "exactly one model call");
  assert.equal(other, 0, "no compile, Ollama or placement call");
  assert.match($(root, ".st-messages").textContent, /Teach me concurrency[\s\S]*First learn \*\*data races\*\*/);
  assert.ok(!/<ask>/.test(root.textContent), "the header is never shown");
  assert.ok(!$(root, ".st-messages").textContent.includes("!["), "a remote picture in the reply is made inert before it is rendered");
  assert.match(root.textContent, /Free question\. Nothing here counts toward a level\./);
  // Topic controls are not offered: hints, explanations, visuals, skip, modes, confidence, the guide's step.
  assert.deepEqual($$(root, ".st-quick .st-btn").map((b: any) => b.textContent), ["Code walkthrough"], "free chats offer code inspection, without topic tutoring controls");
  assert.equal($(root, ".st-modes"), null);
  assert.equal($(root, ".st-mode-select"), null);
  assert.equal($(root, ".st-why-btn"), null);
  assert.ok($(root, ".st-conf").classList.contains("is-hidden"));
  assert.ok(!$$(root, "button").some((b: any) => /^Continue/.test(b.textContent.trim())));
  assert.ok($(root, ".st-composer textarea"), "the composer stays");

  const saved = [...fs.files.keys()].filter((k) => k.startsWith("Tutor/Ask/"));
  assert.equal(saved.length, 1);
  const chat = await plugin.store.loadChat(saved[0]);
  assert.deepEqual([chat.fm.mode, chat.fm.ask_kind, chat.fm.goal, chat.fm.first_step], ["ask", "broad", "Defend a concurrent queue in an interview", "Data races"]);

  // A second message continues the chat.
  $(root, ".st-composer textarea").value = "How does a lock fix it?";
  button(root, "Send").click();
  await tick(80);
  assert.equal(calls.length, 2);
  assert.match(calls[1].input, /LEARNER: Teach me concurrency[\s\S]*TUTOR: First learn[\s\S]*LEARNER: How does a lock fix it\?/);
  assert.match($(root, ".st-messages").textContent, /A lock makes the two writes take turns\./);

  // Nothing but the chat (and the plugin's own settings) was written.
  const changed = [...fs.files.keys()].filter((k) => before.get(k) !== fs.files.get(k) && !k.endsWith("data.json"));
  assert.deepEqual(changed, saved);

  // ----- with a topic: Home still works, and the Ask box is there too -----
  const out = parseCompileOutput(COMPILED);
  const dir = await plugin.store.saveCompiled({ title: "Linear maps", fm: { source: "notes", subject: out.subject, kind: "subject" }, topicBody: out.topicBody, questionsBody: out.questionsBody, target: 4 });
  view.go("home");
  await view.reload();
  assert.equal(root.getAttribute("data-screen"), "home");
  assert.deepEqual($$(root, ".st-tile-label").map((e: any) => e.textContent), ["Adaptive study", "Learn", "Practise", "Review", "Ask about this topic", "Knowledge graph"]);
  assert.ok($$(root, ".st-tile").every((b: any) => !b.disabled), "a topic's tiles work");
  assert.ok($(root, ".st-assistant-input"), "the assistant is there with a topic too");
  assert.match($(root, ".st-recent").textContent, /Sessions you start will be listed here/, "a free chat is not one of a topic's sessions");
  assert.equal((await plugin.store.recentChats(8)).length, 0);
  assert.deepEqual((await plugin.store.listTopics()).map((t: any) => t.dir), [dir]);
  assert.equal(view.overview.length, 1);
  assert.equal(plugin.data.activeChat[dir], undefined, "a free chat is never remembered as a topic's chat");

  // A topic's study screen is not taken over by the free chat.
  $$(root, ".st-tile")[0].click();
  await tick(40);
  assert.equal(root.getAttribute("data-screen"), "study");
  assert.match(view.chatPath, /Topics\/.*\/chats\//);
  assert.ok($(root, ".st-modes"), "a topic chat has its modes again");
  assert.doesNotMatch(root.textContent, /Free question\./);
  await view.onClose();
});

test("ask anything: with a topic open, asking from Home opens a free chat, and Adaptive study afterwards does not continue it", async () => {
  const fs = new MemFS();
  const leaves: any[] = [];
  let plugin: any = null;
  const app = makeApp(fs, leaves, [], () => plugin);
  plugin = new (StudyTutorPlugin as any)(app, { id: "study-tutor" }) as StudyTutorPlugin;
  await plugin.onload();
  await tick();
  const out = parseCompileOutput(COMPILED);
  const dir = await plugin.store.saveCompiled({ title: "Linear maps", fm: { source: "notes", subject: out.subject, kind: "subject" }, topicBody: out.topicBody, questionsBody: out.questionsBody, target: 4 });
  const calls: any[] = [];
  plugin.engine.call = async (o: any) => {
    calls.push(o);
    return { text: "Answer.", usage: { input: 10, cacheRead: 0, cacheWrite: 0, output: 20, costUsd: 0, calls: 1 } };
  };
  plugin.opts.codePlacement = false;
  const view: any = await plugin.activateView();
  const root = view.contentEl;
  await view.reload();
  const stateBefore = await fs.read(`${dir}/state.md`);
  askVia(root, "What is a cache line?");
  await tick(80);
  assert.equal(root.getAttribute("data-screen"), "study");
  assert.match(view.chatPath, /^Tutor\/Ask\//);
  assert.equal(calls.length, 1);
  assert.doesNotMatch(calls[0].system, /# Topic card/, "a free question is not answered from the open topic");
  assert.match(root.textContent, /Free question\. Nothing here counts toward a level\./);
  assert.equal(await fs.read(`${dir}/state.md`), stateBefore, "the open topic's learner state is untouched");
  assert.deepEqual(await plugin.store.listChats(dir), [], "nothing is written under the topic");
  view.go("home");
  await tick();
  $$(root, ".st-tile")[0].click();
  await tick(40);
  assert.match(view.chatPath, /Topics\/.*\/chats\//, "Adaptive study starts a topic chat, never continues the free one");
  await view.onClose();
});

async function askPlugin(): Promise<{ fs: MemFS; plugin: any; view: any; root: any; calls: any[] }> {
  const fs = new MemFS();
  const leaves: any[] = [];
  let plugin: any = null;
  const app = makeApp(fs, leaves, [], () => plugin);
  plugin = new (StudyTutorPlugin as any)(app, { id: "study-tutor" }) as StudyTutorPlugin;
  await plugin.onload();
  await tick();
  const calls: any[] = [];
  plugin.engine.call = async (o: any) => {
    calls.push(o);
    return { text: `Reply ${calls.length}.`, usage: { input: 10, cacheRead: 0, cacheWrite: 0, output: 20, costUsd: 0, calls: 1 } };
  };
  const view: any = await plugin.activateView();
  return { fs, plugin, view, root: view.contentEl, calls };
}

test("ask anything: Home lists recent questions with or without a topic, newest first, marks unanswered ones, reopens and deletes them", async () => {
  const { fs, plugin, view, root } = await askPlugin();
  const doc = (globalThis as any).document;
  assert.equal($(root, ".st-recent-asks"), null, "no list before any question");
  const older = await plugin.store.newAskChat("Why is the sky blue?", new Date(2026, 10, 20, 9, 0));
  const chat = await plugin.store.loadChat(older);
  chat.messages.push({ role: "you", text: "Why is the sky blue?" }, { role: "tutor", text: "Rayleigh scattering." });
  await plugin.store.saveChat(older, chat);
  const newer = await plugin.store.newAskChat("What is a cache line?", new Date(2026, 10, 21, 9, 0));
  const open = await plugin.store.loadChat(newer);
  open.messages.push({ role: "you", text: "What is a cache line?" });
  await plugin.store.saveChat(newer, open);
  assert.deepEqual((await plugin.store.recentAsks(8)).map((a: any) => [a.path, a.title, a.unanswered]), [[newer, "What is a cache line?", true], [older, "Why is the sky blue?", false]]);

  view.go("graph");
  view.go("home");
  await tick(40);
  const rows = () => $$(root, ".st-recent-asks .st-row-item");
  assert.equal(rows().length, 2, "shown with no topic");
  assert.match(rows()[0].textContent, /What is a cache line\?.*No reply yet/s);
  assert.doesNotMatch(rows()[1].textContent, /No reply yet/);

  // Reopening the unanswered one offers to get the reply.
  $(rows()[0], ".st-row-main").click();
  await tick(40);
  assert.equal(root.getAttribute("data-screen"), "study");
  assert.equal(view.chatPath, newer);
  button(root, "Get the reply").click();
  await tick(60);
  assert.match($(root, ".st-messages").textContent, /Reply 1\./);

  // With a topic, the list is still there.
  const out = parseCompileOutput(COMPILED);
  await plugin.store.saveCompiled({ title: "Linear maps", fm: { source: "notes", subject: out.subject, kind: "subject" }, topicBody: out.topicBody, questionsBody: out.questionsBody, target: 4 });
  await view.reload();
  view.go("home");
  await tick(40);
  assert.equal(rows().length, 2, "shown with a topic too");
  assert.doesNotMatch(rows()[0].textContent, /No reply yet/, "answered now");

  // Delete asks first and moves the chat to the trash.
  labelled(rows()[1], "Delete this question").click();
  await tick();
  doc.querySelector("button.mod-warning").click();
  await tick(80);
  assert.ok(!(await fs.exists(older)));
  assert.equal(rows().length, 1);
  await view.onClose();
});

test("ask anything: asking while a reply is being written keeps the question in the box and says why", async () => {
  const { fs, view, root } = await askPlugin();
  view.study.busy = true;
  notices.length = 0;
  askVia(root, "Keep me");
  await tick(40);
  assert.equal(root.getAttribute("data-screen"), "home");
  assert.equal($(root, ".st-assistant-input").value, "Keep me", "the question stays in the bar");
  assert.ok(notices.some((n) => /Wait for the current reply/.test(n)), notices.join(" | "));
  assert.equal([...fs.files.keys()].filter((k) => k.startsWith("Tutor/Ask/")).length, 0, "no chat is made");
  view.study.busy = false;
  await view.onClose();
});

test("ask anything: a failed call keeps the question, offers a retry, and the chat can be answered later", async () => {
  const { fs, plugin, view, root, calls } = await askPlugin();
  plugin.engine.call = async () => { throw new Error("usage limit reached"); };
  askVia(root, "What is a cache line?");
  await tick(80);
  assert.equal(root.getAttribute("data-screen"), "study");
  assert.match($(root, ".st-notice.is-error").textContent, /That did not go through.*usage limit reached/s);
  const path = [...fs.files.keys()].find((k) => k.startsWith("Tutor/Ask/"))!;
  assert.match(await fs.read(path), /%%msg:you%%\n###### You\nWhat is a cache line\?/, "the question is saved");
  assert.equal($(root, ".st-composer textarea").value, "", "the saved question is not put back in the box");
  assert.equal($(root, ".st-send").textContent, "Send", "the composer is ready again");
  assert.equal($(root, ".st-send").disabled, false);
  assert.equal($$(root, ".st-msg").length, 1);

  // Later, from Home: the question is marked unanswered, and reopening it offers the reply.
  plugin.engine.call = async (o: any) => {
    calls.push(o);
    return { text: "A 64-byte block.", usage: { input: 1, cacheRead: 0, cacheWrite: 0, output: 1, costUsd: 0, calls: 1 } };
  };
  view.go("home");
  await tick(40);
  assert.match($(root, ".st-recent-asks").textContent, /No reply yet/);
  $(root, ".st-recent-asks .st-row-main").click();
  await tick(40);
  assert.equal($(root, ".st-notice.is-error"), null, "the old error is not shown again");
  button(root, "Get the reply").click();
  await tick(60);
  assert.match($(root, ".st-messages").textContent, /A 64-byte block\./);
  assert.equal(calls.length, 1);
  await view.onClose();
});
test("ask anything: Home will not delete a question while its reply is being written", async () => {
  const { fs, plugin, view, root } = await askPlugin();
  const doc = (globalThis as any).document;
  const path = await plugin.store.newAskChat("What is a cache line?");
  const chat = await plugin.store.loadChat(path);
  chat.messages.push({ role: "you", text: "What is a cache line?" });
  await plugin.store.saveChat(path, chat);
  await view.openAsk(path);
  view.study.busy = true;
  view.go("home");
  await tick(40);
  notices.length = 0;
  labelled($(root, ".st-recent-asks .st-row-item"), "Delete this question").click();
  await tick(40);
  assert.ok(notices.some((n) => /being answered/.test(n)), notices.join(" | "));
  assert.equal(doc.querySelector("button.mod-warning"), null, "no confirmation is offered");
  assert.ok(await fs.exists(path), "nothing is deleted");
  view.study.busy = false;
  await view.onClose();
});
test("grow a question into a course: a broad reply offers Make this a course, the dialog is filled in, compiling links the chat and keeps it open, and the chat then opens the course", async () => {
  const fs = new MemFS();
  const leaves: any[] = [];
  let plugin: any = null;
  const app = makeApp(fs, leaves, [], () => plugin);
  plugin = new (StudyTutorPlugin as any)(app, { id: "study-tutor" }) as StudyTutorPlugin;
  await plugin.onload();
  await tick();
  const replies = [
    `<ask>{"kind":"broad","goal":"Defend a concurrent queue in an interview","first_step":"Data races"}</ask>\nFirst learn data races.`,
    `<ask>{"kind":"narrow","goal":"What a mutex is","first_step":""}</ask>\nA mutex lets one thread in at a time.`,
  ];
  let n = 0;
  plugin.engine.call = async () => ({ text: replies[n++] ?? "ok", usage: { input: 1, cacheRead: 0, cacheWrite: 0, output: 1, costUsd: 0, calls: 1 } });
  const reqs: any[] = [];
  let fail = true;
  plugin.engine.compile = async (req: any) => {
    reqs.push(req);
    if (fail) throw new Error("the model is unavailable");
    const out = parseCompileOutput(COMPILED);
    const dir = await plugin.store.saveCompiled({ title: req.title, fm: { source: req.mode, subject: out.subject, goal: req.goal, ...req.fm }, topicBody: out.topicBody.replace("## Subskills", "## Outcome\n\nDefend a lock-free queue design in a mock interview.\n\nDone well when:\n- Names the race each step prevents\n\n## Subskills"), questionsBody: out.questionsBody, target: 4 });
    return { dir, subskills: 1, questions: 1, usage: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, costUsd: 0, calls: 0 }, agents: 0 };
  };

  const view: any = await plugin.activateView();
  const root = view.contentEl;
  askVia(root, "Teach me concurrency for my interview");
  await tick(80);
  const chatPath = view.chatPath;
  const offer = $(root, ".st-ask-course");
  assert.ok(offer, "a broad reply offers a course");
  assert.match(offer.textContent, /starting with: Data races\./);
  const make = button(offer, "Make this a course");
  assert.ok(make.classList.contains("mod-cta"), "a broad goal makes it the main next step");

  // The real dialog opens with the seed filled in and teaches the subject by default.
  const dialog = () => [...root.ownerDocument.body.children].filter((e: any) => e.querySelector?.(".setting-item")).pop() as any;
  const fill = () => {
    make.click();
    const d = dialog();
    const inputs = $$(d, "input:not([type=checkbox])");
    return { d, title: inputs[0].value, goal: inputs[2].value, kind: $(d, "select").value, research: $(d, "input[type=checkbox]").checked };
  };
  let f = fill();
  assert.equal(f.title, "Defend a concurrent queue in an interview");
  assert.equal(f.goal, 'Defend a concurrent queue in an interview. The learner first asked: "Teach me concurrency for my interview". Start with: Data races.');
  assert.equal(f.kind, "subject");
  assert.equal(f.research, true, "with no notes, research is offered as for any subject topic");

  // A failed compile links nothing, and the chat stays open.
  button(f.d, "Compile").click();
  await tick(60);
  assert.equal(reqs.length, 1);
  assert.equal(reqs[0].fm.from_ask, chatPath);
  assert.equal((await plugin.store.loadChat(chatPath)).fm.course, undefined);

  // A compile that works links the chat, and the open chat now offers the course without leaving it.
  fail = false;
  f = fill();
  button(f.d, "Compile").click();
  await tick(80);
  const [dir] = (await plugin.store.listTopics()).map((t: any) => t.dir);
  assert.equal((await plugin.store.loadTopic(dir)).fm.from_ask, chatPath);
  assert.equal((await plugin.store.loadChat(chatPath)).fm.course, dir);
  assert.equal(root.getAttribute("data-screen"), "study", "the learner is not pulled out of the chat");
  assert.equal(view.chatPath, chatPath);
  assert.match($(root, ".st-ask-course").textContent, /This question has a course/);
  button($(root, ".st-ask-course"), "Open the course").click();
  await tick(60);
  assert.equal(root.getAttribute("data-screen"), "topic");
  assert.equal(view.dir, dir);
  assert.match(root.textContent, /What this course builds to[\s\S]*Defend a lock-free queue design in a mock interview\.[\s\S]*Names the race each step prevents/, "the topic screen shows the outcome the course was planned back from");

  // A link to a topic that is gone offers to make the course again.
  const chat = await plugin.store.loadChat(chatPath);
  chat.fm.course = "Tutor/Topics/Gone";
  await plugin.store.saveChat(chatPath, chat);
  await view.openAsk(chatPath);
  await tick(40);
  assert.ok(button($(root, ".st-ask-course"), "Make this a course"));

  // A narrow question gets a quiet button and no pitch.
  view.go("home");
  await tick(20);
  askVia(root, "What is a mutex?");
  await tick(80);
  const quiet = $(root, ".st-ask-course");
  assert.doesNotMatch(quiet.textContent, /worth learning properly/);
  assert.ok(!button(quiet, "Make this a course").classList.contains("mod-cta"));
  await view.onClose();
});

test("outcome check: the topic page offers it under the outcome, the check has no help controls, and the page then shows the last result", async () => {
  const fs = new MemFS();
  const leaves: any[] = [];
  let plugin: any = null;
  const app = makeApp(fs, leaves, [], () => plugin);
  plugin = new (StudyTutorPlugin as any)(app, { id: "study-tutor" }) as StudyTutorPlugin;
  await plugin.onload();
  await tick();
  const out = parseCompileOutput(COMPILED);
  const dir = await plugin.store.saveCompiled({ title: "Linear maps", fm: { source: "notes", subject: out.subject, kind: "subject" }, topicBody: out.topicBody.replace("## Subskills", "## Outcome\n\nShow a map with kernel {0} is injective.\n\nDone well when:\n- Uses T(u)=T(v) implies T(u-v)=0\n\n## Subskills"), questionsBody: out.questionsBody, target: 4 });
  const calls: any[] = [];
  plugin.engine.call = async (o: any) => {
    calls.push(o);
    return { text: "", structured: { criteria: [{ criterion: "c", verdict: "met", evidence: "T(u-v)=0" }], summary: "Clear and complete." }, usage: { input: 1, cacheRead: 0, cacheWrite: 0, output: 1, costUsd: 0, calls: 1 }, model: "m" };
  };
  const view: any = await plugin.activateView();
  const root = view.contentEl;
  await view.selectTopic(dir);
  view.go("topic");
  await tick(40);
  assert.doesNotMatch(root.textContent, /Last outcome check/);
  button($(root, ".st-outcome-check"), "Check the outcome").click();
  await tick(60);
  assert.equal(root.getAttribute("data-screen"), "study");
  assert.match(root.textContent, /Outcome check: on your own, marked by a separate assessor, levels unchanged\./);
  assert.equal($$(root, ".st-quick .st-btn").length, 0, "no hint, explain, skip or visual buttons");
  assert.ok($(root, ".st-conf").classList.contains("is-hidden"));
  assert.match($(root, ".st-composer textarea").getAttribute("placeholder"), /^Your answer to the task/);
  $(root, ".st-composer textarea").value = "If T(u)=T(v) then T(u-v)=0, so u-v is in the kernel {0} and u=v.";
  button(root, "Send").click();
  await tick(60);
  assert.equal(calls.length, 0, "an answer is not marked until mark");
  assert.equal($$(root, "button").filter((b: any) => /^Continue/.test(b.textContent.trim())).length, 0, "no Continue in a check");
  $(root, ".st-composer textarea").value = "mark";
  button(root, "Send").click();
  await tick(80);
  assert.equal(calls.length, 1);
  assert.match($(root, ".st-messages").textContent, /Outcome check marked:\*\* 1 of 1 met/);
  view.go("topic");
  await tick(60);
  assert.match(root.textContent, /Last outcome check \d{4}-\d{2}-\d{2}: 1 of 1 met\./);
  await view.onClose();
});

test("example course: Home adds the C++ concurrency course with no model call, opens it, and a second add keeps the same course", async () => {
  const fs = new MemFS();
  const leaves: any[] = [];
  let plugin: any = null;
  const app = makeApp(fs, leaves, [], () => plugin);
  plugin = new (StudyTutorPlugin as any)(app, { id: "study-tutor" }) as StudyTutorPlugin;
  await plugin.onload();
  await tick();
  let calls = 0;
  plugin.engine.call = async () => {
    calls++;
    throw new Error("no model");
  };
  const view: any = await plugin.activateView();
  const root = view.contentEl;
  assert.match(root.textContent, /Start with a topic/);
  button(root, "Add example: Signals and systems");
  const add = button(root, "Add example: C++ concurrency");
  assert.match(add.getAttribute("aria-label") ?? "", /three-part lock-free queue task/);
  add.click();
  await tick(80);
  assert.equal(calls, 0, "no model call");
  const topics = await plugin.store.listTopics();
  assert.deepEqual(topics.map((t: any) => t.title), ["C++ concurrency"]);
  assert.equal(plugin.data.activeTopic, topics[0].dir);
  assert.match(notices.at(-1) ?? "", /example course added/);
  assert.equal(root.getAttribute("data-screen"), "topic", "the new course is opened");
  // With the course in the vault, Home offers to open it, and that opens the same course.
  view.go("home");
  await tick();
  button(root, "Open example: C++ concurrency").click();
  await tick(80);
  assert.equal((await plugin.store.listTopics()).length, 1);
  assert.match(notices.at(-1) ?? "", /already in your vault/);
});

test('the paperclip picker reads vault notes without an active editor and preserves code whitespace', async () => {
  const file={path:'Examples/program.md'};
  const source='---\ntitle: Example\n---\n```python\ndef f():\n    print("hello")\n```';
  const chosen=chooseAttachment({vault:{getMarkdownFiles:()=>[file],cachedRead:async()=>source}} as any);
  const picker=document.querySelector('.st-attachment-list')!;
  (picker.querySelector('button') as HTMLButtonElement).click();
  assert.deepEqual(await chosen,{name:file.path,text:'```python\ndef f():\n    print("hello")\n```'});
  assert.equal(attachmentMaterial('program.py','for x in range(2):\n    print(x)').text,'for x in range(2):\n    print(x)');
  assert.throws(()=>attachmentMaterial('image.png','fake'),/note, text/);
  assert.throws(()=>attachmentMaterial('big.txt','x'.repeat(128*1024+1)),/nothing was truncated/);
});

test('closing a code workspace before its preparation completes never starts generation or execution', async()=>{
  const root=document.createElement('div');
  let release!:()=>void;let calls=0;
  const preparation=new Promise<void>(resolve=>{release=resolve;});
  const workspace=mountCodeWorkspace(root,{source:'print(1)',language:'python',onHelp:()=>preparation,plan:async()=>{calls++;throw new Error('must not run');}});
  (Array.from(root.querySelectorAll('button')).find(b=>b.textContent==='Build walkthrough') as HTMLButtonElement).click();
  workspace.dispose();release();await tick();
  assert.equal(calls,0);
});

test("placement offers I'm new to this beside Skip pretest, and it starts teaching with nothing marked", async () => {
  const fs = new MemFS();
  let plugin: any = null;
  const app = makeApp(fs, [], [], () => plugin);
  plugin = new (StudyTutorPlugin as any)(app, { id: "study-tutor" }) as StudyTutorPlugin;
  await plugin.onload();
  await tick();
  const out = parseCompileOutput(COMPILED);
  await plugin.store.saveCompiled({ title: "Linear maps", fm: { source: "notes", subject: out.subject, kind: "subject" }, topicBody: out.topicBody, questionsBody: out.questionsBody, target: 4 });
  let calls = 0;
  plugin.engine.call = async () => { calls++; return { text: "ok", usage: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, costUsd: 0, calls: 1 } }; };
  plugin.opts.codePlacement = true;
  const view: any = await plugin.activateView();
  const root = view.contentEl;
  await view.reload();
  $$(root, ".st-tile")[0].click();
  await tick(40);
  button(root, "Start session").click();
  await tick(80);
  assert.match($(root, ".st-messages").textContent, /Placement[\s\S]*I'm new to this/);
  const labels = $$(root, ".st-quick .st-btn").map((b: any) => b.textContent.trim());
  assert.ok(labels.includes("Skip pretest") && labels.includes("I'm new to this"), labels.join(", "));
  button(root, "I'm new to this").click();
  await tick(80);
  assert.match($(root, ".st-messages").textContent, /start from the beginning with \*{0,2}Definition of a linear map/);
  assert.ok(!$$(root, ".st-quick .st-btn").some((b: any) => b.textContent.trim() === "I'm new to this"), "the button goes once placement ends");
  assert.equal(calls, 0, "no model call");
});

test("the assistant peeks from the corner, opens on hover, answers in one call, and sets up a subject without spending anything", async () => {
  const { assistantIntent, assistantPhrases, creatureSvg, CREATURE } = await import("../src/assistant");
  // Its wording decides what a message asks for, with no model call.
  assert.deepEqual(assistantIntent("set up a course on graph theory"), { kind: "setup", subject: "graph theory" });
  assert.deepEqual(assistantIntent("Can you make a new topic from my notes on pointers?"), { kind: "setup", subject: "my notes on pointers" });
  assert.deepEqual(assistantIntent("set up Software Systems as a course"), { kind: "setup", subject: "Software Systems" });
  assert.deepEqual(assistantIntent("What does %f mean in printf?"), { kind: "ask" });
  assert.deepEqual(assistantIntent("How do I make a pointer to a struct?"), { kind: "ask" });
  assert.equal(assistantPhrases(new Date(2026, 11, 15, 16, 32))[0], "Good afternoon");
  assert.equal(assistantPhrases(new Date(2026, 11, 15, 9, 0))[0], "Good morning");
  assert.ok(CREATURE.every(r => r.length === CREATURE[0].length));
  assert.match(creatureSvg(), /^<svg[^>]*width="48"[^>]*shape-rendering="crispEdges"/);

  const fs = new MemFS();
  let plugin: any = null;
  const app = makeApp(fs, [], [], () => plugin);
  plugin = new (StudyTutorPlugin as any)(app, { id: "study-tutor" }) as StudyTutorPlugin;
  await plugin.onload();
  await tick();
  const calls: any[] = [];
  plugin.engine.call = async (o: any) => { calls.push(o); return { text: '<ask>{"kind":"narrow","goal":"","first_step":""}</ask>\n%f prints a floating-point number.', usage: { input: 5, cacheRead: 0, cacheWrite: 0, output: 5, costUsd: 0, calls: 1 } }; };
  const view: any = await plugin.activateView();
  await tick();
  const root = view.contentEl;
  assert.equal(view.contentEl.querySelector(".st-ask-input"), null, "Home has no Ask anything box any more");
  const el = $(root, ".st-assistant");
  assert.ok(el.classList.contains("is-peeking"), "it rests with only its head showing");
  fire($(root, ".st-assistant-figure"), "mouseenter");
  assert.ok(!el.classList.contains("is-peeking"), "hovering on the head brings it out");
  const input = $(root, ".st-assistant-input");
  assert.equal(input.placeholder, assistantPhrases()[0], "it greets first");

  // A question: one call, answered in a free chat on the study screen, and the assistant goes back to peeking.
  input.value = "What does %f mean in printf?";
  assert.equal(await view.assistant.submit(), "asked");
  await tick(80);
  assert.equal(calls.length, 1);
  assert.match(calls[0].system, /^# Ask anything/);
  assert.equal(root.getAttribute("data-screen"), "study");
  assert.match($(root, ".st-messages").textContent, /floating-point/);
  assert.equal(input.value, "");
  assert.ok(el.classList.contains("is-peeking"));

  // A request to set up a subject opens New topic, filled in, and spends nothing.
  let seeded: any = null;
  plugin.openNewTopic = (seed: any) => { seeded = seed; };
  input.value = "set up a course on graph theory";
  assert.equal(await view.assistant.submit(), "setup");
  assert.deepEqual(seeded, { title: "graph theory", goal: "" });
  assert.match($(root, ".st-assistant-reply").textContent, /Nothing is spent until then/);
  assert.equal(calls.length, 1, "no model call");

  // On a topic question, the ask carries where the learner is, as context only.
  view.study.where = () => ({ context: "Course: Pointers | Open question: What does *p give?", closed: "" });
  input.value = "Why a star?";
  assert.equal(await view.assistant.submit(), "asked");
  await tick(80);
  assert.equal(calls.length, 2);
  assert.match(calls[1].input, /# Where the learner was when they asked[^\n]*\nCourse: Pointers \| Open question: What does \*p give\?/);
  assert.equal(view.chat.fm.where, "Course: Pointers | Open question: What does *p give?");

  // Switched off in settings, it goes.
  plugin.opts.showAssistant = false;
  plugin.refreshAssistant();
  assert.equal(el.style.display, "none");
  view.assistant.destroy();
});
