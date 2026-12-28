import { villagerProfile } from "../../model/villagers.ts";
import { catalogArt } from "./catalog-art.ts";
import type { App } from "../app.ts";
import { HOUSE_PRESETS, type Tools } from "../tools/tools.ts";
import { volumePreset } from "../tools/types.ts";
import { PALETTES } from "../../model/house-model.ts";
import { PROP_INFO, propSizes } from "../../model/prop-rules.ts";
import { MARKET_VENDORS, MARKET_KEYS, marketVendor } from "../../geometry/shops/shops.ts";
import { propOpt, type Prop, type PropType, type WalkStyle } from "../../model/world.ts";
import { GROTTO_OPTS } from "../../model/grotto.ts";
import { HULL_OPTS, isShop } from "../../model/shop-rules.ts";
import { BUILDINGS, PROPS, type CatalogGroup } from "./catalog.ts";

export interface PanelHost {
  panel: HTMLDivElement;
  app: App;
  tools: Tools;
  lastCatalogItem: Map<string, string>;
  edgeRun: boolean;
  setEdgeRun(run: boolean): void;
  refresh(): void;
  toast(msg: string): void;
  nodeEdit(id: string, op: "y" | "pad", v: number): void;
  edgeEdit(id: string, op: "style" | "width" | "rail", v: string | number | boolean): void;
  onUiSound?(): void;
}

const I = (d: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const ROOF: Record<string, string> = {
  gable: I('<path d="M3 17L12 6l9 11z"/>'), hip: I('<path d="M3 17l5-9h8l5 9z"/>'),
  flat: I('<path d="M3 12h18v5H3z"/><path d="M3 10h18"/>'), shed: I('<path d="M3 17V9l18 4v4z"/>'),
};
const FOUND: Record<string, string> = {
  auto: I('<path d="M5 19l7-14 7 14M8 14h8"/>'), stilts: I('<path d="M4 8h16M6 8v11M12 8v11M18 8v11"/>'),
  rock: I('<path d="M3 19c1-5 3-9 7-10s5 2 8 3 3 5 3 7z"/>'), keyed: I('<path d="M4 10h16v9H4z"/><path d="M4 14h16M9 10v4M15 14v5"/>'),
};

function buildCatalog(host: PanelHost, label: string, groups: CatalogGroup[], current: string, choose: (id: string) => void) {
  const active = groups.find(group => group.items.some(([id]) => id === current)) ?? groups[0];
  host.lastCatalogItem.set(active.name, current);
  const head = document.createElement("div"); head.className = "shelf-head";
  const title = document.createElement("h2"); title.textContent = label; head.appendChild(title);
  const tabs = document.createElement("div"); tabs.className = "catalog-groups";
  tabs.setAttribute("role", "group"); tabs.setAttribute("aria-label", `${label} categories`);
  for (const group of groups) {
    const b = document.createElement("button"), selected = group === active;
    b.textContent = group.name; b.dataset.group = group.name; b.dataset.focus = `group:${group.name}`;
    b.className = `chip${selected ? " on" : ""}`; b.setAttribute("aria-pressed", String(selected));
    b.onclick = () => { if (!selected) { host.onUiSound?.(); choose(host.lastCatalogItem.get(group.name) ?? group.items[0][0]); } };
    tabs.appendChild(b);
  }
  head.appendChild(tabs);
  const grid = document.createElement("div"); grid.className = "catalog-grid";
  grid.setAttribute("role", "group"); grid.setAttribute("aria-label", active.name);
  for (const [id, name] of active.items) {
    const b = document.createElement("button"); b.className = "catalog-item"; b.dataset.item = id; b.dataset.focus = `item:${id}`;
    b.setAttribute("aria-pressed", String(id === current)); b.innerHTML = catalogArt(id);
    const caption = document.createElement("span"); caption.textContent = name; b.appendChild(caption);
    b.onclick = () => { if (id !== current) { host.onUiSound?.(); choose(id); } }; grid.appendChild(b);
  }
  host.panel.append(head, grid);
}

const CAMERA_SVG_BODY = '<path d="M3 7h4l2-3h6l2 3h4a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Z"/><circle cx="12" cy="13" r="4"/>';

export function renderPanel(host: PanelHost) {
  const { panel: p, tools: t, app } = host;
  t.onAutoBearing = undefined;
  p.innerHTML = "";
  const s = t.sel;
  const show = !(t.tool === "erase" || (t.tool === "select" && !s && !t.resident));
  p.style.display = show ? "" : "none";
  if (!show) return;
  if (t.resident) {
    const resident = t.resident;
    const { name, age, job } = villagerProfile(resident.seed);
    p.innerHTML = `<div class="resident"><div><h2>${name}</h2>${job} · Age ${age}</div>
      <button class="chip" title="Street view" aria-label="Street view">
        <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true">
          ${CAMERA_SVG_BODY}
        </svg>
      </button></div>`;
    p.querySelector("button")!.onclick = () => t.onFollow?.(resident);
    return;
  }

  const title = (text: string, legend?: [string, string][]) => {
    const h = document.createElement("div"); h.className = "ph";
    h.innerHTML = `<h2>${text}</h2>` + (legend ? `<div class="leg">${legend.map(([c, l]) => `<span><i style="background:${c}"></i>${l}</span>`).join("")}</div>` : "");
    p.appendChild(h);
  };
  const illustration = (id: string) => p.querySelector(".ph")!.insertAdjacentHTML("afterbegin", catalogArt(id));
  const heading = (label: string, scope = "") => {
    const h = document.createElement("h3"); h.textContent = label;
    if (scope) h.append(Object.assign(document.createElement("small"), { textContent: scope }));
    p.append(h);
  };
  /** one labelled row; returns the control container */
  const row = (label: string) => { const r = document.createElement("div"); r.className = "pr"; r.innerHTML = `<span class="pl">${label}</span><div class="pc"></div>`; p.appendChild(r); return r.querySelector(".pc") as HTMLDivElement; };
  const chip = (container: HTMLElement, content: string, on: boolean, fn: () => void, tip?: string, cls = "") => {
    const b = document.createElement("button"); b.className = `chip${on ? " on" : ""} ${cls}`; b.innerHTML = content; if (tip) b.title = tip;
    b.onclick = () => { host.onUiSound?.(); fn(); };
    b.dataset.focus = `${container.parentElement?.querySelector(".pl")?.textContent ?? "action"}:${tip || content}`;
    if (tip && cls === "ic" && p.classList.contains("inspector")) {
      b.append(tip);
      if (tip !== "Turn ridge") b.setAttribute("aria-pressed", String(on));
    }
    container.appendChild(b); return b;
  };
  const seg = (container: HTMLElement, opts: [string, string, string?][], cur: string, fn: (v: string) => void) => { for (const [v, l, tip] of opts) chip(container, l, v === cur, () => fn(v), tip).setAttribute("aria-pressed", String(v === cur)); };
  const sizeChoices = (type: PropType, scale: number, change: (size: number) => void) => {
    const sizes = propSizes(type);
    if (!sizes) return;
    const container = row("Size");
    for (const [label, size] of Object.entries(sizes))
      chip(container, label, size === scale, () => change(size)).setAttribute("aria-pressed", String(size === scale));
  };
  const walkStyles = (style: WalkStyle, choose: (v: WalkStyle) => void) => {
    const styles = row("Style"); styles.classList.add("walk-styles");
    seg(styles, [["deck", "Deck"], ["rope", "Rope"], ["path", "Cliff path", "Cut a sandstone shelf into the cliff"]], style, v => choose(v as WalkStyle));
  };
  const rail = (checked: boolean, change: (v: boolean) => void) => {
    seg(row("Railing"), [["off", "None"], ["on", "Rope rail", "Timber posts and rope along both sides"]], checked ? "on" : "off", v => {
      if (checked !== (v === "on")) change(v === "on");
    });
  };
  const slider = (container: HTMLElement, min: number, max: number, step: number, val: number, fn: (v: number) => void) => {
    const i = document.createElement("input"); i.type = "range"; i.min = String(min); i.max = String(max); i.step = String(step); i.value = String(val);
    const editing = t.tool === "select" && !!t.sel;
    i.setAttribute("aria-label", container.parentElement!.querySelector(".pl")!.textContent!);
    i.dataset.focus = i.getAttribute("aria-label")!;
    // Returning the thumb to its initial value need not fire change; also catch releases outside the input.
    const unbind = () => window.removeEventListener("pointerup", finish);
    const finish = () => { unbind(); if (editing && app.edits.active && i.isConnected) { app.commit(); host.refresh(); } };
    i.oninput = () => {
      if (editing && !app.edits.active) {
        app.begin(true);
        window.addEventListener("pointerup", finish);
      }
      fn(+i.value);
    };
    i.onchange = i.onpointerup = i.onblur = finish;
    i.onpointercancel = () => { unbind(); if (editing && app.edits.active) { app.cancel(); host.refresh(); } };
    i.onkeydown = e => { if (editing && e.key === "Escape" && app.edits.active) { unbind(); e.stopPropagation(); app.cancel(); host.refresh(); } };
    container.appendChild(i);
    return i;
  };
  const disclosure = (label: string, key: string, open = false) => {
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = label; summary.dataset.focus = key;
    details.open = open; details.append(summary); p.append(details);
    return details;
  };
  const bearing = (angle: number | null, placing = false) => {
    const manual = placing ? disclosure("Adjust rotation", "manual", angle !== null) : null;
    const container = row("Rotation"); container.classList.add("bearing");
    manual?.append(container.parentElement!);
    container.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="none" stroke="currentColor"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3" stroke="currentColor"/><g><path d="M12 3l4 10-4-1-4 1z" fill="var(--acc)"/><path d="M12 21l4-8-4-1-4 1z" fill="currentColor"/></g></svg>';
    const needle = container.querySelector("g")!;
    const degrees = (rad: number) => Math.round(Math.atan2(Math.sin(rad), Math.cos(rad)) * 180 / Math.PI);
    const showAngle = (value: number) => {
      needle.setAttribute("transform", `rotate(${value} 12 12)`);
      input.setAttribute("aria-valuetext", `${(value + 360) % 360} degrees`);
    };
    const input = slider(container, -180, 180, 1, degrees(angle ?? 0), value => {
      showAngle(value);
      const rad = value * Math.PI / 180;
      if (placing) { markAuto(false); t.previewHeading(rad); }
      else t.setBearing(rad);
    });
    showAngle(+input.value);
    if (!placing) return;
    const auto = chip(container, "Auto", false, () => { original = null; t.previewHeading(null); markAuto(true); }, "Follow the shore or dock");
    const markAuto = (on: boolean) => { auto.classList.toggle("on", on); auto.setAttribute("aria-pressed", String(on)); };
    markAuto(angle === null);
    t.onAutoBearing = rot => { input.value = String(degrees(rot)); showAngle(+input.value); };
    let original = angle;
    input.onchange = () => { original = t.placingSpecial ? t.shopHeading : t.houseHeading; };
    const cancel = () => { input.value = String(degrees(original ?? 0)); showAngle(+input.value); markAuto(original === null); t.previewHeading(original); };
    input.onpointercancel = cancel;
    input.onkeydown = e => {
      const current = t.placingSpecial ? t.shopHeading : t.houseHeading;
      if (e.key === "Escape" && current !== original) { e.stopPropagation(); cancel(); }
    };
  };
  const stepper = (container: HTMLElement, val: string, dec: () => void, inc: () => void) => {
    chip(container, "−", false, dec, "", "sq"); const v = document.createElement("span"); v.className = "val"; v.textContent = val; container.appendChild(v); chip(container, "+", false, inc, "", "sq");
  };
  /** variant choices for a landmark: size, cabin, roof, masts, annex / size, arch, dock */
  const variantRows = (pr: Prop, set: (k: string, v: string | number) => void) => {
    const pick = (label: string, key: string, choices: readonly (string | number)[], names: string[]) => {
      const cur = propOpt(pr, key, choices);
      seg(row(label), choices.map((c, i) => [String(c), names[i]] as [string, string]), String(cur), v => set(key, typeof choices[0] === "number" ? +v : v));
    };
    if (pr.type === "hull") {
      pick("Size", "size", HULL_OPTS.size, ["S", "M", "L"]);
      pick("Cabin", "cabin", HULL_OPTS.cabin, ["Low", "Tall", "Stern"]);
      pick("Roof", "roof", HULL_OPTS.roof, ["Gable", "Hip", "Awning"]);
      pick("Masts", "masts", HULL_OPTS.masts, ["0", "1", "2"]);
      pick("Annex", "annex", HULL_OPTS.annex, ["None", "Deck", "Shack"]);
    } else if (pr.type === "grotto") {
      pick("Size", "size", GROTTO_OPTS.size, ["S", "M", "L"]);
      pick("Arch", "arch", GROTTO_OPTS.arch, ["Round", "Tall", "Wide"]);
      if (t.tool === "select") pick("Dock", "dock", GROTTO_OPTS.dock, ["Left", "Right", "Both"]);
      else seg(row("Dock"), [["auto", "Auto"], ["left", "Left"], ["right", "Right"], ["both", "Both"]], String(pr.opts?.dock ?? "auto"), v => set("dock", v));
    } else if (pr.type === "market") {
      const current = MARKET_KEYS[marketVendor(pr.seed, pr.opts?.vendor as string | undefined)];
      seg(row("Vendor"), MARKET_KEYS.map((key, i) => [key, MARKET_VENDORS[i]]), current, key => set("vendor", key));
    }
  };
  const placementVariants = (type: Prop["type"]) => {
    if (type !== "grotto" && type !== "hull" && type !== "market") return;
    const options = disclosure("Customise", "variants", !!Object.keys(t.ghostOpts ?? {}).length);
    variantRows({ type, seed: t.propSeed, opts: t.ghostOpts } as Prop, (key, value) => {
      t.ghostOpts = { ...t.ghostOpts, [key]: value };
      if (value === "auto") delete t.ghostOpts[key];
      host.refresh(); t.updateGhost();
    });
    while (options.nextElementSibling) options.append(options.nextElementSibling);
  };
  const headerAction = (icon: string, label: string, tip: string, fn: () => void) => {
    const head = p.querySelector<HTMLElement>(".ph, .shelf-head")!;
    let box = head.querySelector<HTMLElement>(".ph-actions");
    if (!box && head.classList.contains("ph")) {
      box = document.createElement("div"); box.className = "ph-actions"; head.appendChild(box);
    }
    const button = chip(box ?? head, icon, false, fn, tip, "randomize");
    button.setAttribute("aria-label", label);
    return button;
  };
  const randomize = (fn: () => void) => {
    const die = I('<g transform="rotate(-12 12 12)"><rect x="3" y="3" width="18" height="18" rx="4"/><path stroke-width="3" d="M8 8h.01M16 8h.01M12 12h.01M8 16h.01M16 16h.01"/></g>');
    headerAction(die, "Randomize", "Randomize", fn);
  };
  const copyStyle = (target: NonNullable<typeof s>) => {
    const dropper = I('<path d="M19 3a2.8 2.8 0 0 1 2 4.8L16.5 12.3l1.2 1.2-1.4 1.4-1.2-1.2-6.8 6.8L4 21l.5-4.3 6.8-6.8-1.2-1.2 1.4-1.4 1.2 1.2L17.2 4a2.8 2.8 0 0 1 1.8-1z"/>');
    headerAction(dropper, "Copy style", "Copy style into placement tool (Alt-click)", () => t.sample(target));
  };
  const walkView = (target: { kind: "node" | "edge"; id: string }) => {
    headerAction(I(CAMERA_SVG_BODY), "Street view", "Walk here at eye level", () => t.onWalk?.(target));
  };

  if (t.tool === "select" && s) {
    if (s.kind === "house") {
      const h = app.world.houses.get(s.id); if (!h) return;
      const v = h.volumes[s.vi] ?? h.volumes[0];
      const kind = v.kind ?? "room";
      const part = h.volumes.length > 1 ? `Part ${s.vi + 1} of ${h.volumes.length}` : "";
      const art = volumePreset(v);
      title(`${HOUSE_PRESETS[art].label}${part ? ` <small>${part}</small>` : ""}`,
        [["#fff1c9", "stretch"], ["#8fd3f0", "move"], ["#e6a676", "floors"]]);
      illustration(art);
      copyStyle(s);
      randomize(() => t.houseEdit("reroll"));
      heading("Colours & walls", part && "Whole house");
      const g = document.createElement("div"); g.className = "sws";
      PALETTES.forEach((pal, i) => {
        const d = chip(g, pal.name, h.palette === i, () => t.houseEdit("palette", i), pal.name, "sw");
        d.style.setProperty("--wall", pal.wall); d.style.setProperty("--trim", pal.trim);
        d.setAttribute("aria-pressed", String(h.palette === i));
      });
      p.appendChild(g);
      const walls = row("Walls");
      for (const [value, name] of [["plaster", "Plaster"], ["plank", "Plank"], ["stone", "Stone"]]) {
        const b = chip(walls, `<i class="sample ${value}"></i>${name}`, h.style === value, () => t.houseEdit("style", value), name);
        b.setAttribute("aria-pressed", String(h.style === value));
      }
      if (kind !== "lookout") {
        heading("Roof", part);
        const r = row("Shape"); r.classList.add("samples");
        for (const k of ["gable", "hip", "flat", "shed"]) chip(r, ROOF[k], v.roof === k, () => t.houseEdit("roof", k), { gable: "Gable", hip: "Hip", flat: "Flat terrace", shed: "Lean-to" }[k], "ic");
        chip(r, I('<path d="M4 12a8 8 0 0 1 14-5l2 2M20 12a8 8 0 0 1-14 5l-2-2"/><path d="M20 4v5h-5M4 20v-5h5"/>'), false, () => t.houseEdit("ridge"), "Turn ridge", "ic");
        if (v.roof !== "flat") {
          const fine = disclosure("Fine-tune roof", "fine");
          slider(row("Pitch"), 0.5, 1.6, 0.05, v.pitch, x => t.houseEdit("pitch", x));
          slider(row("Curve"), -1, 1, 0.05, v.curve, x => t.houseEdit("curve", x));
          slider(row("Eaves"), 0.05, 0.45, 0.01, v.overhang, x => t.houseEdit("overhang", x));
          while (fine.nextElementSibling) fine.append(fine.nextElementSibling);
        }
      }
      heading("Structure");
      bearing(h.frame?.rot ?? 0);
      stepper(row(part ? `Part ${s.vi + 1} floors` : "Floors"), String(v.floors), () => t.houseEdit("floors", -1), () => t.houseEdit("floors", 1));
      const base = disclosure("Foundation options", "foundation");
      const fr = row(part ? "House base" : "Base"); fr.classList.add("samples", "foundation");
      base.append(fr.parentElement!);
      if (h.benchY !== undefined) {
        const note = document.createElement("small");
        note.innerHTML = "<b>Cliff terrace</b><br>Changing the base removes the terrace.";
        fr.appendChild(note);
      }
      for (const k of ["auto", "stilts", "rock", "keyed"]) chip(fr, FOUND[k], h.benchY === undefined && h.foundation === k, () => t.houseEdit("foundation", k), { auto: "Auto", stilts: "Stilts", rock: "Rock outcrop", keyed: "Stone plinth" }[k], "ic");
      seg(row("+ Wing"), [["room", "Room"], ["shed", "Lean-to"], ["tower", "Tower"], ["lookout", "Lookout"]], "", v2 => t.houseEdit("wing", v2));
      heading("Decorations", part && "Whole house");
      const dr = row("Details"); dr.classList.add("samples");
      chip(dr, I('<path d="M5 4h5v16H5zM14 4h5v16h-5z"/><path d="M5 9h5M14 9h5M5 14h5M14 14h5"/>'), h.shutters, () => t.houseEdit("toggle", "shutters"), "Shutters", "ic");
      chip(dr, I('<path d="M4 14h16l-2 6H6z"/><circle cx="8" cy="10" r="2"/><circle cx="16" cy="10" r="2"/><circle cx="12" cy="8" r="2"/>'), h.boxes, () => t.houseEdit("toggle", "boxes"), "Flower boxes", "ic");
      chip(dr, I('<path d="M3 8h18l-2 5H5z"/><path d="M5 13v7M19 13v7"/>'), h.awning, () => t.houseEdit("toggle", "awning"), "Awnings", "ic");
    } else if (s.kind === "node") {
      const n = app.world.nodes.get(s.id); if (!n) return;
      title(app.world.edgesOf(n.id).some(e => e.style === "path") ? "Path point" : "Post", [["#8fd3f0", "move"], ["#e6a676", "height"], ["#fff1c9", "extend"]]);
      walkView(s);
      stepper(row("Height"), n.y.toFixed(2), () => host.nodeEdit(s.id, "y", -0.25), () => host.nodeEdit(s.id, "y", 0.25));
      seg(row("Landing"), [["0", "Auto"], ["1", "S"], ["1.5", "L"]], String(n.pad), v2 => host.nodeEdit(s.id, "pad", +v2));
    } else if (s.kind === "edge") {
      const e = app.world.edges.get(s.id); if (!e) return;
      const run = app.ops.walkRun(e.id);
      title("Walkway", [["#8fd3f0", "move ends"]]);
      walkView(s);
      copyStyle(s);
      walkStyles(e.style, v => host.edgeEdit(s.id, "style", v));
      slider(row("Width"), 0.7, 2, 0.1, e.width, x => host.edgeEdit(s.id, "width", x));
      if (e.style !== "rope") rail(e.rail, v => host.edgeEdit(s.id, "rail", v));
      if (run.length > 1) {
        seg(row("Apply"), [["span", "This span"], ["run", `Apply to run (${run.length})`]], host.edgeRun ? "run" : "span", v => host.setEdgeRun(v === "run"));
      }
    } else if (s.kind === "prop") {
      const pr = app.world.props.get(s.id); if (!pr) return;
      title(pr.type === "market" ? `${MARKET_VENDORS[marketVendor(pr.seed, pr.opts?.vendor as string | undefined)]}'s market` : PROP_INFO[pr.type].label);
      illustration(pr.type);
      const regrow = (patch: Partial<Pick<Prop, "seed" | "opts" | "scale">>) => {
        app.begin();
        const result = app.ops.reviseProp(pr.id, patch);
        if (!result.ok) { app.cancel(); host.toast(result.why); host.refresh(); return; }
        app.recordChange(result.change); t.refreshHandles(); t.refreshHighlight(); host.refresh();
      };
      copyStyle(s);
      randomize(() => regrow({ seed: Math.random(), opts: undefined }));
      variantRows(pr, (k, v) => regrow({ opts: { ...pr.opts, [k]: v } }));
      if (isShop(pr.type)) bearing(pr.rot);
      sizeChoices(pr.type, pr.scale ?? 1, scale => regrow({ scale }));
      if (pr.type === "palm") {
        // live sliders: one undo step per gesture
        const live = (patch: Partial<Pick<Prop, "rot" | "scale" | "opts">>) => {
          const result = app.ops.reviseProp(pr.id, patch);
          if (result.ok) app.recordChange(result.change); else host.toast(result.why);
        };
        const option = (key: string, value: number) => live({ opts: { ...app.world.props.get(pr.id)?.opts, [key]: value } });
        slider(row("Turn"), 0, 360, 5, ((pr.rot * 180 / Math.PI) % 360 + 360) % 360, v => live({ rot: v * Math.PI / 180 }));
        slider(row("Size"), 0.6, 1.6, 0.05, pr.scale ?? 1, v => live({ scale: v }));
        slider(row("Height"), 0.6, 1.6, 0.05, +(pr.opts?.height ?? 1), v => option("height", v));
        slider(row("Lean"), 0, 1.4, 0.05, pr.opts?.lean !== undefined ? +pr.opts.lean : 0.6, v => option("lean", v));
      }
    }
    return;
  }

  switch (t.tool) {
    case "house": {
      const choose = (v: string) => { t.buildingChoice = v; if (v in HOUSE_PRESETS) t.preset = v; t.houseSample = null; t.houseHeading = t.shopHeading = null; t.ghostOpts = {}; host.refresh(); t.updateGhost(); };
      buildCatalog(host, "Buildings", BUILDINGS, t.buildingChoice, choose);
      if (!t.placingSpecial || isShop(t.placingType)) {
        bearing(t.placingSpecial ? t.shopHeading : t.houseHeading, true);
      }
      randomize(() => t.randomizePreview());
      if (t.placingSpecial) placementVariants(t.placingType);
      break;
    }
    case "walk":
      title("Walkways");
      walkStyles(t.walkStyle, v => { t.walkStyle = v; t.walkWidthOverride = null; t.updateGhost(); host.refresh(); });
      if (t.walkStyle !== "rope") rail(t.walkRail, v => { t.walkRail = v; t.updateGhost(); host.refresh(); });
      if (t.chain) chip(p.querySelector(".ph")!, "Finish", false, () => t.endChain());
      break;
    case "terrain":
      title("Terrain");
      seg(row("Mode"), [["raise", "Raise"], ["lower", "Lower"], ["flatten", "Flat"], ["smooth", "Smooth"]], t.terrainOp, v => { t.terrainOp = v as any; host.refresh(); });
      slider(row("Brush"), 0.5, 6, 0.5, t.brush, x => t.setBrush(x));
      break;
    case "paint": {
      title("Paint");
      const PAINT: [string, string, string][] = [["path", "#c2a276", "Sandy path"], ["cobble", "#9d8f7a", "Cobbles"], ["greenery", "#7c9648", "Greenery"], ["sand", "#e3c795", "Sand"], ["erase", "transparent", "Clear"]];
      const r = row("Surface");
      for (const [k, c, tip] of PAINT) {
        const b = chip(r, `<i class="dot" style="background:${c}${k === "erase" ? ";border:1.5px dashed var(--dim)" : ""}"></i>`, t.paintType === k, () => { t.paintType = k as any; host.refresh(); }, tip, "ic");
        b.setAttribute("aria-label", tip);
        b.setAttribute("aria-pressed", String(t.paintType === k));
      }
      slider(row("Brush"), 0.5, 6, 0.5, t.brush, x => t.setBrush(x));
      break;
    }
    case "prop": {
      buildCatalog(host, "Props", PROPS, t.propType, v => { t.propType = v as PropType; t.ghostOpts = {}; host.refresh(); t.updateGhost(); });
      sizeChoices(t.propType, t.propScales.get(t.propType) ?? 1, size => { t.propScales.set(t.propType, size); t.updateGhost(); host.refresh(); });
      randomize(() => t.randomizePreview());
      placementVariants(t.propType);
      break;
    }
  }
}
