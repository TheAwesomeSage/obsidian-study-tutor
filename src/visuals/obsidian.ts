import { Modal, Notice } from "obsidian";
import type { App } from "obsidian";
import type { PlayerHandle, PlayerOptions, PresentationRequest, VisualLesson } from "./contracts";
import { validateLesson } from "./registry";
import { SECTION_TITLES, SIM_TEMPLATES, isSimModule, type SimSection } from "../sims/template";
import { exportFolderName, libraryLesson, pythonExport } from "../sims/export";
import { button, el } from "./dom";
import { join } from "path";
import type { mountPlayer } from "./player";
import type { mountPlot } from "./plot";

const runtimes = new WeakMap<App, string>();
export function configureVisualRuntime(app: App, directory: string): void { runtimes.set(app, directory); }

/** Where simulation exports go: a vault folder such as "Tutor/Simulations". Set by the plugin. */
const exportFolders = new WeakMap<App, () => string>();
export function configureSimExport(app: App, folder: () => string): void { exportFolders.set(app, folder); }

/** Writes a simulation lesson as a runnable Python project in the vault. No model is called. */
export async function exportSimulation(app: App, lesson: VisualLesson): Promise<string | null> {
  const folder = exportFolders.get(app)?.();
  if (!folder) { new Notice("Simulation export is not set up."); return null; }
  try {
    const adapter = app.vault.adapter;
    const base = `${folder}/${exportFolderName(lesson)}`.replace(/\\/g, "/").replace(/\/{2,}/g, "/").replace(/^\/|\/$/g, "");
    let dir = base;
    for (let n = 2; await adapter.exists(dir); n++) dir = `${base}-${n}`;
    await adapter.mkdir(dir);
    for (const f of pythonExport(lesson)) await adapter.write(`${dir}/${f.name}`, f.text);
    new Notice(`Saved a Python version to ${dir}. Run python sim.py there.`);
    return dir;
  } catch (error) { new Notice(`Export failed: ${(error as Error).message}`); return null; }
}

/** No generator is called here. Backend gates pass already stored lesson data to this entry. */
class ActivityModal extends Modal {
  private player:PlayerHandle|null=null;
  private closed=false;
  constructor(app:App,private lesson:unknown,private options:PlayerOptions){
    super(app);
    if(!options.onExport&&exportFolders.has(app)&&isSimLesson(lesson))this.options={...options,onExport:(l)=>void exportSimulation(app,l)};
  }
  async onOpen(){
    this.closed=false;this.modalEl.classList.add("stv-modal");
    try {
      const directory = runtimes.get(this.app);
      // Node resolves explicit trusted build files. Native dynamic imports have no reliable
      // base URL inside Obsidian's plugin evaluator. Browser previews use the ordinary ESM path.
      const module: {mountPlayer:typeof mountPlayer} = directory ? require(join(directory,"player.js")) : await import("./player");
      if(this.closed)return;
      const player=await module.mountPlayer(this.contentEl,this.lesson,{...this.options, ...(directory ? {loadPlot:async()=>require(join(directory,"plot.js")) as {mountPlot:typeof mountPlot}} : {})});
      if(this.closed)player.destroy();else this.player=player;
    } catch(error) { el(this.contentEl,"p",`The activity could not load. Reinstall the complete release folder. ${(error as Error).message}`); }
  }
  onClose(){this.closed=true;this.player?.destroy();this.player=null;}
}
export function presentActivity(app:App,lesson:unknown,request:PresentationRequest,options:Pick<PlayerOptions,"onEvent">={}){
  const result=validateLesson(lesson);
  if(!result.valid){new Notice(`Activity rejected: ${result.errors.map(e=>`${e.path}: ${e.message}`).join("; ")}`);return;}
  new ActivityModal(app,result.lesson,{reason:request.reason,...options}).open();
}
/** Explicit saved-file entry for independently authored lessons and offline inspection. */
export class SavedActivityModal extends Modal {
  onOpen(){
    el(this.contentEl,"h2","Open a saved visual lesson");
    el(this.contentEl,"p","Paste stored lesson JSON. Playback validates it locally and makes no model calls.");
    const label=el(this.contentEl,"label","Saved lesson JSON");const input=el(label,"textarea","","stv-import");
    const error=el(this.contentEl,"p");error.setAttribute("role","status");
    button(this.contentEl,"Open activity",()=>{
      let value:unknown;try{value=JSON.parse(input.value);}catch{error.textContent="Enter valid JSON.";return;}
      const check=validateLesson(value);if(!check.valid){error.textContent=check.errors.map(e=>`${e.path}: ${e.message}`).join("; ");return;}
      this.close();new ActivityModal(this.app,check.lesson,{reason:"You explicitly requested this saved activity."}).open();
    });
  }
}

const isSimLesson=(lesson:unknown):boolean=>typeof lesson==="object"&&lesson!==null&&isSimModule(String((lesson as {moduleId?:unknown}).moduleId));

/** The built-in simulations, by section. Opening or exporting one uses no model: settings are the template's defaults. */
export class SimLibraryModal extends Modal {
  onOpen(){
    this.modalEl.classList.add("stv-modal");
    const root=el(this.contentEl,"section","","stv-library");
    el(root,"h2","Simulation library");
    el(root,"p",`${SIM_TEMPLATES.length} built-in simulations. They run inside Obsidian with no AI: playing, moving sliders and checking answers are all local. Export as Python to run one on its own.`,"stv-reason");
    for(const section of Object.keys(SECTION_TITLES) as SimSection[]){
      el(root,"h3",SECTION_TITLES[section]);
      const grid=el(root,"div","","stv-library-grid");
      for(const t of SIM_TEMPLATES.filter(x=>x.section===section)){
        const card=el(grid,"div","","stv-library-card");
        el(card,"strong",t.title);
        el(card,"p",t.summary.charAt(0).toUpperCase()+t.summary.slice(1)+".");
        const row=el(card,"div","","stv-toolbar");
        button(row,"Open",()=>{this.close();new ActivityModal(this.app,libraryLesson(t),{reason:"Opened from the simulation library. Nothing here uses AI."}).open();});
        button(row,"Export as Python",()=>void exportSimulation(this.app,libraryLesson(t)));
      }
    }
  }
  onClose(){this.contentEl.empty();}
}
