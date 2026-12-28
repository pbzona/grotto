import "./styles.css";
import type { Ambience } from "../sound.ts";
import { QUALITY_KEY, SHADING_KEY, type App } from "../app.ts";
import type { ToolId, Tools } from "../tools/tools.ts";
import { formatHour } from "../../scene/lighting.ts";
import type { WalkStyle } from "../../model/world.ts";
import { COVES, type CoveKind } from "../../model/coves.ts";
import { CROWDS, CROWD_KEY } from "../../model/villagers.ts";
import { HELP_HTML, TOOLS, hintText, partOfDay, svg } from "./catalog.ts";
import { renderPanel } from "./panel.ts";
import { dialHour, wrapHour } from "./dial.ts";
import { FEEL } from "../../feel.ts";

export class UI {
  panel!: HTMLDivElement;
  hint!: HTMLDivElement;
  private toastEl!: HTMLDivElement;
  private toastT = 0;
  private toolBtns = new Map<ToolId, HTMLButtonElement>();
  private timeLbl!: HTMLElement;
  private timePart!: HTMLElement;
  private dial!: HTMLDivElement;
  private hand!: SVGGElement;
  private playBtn!: HTMLButtonElement;
  help!: HTMLDivElement;
  private menu!: HTMLDivElement;
  private lastCatalogItem = new Map<string, string>();
  private edgeScope: { id: string; run: boolean } = { id: "", run: false };
  onPostcard?: () => void;

  constructor(private app: App, private tools: Tools, private cam: { tour: () => void; orbit: (d: number) => void; zoom: (d: number) => void; reset: () => void }, private sound?: Ambience) {
    const el = (html: string) => { const d = document.createElement("div"); d.innerHTML = html.trim(); const n = d.firstElementChild as HTMLDivElement; document.body.appendChild(n); return n; };
    el(`<div id="brand" class="ui card"><h1><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M12 1.5l2.4 8.1 8.1 2.4-8.1 2.4-2.4 8.1-2.4-8.1-8.1-2.4 8.1-2.4z"/><path d="M12 1.5v21M1.5 12h21" stroke-width=".7"/></svg>Grotto</h1><span>a cove village builder</span></div>`);
    const dock = el(`<div id="workbench" class="ui"></div>`);
    const tb = document.createElement("div"); tb.id = "toolbar"; tb.className = "card"; dock.appendChild(tb);
    for (const t of TOOLS) {
      const b = document.createElement("button");
      b.className = "tb"; b.setAttribute("aria-label", t.label); b.innerHTML = `${svg(t.id)}<span class="n">${t.tab}</span><span class="k">${t.key}</span>`;
      b.onclick = () => { tools.setTool(t.id); if (FEEL.switches.menuFeel) this.sound?.play("ui"); };
      tb.appendChild(b); this.toolBtns.set(t.id, b);
    }
    const top = el(`<div id="top" class="ui card"></div>`);
    const tbtn = (icon: string, tip: string, fn: () => void) => { const b = document.createElement("button"); b.className = "tb"; b.title = tip; b.setAttribute("aria-label", tip); b.innerHTML = svg(icon); b.onclick = fn; top.appendChild(b); return b; };
    tbtn("undo", "Undo (Ctrl+Z)", () => this.undo());
    tbtn("redo", "Redo (Ctrl+Shift+Z)", () => this.redo());
    tbtn("help", "Controls & shortcuts (?)", () => this.toggleHelp());
    const menuBtn = tbtn("menu", "Cove menu", () => this.menu.classList.toggle("on"));
    this.menu = el(`<div id="menu" class="ui card"></div>`);
    window.addEventListener("pointerdown", e => {
      if (this.menu.classList.contains("on") && !this.menu.contains(e.target as Node) && !menuBtn.contains(e.target as Node)) {
        this.menu.classList.remove("on");
      }
    }, true);
    const mbtn = (label: string, fn: () => void) => { const b = document.createElement("button"); b.className = "btn"; b.textContent = label; b.onclick = () => { this.menu.classList.remove("on"); fn(); }; this.menu.appendChild(b); };
    const mhead = (t: string) => { const d = document.createElement("div"); d.className = "mh"; d.textContent = t; this.menu.appendChild(d); };
    const fresh = (kind: CoveKind, seed: number) => {
      tools.cancelDrag(); tools.endChain();
      app.begin(); app.newCove(kind, seed); app.markAll(); tools.select(null);
      const name = COVES.find(c => c.kind === kind)!.name;
      this.toast(`${name} · seed ${seed}`);
    };
    const newSeed = () => 1 + Math.floor(Math.random() * 99999);
    mhead("New cove");
    for (const c of COVES) { mbtn(c.name, () => fresh(c.kind, c.kind === "classic" ? 0 : newSeed())); this.menu.lastElementChild!.setAttribute("title", c.kind === "classic" ? `${c.blurb}, with the starter village` : `${c.blurb}, with a small village`); }
    mbtn("Randomize this land", () => fresh(app.cove.kind, newSeed()));
    this.menu.lastElementChild!.setAttribute("title", "Same preset, new seed. Replaces everything you've built (undo brings it back).");
    this.menu.appendChild(Object.assign(document.createElement("div"), { className: "sep" }));
    mbtn("Clear all buildings…", async () => {
      if (!await this.ask("Clear all buildings?", "Every house, walkway, boat and landmark goes. The land, paint and greenery stay. Undo brings it all back.", "Clear them")) return;
      tools.cancelDrag(); tools.endChain();
      app.begin(); app.clearBuildings(); app.markAll(); tools.select(null); this.toast("Buildings cleared");
    });
    this.menu.lastElementChild!.classList.add("warn");
    mbtn("Save to a file…", () => this.exportFile());
    mbtn("Open a file…", () => this.importFile());
    mbtn("Postcard photo…", () => this.onPostcard?.());
    const crowdLabel = () => `Townsfolk: ${CROWDS[app.settings.crowd].name}`;
    mbtn(crowdLabel(), () => {
      app.settings.crowd = (app.settings.crowd + 1) % CROWDS.length;
      try { localStorage.setItem(CROWD_KEY, String(app.settings.crowd)); } catch { /* no storage */ }
      crowdBtn.textContent = crowdLabel(); this.toast(`${CROWDS[app.settings.crowd].name} walkways`);
    });
    const crowdBtn = this.menu.lastElementChild as HTMLElement;
    crowdBtn.setAttribute("title", "How many villagers the walkways hold, by their length");
    const soundLabel = () => `Sound: ${this.sound?.enabled ? "on" : "off"}`;
    mbtn(soundLabel(), () => {
      if (!this.sound) return;
      this.sound.enabled = !this.sound.enabled;
      soundBtn.textContent = soundLabel(); this.toast(this.sound.enabled ? "Listening to the cove" : "Sound off");
    });
    const soundBtn = this.menu.lastElementChild as HTMLElement;
    soundBtn.setAttribute("title", "Surf, wind, gulls and whatever else lives near where you're looking");
    const qualityLabel = () => `Graphics: ${app.settings.quality}`;
    mbtn(qualityLabel(), () => {
      const q = app.settings.quality;
      app.settings.quality = q === "Standard" ? "High" : q === "High" ? "Light" : "Standard";
      try { localStorage.setItem(QUALITY_KEY, app.settings.quality); } catch { /* no storage */ }
      qualityBtn.textContent = qualityLabel(); this.toast(qualityLabel());
    });
    const qualityBtn = this.menu.lastElementChild as HTMLElement;
    qualityBtn.title = "Cycle shadow and image resolution. Light also skips water reflections.";
    const shadingLabel = () => `Soft shading: ${app.settings.shading ? "on" : "off"}`;
    mbtn(shadingLabel(), () => {
      app.settings.shading = !app.settings.shading;
      try { localStorage.setItem(SHADING_KEY, app.settings.shading ? "on" : "off"); } catch { /* no storage */ }
      shadingBtn.textContent = shadingLabel(); this.toast(app.settings.shading ? "Soft shading on" : "Soft shading off");
    });
    const shadingBtn = this.menu.lastElementChild as HTMLElement;
    shadingBtn.setAttribute("title", "Darkens corners, eaves and the water under docks. Switch it off if the cove runs slowly.");
    mbtn("Toggle 30 / 60 fps cap", () => { app.settings.fps = app.settings.fps === 60 ? 30 : 60; this.toast(`Frame cap: ${app.settings.fps} fps`); });

    this.panel = el(`<div id="panel" class="ui card"></div>`);
    dock.appendChild(this.panel);
    this.hint = el(`<div id="hint" class="ui card"></div>`);
    this.toastEl = el(`<div id="toast" class="ui card"></div>`);
    // ticks every hour, long ones at the quarters of the day
    const ticks = Array.from({ length: 24 }, (_, i) => { const a = i * Math.PI / 12, r0 = i % 6 ? 36.5 : 33, c = Math.sin(a), d = -Math.cos(a); return `M${(c * r0).toFixed(1)} ${(d * r0).toFixed(1)}L${(c * 40).toFixed(1)} ${(d * 40).toFixed(1)}`; }).join("");
    const time = el(`<div id="time" class="ui card"><button class="tb" title="Play the day (N)"></button>
      <div class="dial" role="slider" tabindex="0" aria-label="Time of day" aria-valuemin="0" aria-valuemax="24"><svg viewBox="-50 -50 100 100">
        <path d="M-44 0A44 44 0 0 0 44 0z" fill="rgba(47,94,108,.22)"/>
        <circle r="44" fill="none" stroke="var(--ink)" stroke-width="1.5"/><circle r="40" fill="none" stroke="var(--ink)" stroke-width=".6"/>
        <path d="${ticks}" stroke="var(--ink)" stroke-width="1" stroke-linecap="round"/>
        <path d="M-47 0H47" stroke="var(--ink)" stroke-width="1" stroke-dasharray="2 2"/>
        <g class="hand"><path d="M0 0V-21" stroke="var(--ink)" stroke-width="1.4"/><circle r="2.2" fill="var(--ink)"/>
          <g class="sun"><circle cy="-28" r="6" fill="var(--acc)" stroke="var(--ink)" stroke-width="1.2"/></g>
          <g class="moon"><path d="M3 -33a6 6 0 1 0 0 10a4.6 4.6 0 1 1 0-10z" fill="var(--paper)" stroke="var(--ink)" stroke-width="1.2"/></g></g>
      </svg></div><span class="t"><b></b><i></i></span></div>`);
    this.playBtn = time.querySelector("button")!; this.dial = time.querySelector(".dial")!; this.hand = time.querySelector(".hand")!;
    this.timeLbl = time.querySelector(".t b")!; this.timePart = time.querySelector(".t i")!;
    this.playBtn.onclick = () => { app.playing = !app.playing; this.refreshTime(); };
    const setFromPointer = (e: PointerEvent) => {
      const r = this.dial.getBoundingClientRect();
      const a = Math.atan2(e.clientX - (r.left + r.width / 2), -(e.clientY - (r.top + r.height / 2)));
      app.hour = dialHour(a); this.refreshTime();
    };
    this.dial.onpointerdown = e => { if (e.button !== 0) return; this.dial.setPointerCapture(e.pointerId); setFromPointer(e); };
    this.dial.onpointermove = e => { if (this.dial.hasPointerCapture(e.pointerId)) setFromPointer(e); };
    this.dial.onwheel = e => { e.preventDefault(); app.hour = wrapHour(app.hour + Math.sign(e.deltaY) * 0.25); this.refreshTime(); };
    this.dial.onkeydown = e => {
      const d = e.key === "ArrowRight" || e.key === "ArrowUp" ? 0.25 : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -0.25 : 0;
      if (d) { e.preventDefault(); e.stopPropagation(); app.hour = wrapHour(app.hour + d); this.refreshTime(); }
    };
    this.help = el(HELP_HTML);
    this.help.onclick = e => { if (e.target === this.help) this.toggleHelp(); };

    tools.onChange = () => this.refresh();
    tools.toast = m => this.toast(m);
    app.onChange = () => this.refreshSoon();
    window.addEventListener("keydown", e => this.key(e));
    this.refresh(); this.refreshTime();
    setInterval(() => { if (!document.hidden && this.app.playing) this.refreshTime(); }, 500);
    let seenHelp = false;
    try {
      seenHelp = !!localStorage.getItem("grotto.seenHelp");
      if (!seenHelp) localStorage.setItem("grotto.seenHelp", "1");
    } catch { /* Help still works when browser storage is unavailable. */ }
    if (!seenHelp) setTimeout(() => this.toast("Press ? for controls · right-drag to look around"), 1200);
  }

  toast(msg: string) {
    this.toastEl.textContent = msg; this.toastEl.classList.add("on");
    clearTimeout(this.toastT); this.toastT = window.setTimeout(() => this.toastEl.classList.remove("on"), 2600);
  }
  toggleHelp() { this.help.classList.toggle("on"); }
  private asking: ((ok: boolean) => void) | null = null;
  /** A paper dialog asking to confirm something destructive. Escape or a click outside says no. */
  ask(title: string, body: string, yes: string): Promise<boolean> {
    this.asking?.(false);
    const wrap = document.createElement("div");
    wrap.id = "ask"; wrap.className = "ui on";
    wrap.innerHTML = `<div class="card" role="alertdialog" aria-modal="true" aria-labelledby="ask-t"><h2 id="ask-t"></h2><p></p><div class="row"><button class="btn no">Keep them</button><button class="btn warn yes"></button></div></div>`;
    wrap.querySelector("h2")!.textContent = title; wrap.querySelector("p")!.textContent = body; wrap.querySelector(".yes")!.textContent = yes;
    document.body.appendChild(wrap);
    return new Promise(res => {
      const done = (ok: boolean) => { this.asking = null; wrap.remove(); res(ok); };
      this.asking = done;
      wrap.onclick = e => { if (e.target === wrap) done(false); };
      (wrap.querySelector(".no") as HTMLButtonElement).onclick = () => done(false);
      (wrap.querySelector(".yes") as HTMLButtonElement).onclick = () => done(true);
      (wrap.querySelector(".no") as HTMLButtonElement).focus();
    });
  }
  undo() { this.tools.cancelDrag(); this.tools.endChain(); if (this.app.undo()) { this.tools.select(null); this.sound?.play("undo"); this.toast("Undone"); } }
  redo() { this.tools.cancelDrag(); this.tools.endChain(); if (this.app.redo()) { this.tools.select(null); this.sound?.play("redo"); this.toast("Redone"); } }
  private refreshTimer = 0;
  private refreshSoon() { clearTimeout(this.refreshTimer); this.refreshTimer = window.setTimeout(() => this.refreshPanelValues(), 120); }
  private lastPlaying: boolean | null = null;
  refreshTime() {
    const h = this.app.hour;
    this.hand.setAttribute("transform", `rotate(${(h * 15 + 180).toFixed(2)})`);
    const day = h > 6 && h < 18.5;
    (this.hand.querySelector(".sun") as SVGGElement).style.display = day ? "" : "none";
    (this.hand.querySelector(".moon") as SVGGElement).style.display = day ? "none" : "";
    this.dial.setAttribute("aria-valuenow", h.toFixed(2)); this.dial.setAttribute("aria-valuetext", formatHour(h));
    this.timeLbl.textContent = formatHour(h); this.timePart.textContent = partOfDay(h);
    if (this.lastPlaying !== this.app.playing) {
      this.lastPlaying = this.app.playing;
      const tip = this.app.playing ? "Pause the day (N)" : "Play the day (N)";
      this.playBtn.title = tip;
      this.playBtn.setAttribute("aria-label", tip);
      this.playBtn.setAttribute("aria-pressed", String(this.app.playing));
      this.playBtn.innerHTML = svg(this.app.playing ? "pause" : "play");
    }
  }

  private key(e: KeyboardEvent) {
    if (e.target instanceof HTMLInputElement && e.target.type !== "range" && e.target.type !== "checkbox") return;
    if (this.asking) { if (e.key === "Escape") this.asking(false); return; }
    const k = e.key, t = this.tools, mod = e.ctrlKey || e.metaKey;
    if (this.help.classList.contains("on")) {
      if (!e.repeat && (k === "Escape" || (!mod && (k === "?" || k === "/" || k === "h" || k === "H")))) this.toggleHelp();
      return;
    }
    if (k === "Escape" && this.menu.classList.contains("on")) { this.menu.classList.remove("on"); return; }
    if (mod && k.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? this.redo() : this.undo(); return; }
    if (mod && k.toLowerCase() === "y") { e.preventDefault(); this.redo(); return; }
    if (mod) return;
    if (e.repeat && ["n", "u", "h", "?", "/"].includes(k.toLowerCase())) return;
    const idx = "1234567".indexOf(k);
    if (idx >= 0) { t.setTool(TOOLS[idx].id); return; }
    switch (k) {
      case "v": case "V": t.setTool("select"); break;
      case "x": case "X": t.setTool("erase"); break;
      case "Escape": t.escape(); break;
      case "Delete": case "Backspace": e.preventDefault(); t.deleteSelection(); break;
      case "r": case "R": t.rotate(e.shiftKey ? -1 : 1); break;
      case "[": case "]": {
        const dir = k === "]" ? 1 : -1;
        if (t.tool === "walk") t.nudgeLift(dir);
        else if (t.tool === "terrain" || t.tool === "paint") t.setBrush(t.brush + dir * 0.5);
        else if (t.sel?.kind === "house") t.houseEdit("floors", dir);
        break;
      }
      case "o": case "O": if (!e.repeat && !this.app.interacting) this.cam.tour(); break;
      case "q": case "Q": this.cam.orbit(-1); break;
      case "e": case "E": this.cam.orbit(1); break;
      case "+": case "=": this.cam.zoom(-1); break;
      case "-": case "_": this.cam.zoom(1); break;
      case "f": case "F": case "Home": this.cam.reset(); break;
      case "n": case "N": this.app.playing = !this.app.playing; this.refreshTime(); break;
      case ",": this.app.hour = wrapHour(this.app.hour - 1); this.refreshTime(); break;
      case ".": this.app.hour = wrapHour(this.app.hour + 1); this.refreshTime(); break;
      case "?": case "/": this.toggleHelp(); break;
      case "h": case "H": this.toggleHelp(); break;
      case "u": case "U": document.body.classList.toggle("noui"); break;
    }
  }

  private exportFile() {
    const blob = new Blob([JSON.stringify({ grotto: 1, world: this.app.world.save(), hour: wrapHour(this.app.hour), cove: this.app.cove })], { type: "application/json" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "my-cove.grotto.json"; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  private importFile() {
    const i = document.createElement("input"); i.type = "file"; i.accept = ".json,application/json";
    i.onchange = () => { if (i.files?.[0]) void this.readCove(i.files[0]); };
    i.click();
  }
  private async readCove(file: File) {
    if (file.size > 5_000_000) return this.toast("Cove file too large (5 MB maximum)");
    let text: string;
    try { text = await file.text(); }
    catch { return this.toast("Could not read this file"); }
    let data;
    try { data = JSON.parse(text); }
    catch { return this.toast("Malformed JSON in cove file"); }
    const version = data?.world?.v;
    if (typeof version === "number" && version !== 1 && version !== 2) return this.toast("Unsupported cove save version");
    this.tools.cancelDrag(); this.tools.endChain();
    try { this.app.importFile(data); }
    catch { return this.toast("Invalid cove data"); }
    this.tools.select(null); this.refreshTime(); this.toast("Cove loaded");
  }

  // ---------- context panel ----------
  refresh() {
    for (const [id, b] of this.toolBtns) {
      const active = id === this.tools.tool;
      b.classList.toggle("on", active); b.setAttribute("aria-pressed", String(active));
    }
    this.buildPanel();
    this.hint.innerHTML = hintText(this.tools);
  }
  private refreshPanelValues() { if (this.tools.sel && !this.app.edits.active) this.buildPanel(); }

  private buildPanel() {
    const p = this.panel, shelf = this.tools.tool === "house" || this.tools.tool === "prop";
    const sel = this.tools.sel;
    const key = this.tools.tool === "select" && (sel?.kind === "house" || sel?.kind === "prop") ? `${sel.kind}:${sel.id}` : "";
    const panelKey = key || (shelf ? `shelf:${this.tools.tool}:${this.tools.placingType}` : "");
    const same = !!panelKey && panelKey === p.dataset.selection;
    const scroll = same && key ? p.scrollTop : 0;
    const expanded = new Set(same ? Array.from(p.querySelectorAll<HTMLElement>("details[open] > summary"), el => el.dataset.focus) : []);
    p.dataset.selection = panelKey;
    p.classList.toggle("inspector", !!key);
    const restore = (same || shelf || document.activeElement instanceof HTMLInputElement) && p.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.focus : undefined;
    p.classList.toggle("shelf", shelf);
    const selEdge = sel?.kind === "edge" ? sel.id : "";
    if (selEdge !== this.edgeScope.id) this.edgeScope = { id: selEdge, run: false };
    renderPanel({
      panel: this.panel,
      app: this.app,
      tools: this.tools,
      lastCatalogItem: this.lastCatalogItem,
      edgeRun: this.edgeScope.run,
      setEdgeRun: run => { this.edgeScope.run = run; this.refresh(); },
      refresh: () => this.refresh(),
      toast: msg => this.toast(msg),
      nodeEdit: (id, op, v) => this.nodeEdit(id, op, v),
      edgeEdit: (id, op, v) => this.edgeEdit(id, op, v),
      onUiSound: () => { if (FEEL.switches.menuFeel) this.sound?.play("ui"); },
    });
    for (const details of p.querySelectorAll("details")) {
      if (expanded.has(details.querySelector("summary")?.dataset.focus)) details.open = true;
    }
    if (key) p.scrollTop = scroll;
    if (restore) p.querySelector<HTMLElement>(`[data-focus="${CSS.escape(restore)}"]`)?.focus({ preventScroll: true });
  }

  private nodeEdit(id: string, op: "y" | "pad", v: number) {
    this.app.begin();
    const result = this.app.ops.editNode(id, op === "y" ? { lift: v } : { pad: v });
    if (!result.ok) { this.app.cancel(); this.toast(result.why); return; }
    if (result.value.clamped) this.toast("That's as steep as stairs go");
    this.app.recordChange(result.change); this.tools.refreshHandles(); this.refresh();
  }
  private edgeEdit(id: string, op: "style" | "width" | "rail", v: string | number | boolean) {
    if (!this.app.edits.active) this.app.begin();
    const patch = op === "style" ? { style: v as WalkStyle } : op === "width" ? { width: v as number } : { rail: v as boolean };
    const result = this.edgeScope.run && this.edgeScope.id === id ? this.app.ops.editWalkRun(id, patch) : this.app.ops.editEdge(id, patch);
    if (!result.ok) {
      if (op !== "width") { this.app.cancel(); this.refresh(); }
      this.toast(result.why); return;
    }
    this.app.recordChange(result.change); this.tools.refreshHandles(); if (!this.app.edits.active) this.refresh();
  }
}
