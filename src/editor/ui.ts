import { catalogArt } from "./catalog-art.ts";
import type { Ambience } from "./sound.ts";
import { QUALITY_KEY, SHADING_KEY, type App } from "./app.ts";
import { Tools, ToolId, HOUSE_PRESETS } from "./tools/tools.ts";
import { PALETTES } from "../model/house-model.ts";
import { PROP_INFO, ROCK_SIZES } from "../model/prop-rules.ts";
import { MARKET_VENDORS, MARKET_KEYS, marketVendor } from "../geometry/shops/shops.ts";
import { formatHour } from "../scene/lighting.ts";
import { type WalkStyle, type PropType, type Prop, propOpt } from "../model/world.ts";
import { GROTTO_OPTS } from "../model/grotto.ts";
import { isShop, isGreenery, HULL_OPTS } from "../model/shop-rules.ts";
import { type CoveKind, COVES } from "../model/coves.ts";
import { CROWDS, CROWD_KEY } from "../model/villagers.ts";

// Hand-inked chart glyphs: slightly uneven strokes, drawn to sit on paper.
const ICON: Record<string, string> = {
  select: '<path d="M6 3.5l12.5 8.2-5.6 1.1-2.9 5.7z"/><path d="M12.9 12.8l4 5.4"/>',
  house: '<path d="M2 10l7-6 8 1 5 6-11 .4L7 7m-3 3v7l15-.4V11M7 17v4m9-4v4M2 21q3-1 6 0t6 0 7 0M7 13v1m4-1v3m4-3h2"/><path d="M10 6l3 3m1-3 3 3" stroke-width="1"/>',
  walk: '<path d="M2.5 11.2h19"/><path d="M2.5 13.6h19"/><path d="M5 13.6v6.6M11.9 13.6v6.2M18.8 13.6v6.6"/><path d="M2.6 20.8c2 .9 3.6-.8 5.6 0s3.8.9 5.8 0 3.7-.8 7.4.2" stroke-width="1.2"/>',
  terrain: '<path d="M2.5 19.5l6.4-11.3 3.6 5.4 2.6-3.4 6.6 9.3z"/><path d="M6.6 15.6c1.3-.6 2.7-.4 4 .5M14.4 15.2c1-.4 1.9-.4 2.8.2" stroke-width="1.2"/>',
  paint: '<path d="M14.7 4.2l5 5-7.6 7.6-5-5z"/><path d="M7.1 11.8c-2.5.4-3.4 2.4-3.6 4.8-.1 1.6-.9 2.7-1.9 3.3 3.5.6 6.7-.2 7.9-2.8.5-1.1.6-2 .6-2.3"/>',
  prop: '<path d="M12.4 21V10.8c-.2-2.2.4-4 1.2-5.5"/><path d="M13.4 6.4c-2.5-2.2-5.8-2.4-8.6-.8 3 .3 5.3 1.1 7 3"/><path d="M13.6 6.2c2.6-1.6 5.6-1.4 7.6.6-2.8-.2-5 .4-6.7 1.8"/><path d="M13.3 6.6c-.8 2.8-2.6 4.7-5 5.8M13.8 6.6c1.8 1.7 2.6 3.8 2.4 6.2"/>',
  erase: '<path d="M5.2 5.4l13.4 13.2M18.8 5.2L5.4 18.8"/>',
  undo: '<path d="M8.8 14.6L4.2 9.8l4.8-4.6"/><path d="M4.4 9.8h9.4c3.6 0 6 2.4 6 5.4s-2.4 5.3-6 5.3h-3.2"/>',
  redo: '<path d="M15.2 14.6l4.6-4.8-4.8-4.6"/><path d="M19.6 9.8h-9.4c-3.6 0-6 2.4-6 5.4s2.4 5.3 6 5.3h3.2"/>',
  help: '<path d="M9 8.6c.3-2 1.6-3.2 3.3-3.2 2 0 3.4 1.3 3.4 3 0 2.6-3.4 2.7-3.6 5.6"/><circle cx="12.1" cy="18.4" r=".6" fill="currentColor"/>',
  menu: '<path d="M4.4 7.2c5-.4 10.1.3 15.2-.2M4.2 12.1c5.2.3 10.4-.3 15.6 0M4.5 17c5 .2 10-.3 15 .1"/>',
  play: '<path d="M7.6 5.2l11 6.8-11 6.8z"/>', pause: '<path d="M8.6 5.4v13.2M15.4 5.6v13"/>',
};
const svg = (k: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${ICON[k]}</svg>`;

const TOOLS: { id: ToolId; label: string; tab: string; key: string }[] = [
  { id: "select", label: "Select & edit", tab: "Select", key: "1" },
  { id: "house", label: "Buildings", tab: "Buildings", key: "2" },
  { id: "walk", label: "Walkways", tab: "Walkways", key: "3" },
  { id: "terrain", label: "Shape terrain", tab: "Land", key: "4" },
  { id: "paint", label: "Paint ground", tab: "Paint", key: "5" },
  { id: "prop", label: "Props & boats", tab: "Props", key: "6" },
  { id: "erase", label: "Remove", tab: "Remove", key: "7" },
];

type CatalogGroup = { name: string; items: [string, string][] };
const BUILDINGS: CatalogGroup[] = [
  { name: "Homes", items: Object.entries(HOUSE_PRESETS).map(([id, p]) => [id, p.label]) },
  { name: "Shops", items: [["market", "Market"], ["boatyard", "Boatyard"], ["bakery", "Bakery"],
    ["netYard", "Net yard"], ["bathhouse", "Bathhouse"], ["storehouse", "Storehouse"]] },
  { name: "Landmarks", items: [["hull", "Hull tavern"], ["lighthouse", "Lighthouse"]] },
];
const propGroup = (name: string, ids: PropType[]): CatalogGroup => ({ name, items: ids.map(id => [id, PROP_INFO[id].label]) });
const PROPS = [propGroup("Green", ["palm", "bougainvillea", "scrub", "rock"]), propGroup("Dock", ["barrels", "crates", "lantern", "nets", "laundry", "crane"]),
  propGroup("Boats", ["rowboat", "sloop"]), propGroup("Market", ["fruitGarland", "pennant"]), propGroup("Places", ["grotto"])];

/** A few words for the hour, shown under the clock. */
function partOfDay(h: number) {
  h = ((h % 24) + 24) % 24;
  return h < 5 ? "small hours" : h < 7 ? "dawn" : h < 11 ? "morning" : h < 13 ? "noon" : h < 17 ? "afternoon" : h < 19.5 ? "dusk" : "night";
}

const GRAIN = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.65' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 .35 0 0 0 0 .26 0 0 0 0 .16 0 0 0 .2 0'/%3E%3C/filter%3E%3Crect width='160' height='160' filter='url(%23n)'/%3E%3C/svg%3E")`;

export function injectStyles() {
  const css = `
  :root {
    --paper: #ece0c4; --paper2: #e2d3b1; --paper3: #d6c39b; --ink: #2d2219; --dim: #604e3a; --rule: rgba(45,34,25,.55); --hair: rgba(45,34,25,.22);
    --acc: #9d4326; --acc-ink: #f6ead0; --sea: #2f5e6c;
    --display: "IM Fell English", "Iowan Old Style", Georgia, serif; --sc: "IM Fell English SC", Georgia, serif;
    --body: "Alegreya Sans", "Gill Sans", "Trebuchet MS", sans-serif; --small: "Alegreya Sans SC", "Gill Sans", sans-serif;
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; overflow: hidden; background: #0b2a36; font-family: var(--body); color: var(--ink); -webkit-user-select: none; user-select: none; }
  canvas { display: block; touch-action: none; }
  #loading, #fallback { position: fixed; inset: 0; display: grid; place-items: center; font: italic 22px var(--display); color: var(--ink); background: ${GRAIN}, radial-gradient(#f1e7cf, #d9c69f); z-index: 50; text-align: center; }
  #fallback p { max-width: 420px; color: var(--dim); font: 15px/1.5 var(--body); }
  .ui { position: fixed; z-index: 10; }
  .card { background: linear-gradient(155deg, #fbf2db, var(--paper)); border: 1px solid #66462359; border-radius: 6px; box-shadow: 0 3px 10px #22170c33; }
  #brand { top: 16px; left: 18px; pointer-events: none; background: none; border: 0; box-shadow: none; color: #fff5d8; text-shadow: 0 1px 3px #291a12, 0 0 6px #291a12; }
  #brand h1 { margin: 0; font: 400 28px/1 var(--display); letter-spacing: .01em; display: flex; align-items: center; gap: 8px; }
  #brand h1 svg { width: 20px; height: 20px; color: inherit; filter: drop-shadow(0 1px 2px #291a12); }
  #brand span { display: block; margin-top: 2px; font: 14px/1.1 var(--sc); color: inherit; letter-spacing: .03em; }
  #workbench { bottom: max(12px, env(safe-area-inset-bottom)); left: 0; right: 0; margin: auto; width: min(476px, calc(100% - 16px)); display: flex; flex-direction: column-reverse; }
  #toolbar { position: relative; display: flex; padding: 3px 6px; gap: 1px; }
  #workbench:has(.shelf) #toolbar { border-radius: 0 0 6px 6px; border-top: 0; background: var(--paper); }
  #workbench:has(.shelf) #toolbar::before { content: ""; position: absolute; inset: 0 10px auto; height: 1px; background: var(--hair); }
  #workbench:has(.shelf) .tb.on::before { content: ""; position: absolute; inset: -6px 0 auto; height: 8px; background: var(--paper); }
  #panel.shelf { position: static; width: 100%; max-height: min(42dvh, 340px); padding: 10px 12px; overscroll-behavior: contain; border-radius: 6px 6px 0 0; border-bottom: 0; box-shadow: 0 -4px 9px #22170c22; }
  .shelf-head { display: flex; align-items: baseline; justify-content: space-between; flex-wrap: wrap; gap: 4px 10px; padding-bottom: 6px; border-bottom: 1px solid var(--hair); }
  .catalog-groups { display: flex; flex-wrap: wrap; gap: 2px; }
  .catalog-groups .chip { border: 0; border-bottom: 2px solid transparent; background: transparent; }

  .catalog-grid { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 4px; padding-top: 7px; }
  .catalog-item { min-width: 0; padding: 3px 1px; border: 1px solid transparent; border-radius: 2px; display: grid; justify-items: center; align-content: start; background: transparent; color: var(--ink); font: 500 13px/1.1 var(--body); overflow-wrap: anywhere; cursor: pointer; }
  .catalog-item svg { width: min(100%, 54px); height: 40px; }
  .catalog-item:hover, .catalog-groups .chip:hover { background: rgba(255,250,235,.75); }
  .catalog-item[aria-pressed=true] { border-bottom: 3px solid var(--acc); background: #fff7e4; font-weight: 700; }
  .catalog-item:focus-visible, .sw:focus-visible { outline: 2px dashed var(--acc); outline-offset: 0; }
  #panel.shelf .pa { margin-top: 5px; padding-top: 4px; }
  #panel.shelf .pr { margin: 4px 0 0; }
  .tb { position: relative; width: 44px; height: 44px; border: 0; border-radius: 2px; background: transparent; color: var(--ink); display: grid; place-items: center; cursor: pointer; padding: 0; }
  .tb svg { width: 22px; height: 22px; }
  .tb:hover { background: rgba(45,34,25,.08); }
  .tb:focus-visible, .chip:focus-visible, .btn:focus-visible, .dial:focus-visible { outline: 2px dashed var(--acc); outline-offset: 1px; }
  #toolbar .tb { flex: 1; min-width: 0; height: 52px; grid-template-rows: 26px 14px; align-content: center; gap: 1px; transition: transform .12s, background .12s; }
  #toolbar .tb .n { font: 500 12px/1 var(--small); letter-spacing: .03em; color: var(--dim); }
  #toolbar .tb .k { position: absolute; left: 6px; top: 4px; font: 10px var(--sc); color: var(--dim); opacity: .8; }
  #toolbar .tb.on, .catalog-groups .chip.on { background: transparent; border-color: transparent; color: var(--acc); }
  #toolbar .tb.on::after, .catalog-groups .chip.on::after { content: ""; position: absolute; inset: auto 12% 0; height: 3px; background: currentColor; transform: rotate(-1.5deg); border-radius: 50% 20%; }
  #toolbar .tb .n { font: 600 13px/1 var(--body); color: inherit; }
  #toolbar .tb .k { left: 2px; opacity: 1; }
  .catalog-groups .chip { position: relative; min-height: 34px; }
  #panel { right: 16px; top: 68px; width: 248px; max-height: calc(100vh - 190px); overflow: auto; padding: 11px 14px 13px; }
  #panel .ph { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin-bottom: 8px; padding-bottom: 5px; border-bottom: 1px solid var(--rule); }
  #panel h2 { margin: 0; font: 400 20px/1.1 var(--display); }
  #panel h2 small { font: italic 13px var(--display); color: var(--dim); }
  .leg { display: flex; gap: 7px; font: 12px var(--small); color: var(--dim); }
  .leg i { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 3px; border: 1px solid var(--ink); }
  .pr { display: grid; grid-template-columns: 64px 1fr; align-items: center; gap: 6px; margin: 6px 0; }
  .pl { font: 500 12px var(--small); color: var(--dim); letter-spacing: .02em; }
  .pc { display: flex; flex-wrap: wrap; align-items: center; gap: 3px; }
  .chip { border: 1px solid transparent; min-height: 30px; background: #fff9e858; color: var(--ink); border-radius: 2px; padding: 3px 7px 4px; font: 500 13px var(--body); cursor: pointer; line-height: 1.15; }
  .walk-styles .chip { padding-inline: 4px; white-space: nowrap; }
  .chip:hover { border-color: var(--ink); background: rgba(255,250,235,.8); }
  .chip.on { color: var(--acc); border-bottom: 2px solid currentColor; font-weight: 700; }
  .chip.ic { padding: 3px; width: 29px; height: 27px; display: grid; place-items: center; }
  .chip.ic svg { width: 18px; height: 18px; }
  .chip.sq { width: 25px; padding: 2px 0; font-size: 15px; }
  .chip.warn, .btn.warn { color: #9c2f1a; }
  .chip.warn:hover, .btn.warn:hover { background: #9c2f1a; color: var(--acc-ink); border-color: var(--ink); }
  .dot { display: block; width: 15px; height: 15px; border-radius: 50%; border: 1px solid var(--ink); }
  .val { min-width: 40px; text-align: center; font: 15px var(--display); }
  .pa { display: flex; gap: 4px; justify-content: flex-end; margin-top: 10px; padding-top: 8px; border-top: 1px dashed var(--rule); }
  #panel.inspector { width: 314px; overscroll-behavior: contain; }
  #panel.inspector .ph { display: grid; grid-template-columns: 62px 1fr; align-items: center; gap: 2px 10px; }
  .inspector .ph svg { width: 62px; height: 44px; grid-row: 1 / 3; }
  .inspector h3 { display: flex; align-items: baseline; justify-content: space-between; font: 17px var(--display); margin: 10px 0 4px; }
  .inspector h3 small, .inspector .pl, .inspector .leg { color: var(--dim); font: 500 13px var(--body); }
  .inspector .pr { grid-template-columns: 56px minmax(0, 1fr); }
  .inspector .pr:has(.samples) { display: block; }
  .inspector .pr:has(.samples:not(.foundation)) .pl { display: none; }
  .inspector .chip { padding: 4px; }
  .inspector .samples { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; align-items: stretch; }
  .samples:has(small) { grid-template-columns: repeat(4, 1fr); }
  .samples small { grid-column: 1 / -1; grid-row: 1; }
  .samples:has(small) .chip { grid-row: 2; }
  .inspector .chip.ic { width: auto; min-width: 0; height: auto; padding: 3px 1px; font-size: 12px; }
  .inspector .chip.ic svg { width: 24px; height: 22px; }
  .inspector summary { cursor: pointer; color: var(--sea); font: 600 14px/2.2 var(--body); }
  .inspector .pa { justify-content: start; }
  .inspector .ph + .pa { border: none; padding-top: 0; }
  .inspector summary:focus-visible, input[type=range]:focus-visible { outline: 2px dashed var(--sea); }
  .inspector .warn { margin-left: auto; }
  .sws { display: grid; grid-template-columns: repeat(4, 1fr); gap: 4px; }
  .sws .chip { background: none; padding: 2px; }
  .sws .chip.on { box-shadow: inset 0 -2px var(--acc); }
  .sws .chip::before { content: ""; display: block; height: 15px; background: linear-gradient(105deg, var(--wall) 68%, var(--trim) 69%); border: 1px solid var(--hair); margin-bottom: 2px; }
  .sample { display: inline-block; width: 12px; height: 13px; vertical-align: middle; margin-right: 3px; border: 1px solid var(--rule); background: #f7dbb6; }
  .plank { background: repeating-linear-gradient(#a36c46 0 1px, #deb17e 1px 4px); }
  .stone { background: linear-gradient(90deg, transparent 45%, #856f58 45% 55%, transparent 55%), repeating-linear-gradient(#856f58 0 1px, #ccbfa3 1px 6px); }
  .lbl { font: 13px var(--small); color: var(--dim); margin: 12px 0 6px; }
  .seg { display: flex; flex-wrap: wrap; gap: 4px; }
  .btn { border: 1px solid transparent; background: transparent; color: var(--ink); border-radius: 2px; padding: 5px 9px; font: 500 15px var(--body); cursor: pointer; }
  .btn:hover { border-color: var(--rule); background: rgba(255,250,235,.6); }
  .btn.on { background: var(--acc); color: var(--acc-ink); border-color: var(--ink); }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px; }
  .row { display: flex; align-items: center; gap: 8px; margin: 6px 0; font-size: 13px; }
  .row b { width: 34px; text-align: right; font-weight: 500; color: var(--dim); }
  /* sliders: an inked rule with a terracotta bead */
  input[type=range] { -webkit-appearance: none; appearance: none; background: transparent; height: 18px; margin: 0; cursor: pointer; }
  .pc.bearing { flex-wrap: nowrap; gap: 9px; }
  .bearing input[type=range] { min-width: 0; min-height: 30px; touch-action: none; }
  .bearing svg { width: 23px; height: 23px; flex-shrink: 0; color: var(--sea); }
  .pc input[type=range], .row input[type=range] { width: 100%; flex: 1; }
  input[type=range]::-webkit-slider-runnable-track { height: 2px; background: var(--ink); border-radius: 1px; }
  input[type=range]::-moz-range-track { height: 2px; background: var(--ink); }
  input[type=range]::-webkit-slider-thumb { -webkit-appearance: none; width: 13px; height: 13px; margin-top: -5.5px; border-radius: 50%; background: var(--acc); border: 1.5px solid var(--ink); }
  input[type=range]::-moz-range-thumb { width: 11px; height: 11px; border-radius: 50%; background: var(--acc); border: 1.5px solid var(--ink); }
  #top { top: 14px; right: 16px; padding: 4px 6px; display: flex; gap: 0; }
  #top .tb { width: 38px; height: 38px; }
  /* clock: an almanac dial, day above the horizon and night below */
  #time { right: 16px; bottom: 16px; border-radius: 32px 8px 8px 32px; padding: 3px 12px 3px 4px; display: flex; align-items: center; gap: 8px; }
  #time .tb { width: 32px; height: 32px; }
  #time .tb svg { width: 18px; height: 18px; }
  .dial { width: 58px; height: 58px; order: -1; cursor: grab; touch-action: none; border-radius: 50%; }
  .dial:active { cursor: grabbing; }
  .dial svg { width: 100%; height: 100%; display: block; overflow: visible; }
  #time .t { display: flex; flex-direction: column; min-width: 76px; }
  #time .t b { font: 400 19px/1 var(--display); }
  #time .t i { font: italic 14px/1.2 var(--display); color: var(--dim); }
  #top, #hint { background: #fff3dce8; border: 0; }
  #hint, #toast { left: 50%; transform: translateX(-50%); padding: 7px 14px; font: 500 15px/1.25 var(--body); text-align: center; pointer-events: none; }
  #hint { top: 18px; max-width: min(640px, calc(100vw - 400px)); }
  #toast { top: 86px; width: max-content; max-width: 85vw; border-radius: 4px; background: #33291eef; color: #fff4da; opacity: 0; transition: opacity .2s; }
  #toast.on { opacity: 1; }
  #menu .btn { min-height: 36px; }
  @media (max-width: 760px) { #toast { top: 126px; } }
  body.noui .ui:not(#toast) { display: none !important; }
  #help { inset: 0; display: none; place-items: center; background: rgba(12,26,32,.5); z-index: 30; }
  #help.on { display: grid; }
  #ask { inset: 0; display: grid; place-items: center; background: rgba(12,26,32,.5); z-index: 40; }
  #ask .card { width: min(400px, 90vw); padding: 18px 22px 16px; transform: rotate(-.4deg); }
  #ask h2 { margin: 0 0 6px; font: 400 26px var(--display); }
  #ask p { margin: 0 0 14px; color: var(--dim); font: italic 15.5px/1.4 var(--display); }
  #ask .row { display: flex; justify-content: flex-end; gap: 8px; }
  #ask .btn { border-color: var(--rule); }
  #help .card { width: min(660px, 92vw); padding: 22px 26px; max-height: 86vh; overflow: auto; transform: rotate(-.4deg); }
  #help h2 { margin: 0 0 10px; font: 400 30px var(--display); }
  #help table { width: 100%; border-collapse: collapse; font-size: 14.5px; line-height: 1.4; }
  #help td { padding: 6px 4px; border-bottom: 1px dotted var(--rule); vertical-align: top; }
  #help td:first-child { width: 36%; font: italic 15.5px var(--display); color: var(--ink); }
  #help p { color: var(--dim); font: italic 15px var(--display); margin: 14px 0 0; }
  kbd { font: 700 12px/1 var(--body); background: rgba(255,250,235,.7); border: 1px solid var(--ink); border-bottom-width: 2px; border-radius: 2px; padding: 1px 5px 2px; color: var(--ink); }
  #menu { top: 66px; max-height: calc(100dvh - 78px); overflow-y: auto; right: 16px; padding: 8px 8px 9px; display: none; flex-direction: column; gap: 0; min-width: 210px; z-index: 20; }
  #menu.on { display: flex; }
  #menu .btn { flex-shrink: 0; text-align: left; }
  #menu .mh { font: 400 18px var(--display); padding: 2px 8px 4px; border-bottom: 1px solid var(--rule); margin-bottom: 3px; }
  #menu .sep { height: 0; border-top: 1px dashed var(--rule); margin: 5px 4px; }
  @media (min-width: 761px) and (max-width: 960px) { #time { bottom: auto; top: 68px; } #panel:not(.shelf) { top: 169px; } }
  @media (max-width: 760px) {
    #toolbar { padding: 2px; }
    #toolbar .tb .n { font-size: clamp(10px, 2.9vw, 12px); }
    .chip, .pc input[type=range] { min-height: 36px; }
    .catalog-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .catalog-item { grid-template-columns: auto 1fr; align-items: center; text-align: left; gap: 2px; }
    .catalog-item svg { width: 36px; }
    #toolbar .tb .k { display: none; }
    #panel:not(.shelf) { top: auto; bottom: 84px; right: 8px; left: 8px; width: auto; max-height: 38vh; }
    #hint { display: none; }
    #time { bottom: auto; top: 66px; right: 12px; padding: 3px 8px 3px 4px; }
    .dial { width: 44px; height: 44px; }
    #time .t i { display: none; }
    #time .t { min-width: 0; }
    #time .t b { font-size: 16px; }
    #brand span { display: none; }
  }`;
  const s = document.createElement("style"); s.textContent = css; document.head.appendChild(s);
}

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

  constructor(private app: App, private tools: Tools, private cam: { tour: () => void; orbit: (d: number) => void; zoom: (d: number) => void; reset: () => void }, private sound?: Ambience) {
    injectStyles();
    const el = (html: string) => { const d = document.createElement("div"); d.innerHTML = html.trim(); const n = d.firstElementChild as HTMLDivElement; document.body.appendChild(n); return n; };
    el(`<div id="brand" class="ui card"><h1><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M12 1.5l2.4 8.1 8.1 2.4-8.1 2.4-2.4 8.1-2.4-8.1-8.1-2.4 8.1-2.4z"/><path d="M12 1.5v21M1.5 12h21" stroke-width=".7"/></svg>Grotto</h1><span>a cove village builder</span></div>`);
    const dock = el(`<div id="workbench" class="ui"></div>`);
    const tb = document.createElement("div"); tb.id = "toolbar"; tb.className = "card"; dock.appendChild(tb);
    for (const t of TOOLS) {
      const b = document.createElement("button");
      b.className = "tb"; b.setAttribute("aria-label", t.label); b.innerHTML = `${svg(t.id)}<span class="n">${t.tab}</span><span class="k">${t.key}</span>`;
      b.onclick = () => tools.setTool(t.id);
      tb.appendChild(b); this.toolBtns.set(t.id, b);
    }
    const top = el(`<div id="top" class="ui card"></div>`);
    const tbtn = (icon: string, tip: string, fn: () => void) => { const b = document.createElement("button"); b.className = "tb"; b.title = tip; b.innerHTML = svg(icon); b.onclick = fn; top.appendChild(b); return b; };
    tbtn("undo", "Undo (Ctrl+Z)", () => this.undo());
    tbtn("redo", "Redo (Ctrl+Shift+Z)", () => this.redo());
    tbtn("help", "Controls & shortcuts (?)", () => this.toggleHelp());
    tbtn("menu", "Cove menu", () => this.menu.classList.toggle("on"));
    this.menu = el(`<div id="menu" class="ui card"></div>`);
    const mbtn = (label: string, fn: () => void) => { const b = document.createElement("button"); b.className = "btn"; b.textContent = label; b.onclick = () => { this.menu.classList.remove("on"); fn(); }; this.menu.appendChild(b); };
    const mhead = (t: string) => { const d = document.createElement("div"); d.className = "mh"; d.textContent = t; this.menu.appendChild(d); };
    const fresh = (kind: CoveKind, seed: number) => {
      app.begin(); app.newCove(kind, seed); app.markAll(); tools.select(null);
      const name = COVES.find(c => c.kind === kind)!.name;
      this.toast(`${name} · seed ${seed}`);
    };
    const newSeed = () => 1 + Math.floor(Math.random() * 99999);
    mhead("New cove");
    for (const c of COVES) { mbtn(c.name, () => fresh(c.kind, c.kind === "classic" ? 0 : newSeed())); this.menu.lastElementChild!.setAttribute("title", c.kind === "classic" ? `${c.blurb}, with the starter village` : `${c.blurb}, with a small village`); }
    mbtn("Reroll this land", () => fresh(app.cove.kind, newSeed()));
    this.menu.lastElementChild!.setAttribute("title", "Same preset, new seed. Replaces everything you've built (undo brings it back).");
    this.menu.appendChild(Object.assign(document.createElement("div"), { className: "sep" }));
    mbtn("Clear all buildings…", async () => {
      if (!await this.ask("Clear all buildings?", "Every house, walkway, boat and landmark goes. The land, paint and greenery stay. Undo brings it all back.", "Clear them")) return;
      app.begin(); app.clearBuildings(); app.markAll(); tools.select(null); this.toast("Buildings cleared");
    });
    this.menu.lastElementChild!.classList.add("warn");
    mbtn("Save to a file…", () => this.exportFile());
    mbtn("Open a file…", () => this.importFile());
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
      app.hour = Math.round(((a * 12 / Math.PI + 36) % 24) * 20) / 20; this.refreshTime();
    };
    this.dial.onpointerdown = e => { this.dial.setPointerCapture(e.pointerId); setFromPointer(e); };
    this.dial.onpointermove = e => { if (this.dial.hasPointerCapture(e.pointerId)) setFromPointer(e); };
    this.dial.onwheel = e => { e.preventDefault(); app.hour = (app.hour + Math.sign(e.deltaY) * 0.25 + 24) % 24; this.refreshTime(); };
    this.dial.onkeydown = e => {
      const d = e.key === "ArrowRight" || e.key === "ArrowUp" ? 0.25 : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -0.25 : 0;
      if (d) { e.preventDefault(); e.stopPropagation(); app.hour = (app.hour + d + 24) % 24; this.refreshTime(); }
    };
    this.help = el(`<div id="help" class="ui"><div class="card"><h2>Building the cove</h2><table>
      <tr><td>Orbit · zoom · pan</td><td>Right-drag · scroll · <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> or arrows</td></tr>
      <tr><td>Low, upward shots</td><td>Right-drag down to tip the view up · scroll toward a subject · <kbd>U</kbd> hides the interface · <kbd>O</kbd> toggles a slow orbit</td></tr>
      <tr><td>Turn the view · zoom · reset</td><td><kbd>Q</kbd> <kbd>E</kbd> · <kbd>+</kbd> <kbd>−</kbd> · <kbd>F</kbd> or <kbd>Home</kbd></td></tr>
      <tr><td>Tools</td><td><kbd>1</kbd> or <kbd>V</kbd> select · <kbd>2</kbd> buildings · <kbd>3</kbd> docks · <kbd>4</kbd> terrain · <kbd>5</kbd> paint · <kbd>6</kbd> props · <kbd>7</kbd> or <kbd>X</kbd> remove</td></tr>
      <tr><td>Houses</td><td>Drag out a footprint (or click). A marker shows where a nearby walkway meets a door. Hold <kbd>Cmd</kbd> or <kbd>Ctrl</kbd> to place houses and walkways without snapping. Select one: pull the <b>arrows</b> to stretch, <b>Shift-drag</b> an arrow for a new wing, drag the <b>four-way arrow</b> to move, or drag the <b>stacked storeys</b> up or down to change floors. Click a wall to cycle window / wall / door.</td></tr>
      <tr><td>Shops</td><td>The market stands on land or timber stilts over water. Reroll it for fish, fruit, or flower stalls. Props has hanging fruit and pennants to dress the cove. The bakery needs land or a live dock for its stone quay; the boatyard needs a gentle coast with shallow water. <kbd>R</kbd> turns homes and shops by 15°. Shift reverses the turn. Auto follows the shore or dock. Connect its entrance for visitors. Net yards sit on banks or shallows, baths back into cliffs, and storehouses need a waterside hatch.</td></tr>
      <tr><td>Stilts</td><td>Houses over water or on slopes stand on stilts at deck height automatically — the panel can force stilts or key a house into the slope.</td></tr>
      <tr><td>Walkways</td><td>Click to lay posts, or drag a segment. Start or end on a walkway to branch, on a house wall for a door. <kbd>[</kbd> <kbd>]</kbd> lower/raise the next post — steep runs become stairs. Rope makes sagging bridges. Cliff path cuts a sandstone shelf with steps on grades over 20%; lower it with <kbd>[</kbd> to cut deeper. Choose Level to continue at the last point’s height. Choose Rope rail on decks or cliff paths. Double-click, right-click or <kbd>Esc</kbd> to finish.</td></tr>
      <tr><td>Edit a walkway</td><td>Drag any post — including the far end of a pier — to move it. The vertical arrows set its height; a dead end's cream arrow pulls out a new stretch.</td></tr>
      <tr><td>Wings & height variety</td><td>Hover a wall and pull an annex handle to add a wing. Hover the roof and drag a lift handle to raise one section a floor higher — the rest becomes a roof terrace with a door onto it (drag down to cut a terrace in instead).</td></tr>
      <tr><td>Built into the rock</td><td>Houses on steep ground perch on a sandstone outcrop automatically; pick <b>Rock outcrop</b> in the panel to force it.</td></tr>
      <tr><td>Size · floors · rotate</td><td><kbd>[</kbd> / <kbd>]</kbd> shrink/grow the brush (also Shift+scroll) or lower/raise selected house floors. <kbd>R</kbd> rotates.</td></tr>
      <tr><td>Delete · cancel</td><td><kbd>Del</kbd> / <kbd>Backspace</kbd> · <kbd>Esc</kbd></td></tr>
      <tr><td>Undo · redo</td><td>Cmd or Ctrl + <kbd>Z</kbd> · add Shift to redo, or use Cmd or Ctrl + <kbd>Y</kbd></td></tr>
      <tr><td>Help</td><td><kbd>?</kbd> · <kbd>/</kbd> · <kbd>H</kbd></td></tr>
      <tr><td>Time of day</td><td><kbd>N</kbd> play/pause · <kbd>,</kbd> <kbd>.</kbd> an hour back/forward</td></tr>
      </table><p>Your cove saves itself in this browser. Press <kbd>?</kbd> or <kbd>Esc</kbd> to close.</p></div></div>`);
    this.help.onclick = e => { if (e.target === this.help) this.toggleHelp(); };

    tools.onChange = () => this.refresh();
    tools.toast = m => this.toast(m);
    app.onChange = () => this.refreshSoon();
    window.addEventListener("keydown", e => this.key(e));
    this.refresh(); this.refreshTime();
    setInterval(() => this.refreshTime(), 500);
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
  undo() { this.tools.cancelDrag(); this.tools.endChain(); if (this.app.undo()) { this.tools.select(null); this.toast("Undone"); } }
  redo() { this.tools.cancelDrag(); this.tools.endChain(); if (this.app.redo()) { this.tools.select(null); this.toast("Redone"); } }
  private refreshTimer = 0;
  private refreshSoon() { clearTimeout(this.refreshTimer); this.refreshTimer = window.setTimeout(() => this.refreshPanelValues(), 120); }
  refreshTime() {
    const h = this.app.hour;
    this.hand.setAttribute("transform", `rotate(${(h * 15 + 180).toFixed(2)})`);
    const day = h > 6 && h < 18.5;
    (this.hand.querySelector(".sun") as SVGGElement).style.display = day ? "" : "none";
    (this.hand.querySelector(".moon") as SVGGElement).style.display = day ? "none" : "";
    this.dial.setAttribute("aria-valuenow", h.toFixed(2)); this.dial.setAttribute("aria-valuetext", formatHour(h));
    this.timeLbl.textContent = formatHour(h); this.timePart.textContent = partOfDay(h);
    this.playBtn.innerHTML = svg(this.app.playing ? "pause" : "play");
  }

  private key(e: KeyboardEvent) {
    if (e.target instanceof HTMLInputElement && e.target.type !== "range" && e.target.type !== "checkbox") return;
    if (this.asking) { if (e.key === "Escape") this.asking(false); return; }
    const k = e.key, t = this.tools, mod = e.ctrlKey || e.metaKey;
    if (mod && k.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? this.redo() : this.undo(); return; }
    if (mod && k.toLowerCase() === "y") { e.preventDefault(); this.redo(); return; }
    if (mod) return;
    if (e.repeat && ["n", "u", "h", "?", "/"].includes(k.toLowerCase())) return;
    const idx = "1234567".indexOf(k);
    if (idx >= 0) { t.setTool(TOOLS[idx].id); return; }
    switch (k) {
      case "v": case "V": t.setTool("select"); break;
      case "x": case "X": t.setTool("erase"); break;
      case "Escape": if (this.help.classList.contains("on")) this.toggleHelp(); else t.escape(); break;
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
      case ",": this.app.hour = (this.app.hour + 23) % 24; this.refreshTime(); break;
      case ".": this.app.hour = (this.app.hour + 1) % 24; this.refreshTime(); break;
      case "?": case "/": this.toggleHelp(); break;
      case "h": case "H": this.toggleHelp(); break;
      case "u": case "U": { const hide = !document.body.classList.toggle("noui"); void hide; break; }
    }
  }

  private exportFile() {
    const blob = new Blob([JSON.stringify({ grotto: 1, world: this.app.world.save(), hour: this.app.hour, cove: this.app.cove })], { type: "application/json" });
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
    this.hint.innerHTML = this.hintText();
  }
  private refreshPanelValues() { if (this.tools.sel && !this.app.edits.active) this.buildPanel(); }
  private hintText() {
    const t = this.tools;
    const k = (x: string) => `<kbd>${x}</kbd>`;
    const free = `hold ${k("Cmd")}/${k("Ctrl")} for no snap`;
    switch (t.tool) {
      case "select": return t.sel?.kind === "house" ? `hover a wall to add a wing, the roof to lift · ${k("Esc")} done` : t.sel ? `${k("Del")} remove · ${k("Esc")} done` : `click to edit · right-drag to orbit · ${k("?")} help`;
      case "house":
        if (t.placingType === "hull") return `aim near a pier · turquoise ring joins the stairs · ${k("R")} flip · ${free}`;
        if (t.placingType === "netYard") return `Net-Menders’ Yard · level ground or shallows · ${k("R")} turn`;
        if (t.placingType === "bathhouse") return `Cliff Bathhouse · aim at the foot of a cliff · ${k("R")} turn`;
        if (t.placingType === "storehouse") return `Smugglers’ Storehouse · place along the shore · ${k("R")} turn`;
        return t.placingSpecial ? t.placingType === "boatyard" ? `click near shallow shore · ${k("R")} turn · entrance on land` : t.placingType === "bakery" ? `land or beside a dock · stone quay · ${k("R")} turn` : t.placingType === "market" ? `land or water · ${k("R")} turn · connect a walkway` : `click to place · ${k("R")} turn` : `click or drag · snaps to walks · ${k("R")} turn · ${free}`;
      case "walk": return t.chain ? `click to add · ${k("[")}${k("]")} height · ${k("Esc")} finish · ${free}`
        : t.walkStyle === "path" ? `drag or click on land · ${k("[")} cut deeper · ${k("]")} raise · ${free}` : `click or drag · snaps to docks & walls · ${free}`;
      case "terrain": case "paint": return `drag to ${t.tool === "paint" ? "paint" : t.terrainOp} · ${k("[")}${k("]")} size`;
      case "prop": return t.propType === "grotto" ? `snaps into a cliff · ${k("R")} dock side` : `click to place · ${k("R")} turn`;
      case "erase": return `click to remove · ${k("Ctrl")}${k("Z")} undo`;
    }
  }
  private lastCatalogItem = new Map<string, string>();

  private buildCatalog(label: string, groups: CatalogGroup[], current: string, choose: (id: string) => void) {
    const active = groups.find(group => group.items.some(([id]) => id === current)) ?? groups[0];
    this.lastCatalogItem.set(active.name, current);
    const head = document.createElement("div"); head.className = "shelf-head";
    const title = document.createElement("h2"); title.textContent = label; head.appendChild(title);
    const tabs = document.createElement("div"); tabs.className = "catalog-groups";
    tabs.setAttribute("role", "group"); tabs.setAttribute("aria-label", `${label} categories`);
    for (const group of groups) {
      const b = document.createElement("button"), selected = group === active;
      b.textContent = group.name; b.dataset.group = group.name; b.dataset.focus = `group:${group.name}`;
      b.className = `chip${selected ? " on" : ""}`; b.setAttribute("aria-pressed", String(selected));
      b.onclick = () => { if (!selected) choose(this.lastCatalogItem.get(group.name) ?? group.items[0][0]); };
      tabs.appendChild(b);
    }
    head.appendChild(tabs);
    const grid = document.createElement("div"); grid.className = "catalog-grid";
    grid.setAttribute("role", "group"); grid.setAttribute("aria-label", active.name);
    for (const [id, name] of active.items) {
      const b = document.createElement("button"); b.className = "catalog-item"; b.dataset.item = id; b.dataset.focus = `item:${id}`;
      b.setAttribute("aria-pressed", String(id === current)); b.innerHTML = catalogArt(id);
      const caption = document.createElement("span"); caption.textContent = name; b.appendChild(caption);
      b.onclick = () => { if (id !== current) choose(id); }; grid.appendChild(b);
    }
    this.panel.append(head, grid);
  }

  private buildPanel() {
    const p = this.panel, shelf = this.tools.tool === "house" || this.tools.tool === "prop";
    const sel = this.tools.sel;
    const key = this.tools.tool === "select" && (sel?.kind === "house" || sel?.kind === "prop") ? `${sel.kind}:${sel.id}` : "";
    const same = !!key && key === p.dataset.selection;
    const scroll = same ? p.scrollTop : 0;
    const expanded = same && !!p.querySelector("details[open]");
    p.dataset.selection = key;
    p.classList.toggle("inspector", !!key);
    const restore = (same || shelf || document.activeElement instanceof HTMLInputElement) && p.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.focus : undefined;
    p.classList.toggle("shelf", shelf);
    this.renderPanel();
    const details = p.querySelector("details");
    if (details) details.open = expanded;
    if (key) p.scrollTop = scroll;
    if (restore) p.querySelector<HTMLElement>(`[data-focus="${CSS.escape(restore)}"]`)?.focus({ preventScroll: true });
  }
  private renderPanel() {
    const p = this.panel, t = this.tools, app = this.app;
    t.onAutoBearing = undefined;
    p.innerHTML = "";
    const s = t.sel;
    const show = !(t.tool === "erase" || (t.tool === "select" && !s));
    p.style.display = show ? "" : "none";
    if (!show) return;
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
    const chip = (host: HTMLElement, content: string, on: boolean, fn: () => void, tip?: string, cls = "") => {
      const b = document.createElement("button"); b.className = `chip${on ? " on" : ""} ${cls}`; b.innerHTML = content; if (tip) b.title = tip; b.onclick = fn;
      b.dataset.focus = `${host.parentElement?.querySelector(".pl")?.textContent ?? "action"}:${tip || content}`;
      if (tip && cls === "ic" && p.classList.contains("inspector")) {
        b.append(tip);
        if (tip !== "Turn ridge" && tip !== "Reroll details") b.setAttribute("aria-pressed", String(on));
      }
      host.appendChild(b); return b;
    };
    const seg = (host: HTMLElement, opts: [string, string, string?][], cur: string, fn: (v: string) => void) => { for (const [v, l, tip] of opts) chip(host, l, v === cur, () => fn(v), tip).setAttribute("aria-pressed", String(v === cur)); };
    const rockSizes = (scale: number, change: (size: number) => void) => {
      const host = row("Size");
      for (const [label, size] of Object.entries(ROCK_SIZES))
        chip(host, label, size === scale, () => change(size)).setAttribute("aria-pressed", String(size === scale));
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
    const slider = (host: HTMLElement, min: number, max: number, step: number, val: number, fn: (v: number) => void) => {
      const i = document.createElement("input"); i.type = "range"; i.min = String(min); i.max = String(max); i.step = String(step); i.value = String(val);
      const editing = t.tool === "select" && !!t.sel;
      i.setAttribute("aria-label", host.parentElement!.querySelector(".pl")!.textContent!);
      i.dataset.focus = i.getAttribute("aria-label")!;
      i.oninput = () => { if (editing && !app.edits.active) app.begin(true); fn(+i.value); };
      // Returning the thumb to its initial value need not fire change.
      const finish = () => { if (editing && app.edits.active) { app.commit(); this.refresh(); } };
      i.onchange = i.onpointerup = finish;
      i.onpointercancel = () => { if (editing) { app.cancel(); this.refresh(); } };
      i.onkeydown = e => { if (editing && e.key === "Escape") { e.stopPropagation(); app.cancel(); this.refresh(); } };
      host.appendChild(i);
      return i;
    };
    const bearing = (angle: number | null, placing = false) => {
      const host = row("Rotation"); host.classList.add("bearing");
      host.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="none" stroke="currentColor"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3" stroke="currentColor"/><g><path d="M12 3l4 10-4-1-4 1z" fill="var(--acc)"/><path d="M12 21l4-8-4-1-4 1z" fill="currentColor"/></g></svg>';
      const needle = host.querySelector("g")!;
      const degrees = (rad: number) => Math.round(Math.atan2(Math.sin(rad), Math.cos(rad)) * 180 / Math.PI);
      const show = (value: number) => {
        needle.setAttribute("transform", `rotate(${value} 12 12)`);
        input.setAttribute("aria-valuetext", `${(value + 360) % 360} degrees`);
      };
      const input = slider(host, -180, 180, 1, degrees(angle ?? 0), value => {
        show(value);
        const rad = value * Math.PI / 180;
        if (placing) { markAuto(false); t.previewHeading(rad); }
        else t.setBearing(rad);
      });
      show(+input.value);
      if (!placing) return;
      const auto = chip(host, "Auto", false, () => { original = null; t.previewHeading(null); markAuto(true); }, "Follow the shore or dock");
      const markAuto = (on: boolean) => { auto.classList.toggle("on", on); auto.setAttribute("aria-pressed", String(on)); };
      markAuto(angle === null);
      t.onAutoBearing = rot => { input.value = String(degrees(rot)); show(+input.value); };
      let original = angle;
      input.onchange = () => { original = t.placingSpecial ? t.shopHeading : t.houseHeading; };
      const cancel = () => { input.value = String(degrees(original ?? 0)); show(+input.value); markAuto(original === null); t.previewHeading(original); };
      input.onpointercancel = cancel;
      input.onkeydown = e => { if (e.key === "Escape") { e.stopPropagation(); cancel(); } };
    };
    const stepper = (host: HTMLElement, val: string, dec: () => void, inc: () => void) => {
      chip(host, "−", false, dec, "", "sq"); const v = document.createElement("span"); v.className = "val"; v.textContent = val; host.appendChild(v); chip(host, "+", false, inc, "", "sq");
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
        pick("Dock", "dock", GROTTO_OPTS.dock, ["Left", "Right", "Both"]);
      } else if (pr.type === "market") {
        const current = MARKET_KEYS[marketVendor(pr.seed, pr.opts?.vendor as string | undefined)];
        seg(row("Vendor"), MARKET_KEYS.map((key, i) => [key, MARKET_VENDORS[i]]), current, key => set("vendor", key));
      }
    };
    const actions = (items: [string, () => void, string?][]) => { const d = document.createElement("div"); d.className = "pa"; for (const [l, fn, cls] of items) chip(d, l, false, fn, "", cls ?? ""); p.appendChild(d); };
    const I = (d: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
    const ROOF: Record<string, string> = {
      gable: I('<path d="M3 17L12 6l9 11z"/>'), hip: I('<path d="M3 17l5-9h8l5 9z"/>'),
      flat: I('<path d="M3 12h18v5H3z"/><path d="M3 10h18"/>'), shed: I('<path d="M3 17V9l18 4v4z"/>'),
    };
    const FOUND: Record<string, string> = {
      auto: I('<path d="M5 19l7-14 7 14M8 14h8"/>'), stilts: I('<path d="M4 8h16M6 8v11M12 8v11M18 8v11"/>'),
      rock: I('<path d="M3 19c1-5 3-9 7-10s5 2 8 3 3 5 3 7z"/>'), keyed: I('<path d="M4 10h16v9H4z"/><path d="M4 14h16M9 10v4M15 14v5"/>'),
    };
    if (t.tool === "select" && s) {
      if (s.kind === "house") {
        const h = app.world.houses.get(s.id); if (!h) return;
        const v = h.volumes[s.vi] ?? h.volumes[0];
        const kind = v.kind ?? "room";
        const part = h.volumes.length > 1 ? `Part ${s.vi + 1} of ${h.volumes.length}` : "";
        const art = kind !== "room" ? kind : v.roof === "flat" ? "terrace" : v.floors > 1 ? "townhouse" : "cottage";
        title(`${HOUSE_PRESETS[art].label}${part ? ` <small>${part}</small>` : ""}`,
          [["#fff1c9", "stretch"], ["#8fd3f0", "move"], ["#e6a676", "floors"]]);
        illustration(art);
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
            const fine = document.createElement("details");
            fine.innerHTML = '<summary data-focus="fine">Fine-tune roof</summary>';
            p.append(fine);
            slider(row("Pitch"), 0.5, 1.6, 0.05, v.pitch, x => t.houseEdit("pitch", x));
            slider(row("Curve"), -1, 1, 0.05, v.curve, x => t.houseEdit("curve", x));
            slider(row("Eaves"), 0.05, 0.45, 0.01, v.overhang, x => t.houseEdit("overhang", x));
            while (fine.nextElementSibling) fine.append(fine.nextElementSibling);
          }
        }
        heading("Structure");
        bearing(h.frame?.rot ?? 0);
        stepper(row(part ? `Part ${s.vi + 1} floors` : "Floors"), String(v.floors), () => t.houseEdit("floors", -1), () => t.houseEdit("floors", 1));
        const fr = row(part ? "House base" : "Base"); fr.classList.add("samples", "foundation");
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
        chip(dr, I('<path d="M4 4h16v16H4z"/><circle cx="9" cy="9" r="1.2"/><circle cx="15" cy="15" r="1.2"/><circle cx="15" cy="9" r="1.2"/><circle cx="9" cy="15" r="1.2"/>'), false, () => t.houseEdit("reroll"), "Reroll details", "ic");

        actions([[h.volumes.length > 1 && s.vi > 0 ? "Remove part" : "Remove", () => t.deleteSelection(), "warn"]]);
      } else if (s.kind === "node") {
        const n = app.world.nodes.get(s.id); if (!n) return;
        title(app.world.edgesOf(n.id).some(e => e.style === "path") ? "Path point" : "Post", [["#8fd3f0", "move"], ["#e6a676", "height"], ["#fff1c9", "extend"]]);
        stepper(row("Height"), n.y.toFixed(2), () => this.nodeEdit(s.id, "y", -0.25), () => this.nodeEdit(s.id, "y", 0.25));
        seg(row("Landing"), [["0", "None"], ["1", "S"], ["1.5", "L"]], String(n.pad), v2 => this.nodeEdit(s.id, "pad", +v2));
        actions([["Remove", () => t.deleteSelection(), "warn"]]);
      } else if (s.kind === "edge") {
        const e = app.world.edges.get(s.id); if (!e) return;
        title("Walkway", [["#8fd3f0", "move ends"]]);
        walkStyles(e.style, v => this.edgeEdit(s.id, "style", v));
        slider(row("Width"), 0.7, 2, 0.1, e.width, x => this.edgeEdit(s.id, "width", x));
        if (e.style !== "rope") rail(e.rail, v => this.edgeEdit(s.id, "rail", v));
        actions([["Remove", () => t.deleteSelection(), "warn"]]);
      } else if (s.kind === "prop") {
        const pr = app.world.props.get(s.id); if (!pr) return;
        title(pr.type === "market" ? `${MARKET_VENDORS[marketVendor(pr.seed, pr.opts?.vendor as string | undefined)]}'s market` : PROP_INFO[pr.type].label);
        illustration(pr.type);
        const regrow = (patch: Partial<Pick<Prop, "seed" | "opts" | "scale">>) => {
          app.begin();
          const result = app.ops.reviseProp(pr.id, patch);
          if (!result.ok) { app.cancel(); this.toast(result.why); this.refresh(); return; }
          app.recordChange(result.change); t.refreshHandles(); t.refreshHighlight(); this.refresh();
        };
        variantRows(pr, (k, v) => regrow({ opts: { ...pr.opts, [k]: v } }));
        if (isShop(pr.type)) bearing(pr.rot);
        if (isGreenery(pr.type)) {
          // live sliders: one undo step per gesture
          const live = (patch: Partial<Pick<Prop, "rot" | "scale" | "opts">>) => {
            const result = app.ops.reviseProp(pr.id, patch);
            if (result.ok) app.recordChange(result.change); else this.toast(result.why);
          };
          const option = (key: string, value: number) => live({ opts: { ...app.world.props.get(pr.id)?.opts, [key]: value } });
          slider(row("Turn"), 0, 360, 5, ((pr.rot * 180 / Math.PI) % 360 + 360) % 360, v => live({ rot: v * Math.PI / 180 }));
          if (pr.type === "rock") {
            rockSizes(pr.scale ?? 1, scale => regrow({ scale }));
            slider(row("Fine tune"), 0.5, 3, 0.05, pr.scale ?? 1, scale => {
              live({ scale }); t.refreshHandles(); t.refreshHighlight();
            });
          } else slider(row("Size"), 0.6, 1.6, 0.05, pr.scale ?? 1, v => live({ scale: v }));
          if (pr.type === "palm") {
            slider(row("Height"), 0.6, 1.6, 0.05, +(pr.opts?.height ?? 1), v => option("height", v));
            slider(row("Lean"), 0, 1.4, 0.05, pr.opts?.lean !== undefined ? +pr.opts.lean : 0.6, v => option("lean", v));
          }
        }
        const acts: [string, () => void, string?][] = [["Reroll", () => regrow({ seed: Math.random(), opts: undefined })], ["Remove", () => t.deleteSelection(), "warn"]];
        if (pr.type !== "grotto" && !isShop(pr.type)) acts.unshift([pr.type === "hull" ? "Flip" : "Turn", () => t.rotate()]);
        actions(acts);
      }
      return;
    }
    switch (t.tool) {
      case "house": {
        const choose = (v: string) => { t.buildingChoice = v; if (v in HOUSE_PRESETS) t.preset = v; t.houseHeading = t.shopHeading = null; t.ghostOpts = {}; this.refresh(); t.updateGhost(); };
        this.buildCatalog("Buildings", BUILDINGS, t.buildingChoice, choose);
        if (!t.placingSpecial || isShop(t.placingType)) {
          bearing(t.placingSpecial ? t.shopHeading : t.houseHeading, true);
        }
        if (t.placingSpecial) {
          const gp = { type: t.placingType, seed: t.propSeed, opts: t.ghostOpts } as Prop;
          variantRows(gp, (key, value) => { t.ghostOpts = { ...t.ghostOpts, [key]: value }; this.refresh(); t.updateGhost(); });
          actions([["Reroll", () => { t.propSeed = Math.random(); t.ghostOpts = {}; this.refresh(); t.updateGhost(); }]]);
        }
        break;
      }
      case "walk":
        title("Walkways");
        walkStyles(t.walkStyle, v => { t.walkStyle = v; t.updateGhost(); this.refresh(); });
        if (t.walkStyle === "path") seg(row("Grade"), [["terrain", "Terrain", "Start each point at ground height"], ["level", "Level", "Continue at the previous point’s height"]], t.walkLevel ? "level" : "terrain", v => {
          t.walkLevel = v === "level"; if (t.chain) t.walkLift = 0;
          t.updateGhost(); this.refresh();
        });
        if (t.walkStyle !== "rope") rail(t.walkRail, v => { t.walkRail = v; t.updateGhost(); this.refresh(); });
        stepper(row("Height"), `${t.walkLift >= 0 ? "+" : ""}${t.walkLift.toFixed(2)}`, () => t.nudgeLift(-1), () => t.nudgeLift(1));
        chip(row("Landing"), t.walkPad ? "On" : "Off", t.walkPad, () => { t.walkPad = !t.walkPad; t.updateGhost(); this.refresh(); });
        if (t.chain) actions([["Finish", () => t.endChain()]]);
        break;
      case "terrain":
        title("Terrain");
        seg(row("Mode"), [["raise", "Raise"], ["lower", "Lower"], ["flatten", "Flat"], ["smooth", "Smooth"]], t.terrainOp, v => { t.terrainOp = v as any; this.refresh(); });
        slider(row("Brush"), 0.5, 6, 0.5, t.brush, x => t.setBrush(x));
        break;
      case "paint": {
        title("Paint");
        const PAINT: [string, string, string][] = [["path", "#c2a276", "Sandy path"], ["cobble", "#9d8f7a", "Cobbles"], ["greenery", "#7c9648", "Greenery"], ["sand", "#e3c795", "Sand"], ["erase", "transparent", "Clear"]];
        const r = row("Surface");
        for (const [k, c, tip] of PAINT) chip(r, `<i class="dot" style="background:${c}${k === "erase" ? ";border:1.5px dashed var(--dim)" : ""}"></i>`, t.paintType === k, () => { t.paintType = k as any; this.refresh(); }, tip, "ic");
        slider(row("Brush"), 0.5, 6, 0.5, t.brush, x => t.setBrush(x));
        break;
      }
      case "prop": {
        this.buildCatalog("Props", PROPS, t.propType, v => { t.propType = v as PropType; t.ghostOpts = {}; this.refresh(); t.updateGhost(); });
        if (t.propType === "rock") rockSizes(t.rockScale, size => { t.rockScale = size; t.updateGhost(); this.refresh(); });
        if (t.propType === "hull" || t.propType === "grotto") {
          const gp = { type: t.propType, seed: t.propSeed, opts: t.ghostOpts } as Prop;
          variantRows(gp, (k, v) => { t.ghostOpts = { ...t.ghostOpts, [k]: v }; this.refresh(); t.updateGhost(); });
          actions([["Shuffle", () => { t.propSeed = Math.random(); t.ghostOpts = {}; this.refresh(); t.updateGhost(); }]]);
        }
        break;
      }
    }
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
    const result = this.app.ops.editEdge(id, patch);
    if (!result.ok) {
      if (op !== "width") { this.app.cancel(); this.refresh(); }
      this.toast(result.why); return;
    }
    this.app.recordChange(result.change); this.tools.refreshHandles(); if (!this.app.edits.active) this.refresh();
  }
}
