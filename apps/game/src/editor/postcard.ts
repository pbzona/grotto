import type { App } from "./app.ts";
import type { Selection, ToolId, Tools } from "./tools/tools.ts";
import type { Villager } from "../model/villagers.ts";

const POSTCARD_PRESETS = [
  { label: "Dawn", hour: 6.4 },
  { label: "Noon", hour: 12.5 },
  { label: "Golden hour", hour: 17.2 },
  { label: "Lantern night", hour: 21.5 },
] as const;

/** Minimal framing bar for clean cove screenshots with one-click PNG download. */
export class Postcard {
  private bar = document.createElement("div");
  private prior?: { tool: ToolId; sel: Selection | null; resident: Villager | null; playing: boolean };
  private presetBtns: { btn: HTMLButtonElement; hour: number }[] = [];
  active = false;

  constructor(
    private app: App,
    private tools: Tools,
    private renderClean: () => void,
    private onExit?: () => void,
    private toast?: (msg: string) => void,
  ) {
    const el = this.bar;
    el.id = "postcard";
    el.innerHTML = `<div class="card"></div>`;
    const card = el.firstElementChild as HTMLDivElement;
    for (const preset of POSTCARD_PRESETS) {
      const b = document.createElement("button");
      b.className = "chip";
      b.textContent = preset.label;
      b.onclick = () => {
        this.app.hour = preset.hour;
        this.app.playing = false;
        this.syncPresets();
        this.renderClean();
      };
      card.appendChild(b);
      this.presetBtns.push({ btn: b, hour: preset.hour });
    }
    const save = document.createElement("button");
    save.className = "chip primary";
    save.textContent = "Save PNG";
    save.onclick = () => this.download();
    const close = document.createElement("button");
    close.className = "chip";
    close.textContent = "Done · Esc";
    close.onclick = () => this.exit();
    card.append(save, close);

    window.addEventListener("keydown", e => {
      if (!this.active) return;
      if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); this.exit(); return; }
      if (!e.metaKey && !e.ctrlKey && !e.altKey) e.stopImmediatePropagation();
    }, true);
  }

  private syncPresets() {
    for (const { btn, hour } of this.presetBtns) {
      const on = Math.abs(this.app.hour - hour) < 0.05;
      btn.classList.toggle("on", on);
      btn.setAttribute("aria-pressed", String(on));
    }
  }

  enter() {
    if (this.active) return;
    this.tools.cancelDrag();
    this.tools.endChain();
    this.prior = {
      tool: this.tools.tool,
      sel: this.tools.sel,
      resident: this.tools.resident,
      playing: this.app.playing,
    };
    this.tools.setTool("select");
    this.tools.select(null);
    this.tools.disabled = true;
    this.active = true;
    this.syncPresets();
    document.body.classList.add("postcard");
    document.body.append(this.bar);
  }

  /** Render an on-demand clean frame and return its PNG data URL. */
  capture(): string {
    this.renderClean();
    return this.app.d.renderer.domElement.toDataURL("image/png");
  }

  download() {
    const url = this.capture();
    const a = document.createElement("a");
    a.href = url;
    a.download = "grotto-postcard.png";
    a.click();
    this.toast?.("Postcard saved");
    return url;
  }

  exit() {
    if (!this.active) return;
    this.active = false;
    this.tools.disabled = false;
    this.bar.remove();
    document.body.classList.remove("postcard");
    const p = this.prior;
    this.prior = undefined;
    if (p) {
      this.app.playing = p.playing;
      this.tools.setTool(p.tool);
      if (p.tool === "select") this.tools.select(p.sel, p.resident);
    }
    this.onExit?.();
  }
}
