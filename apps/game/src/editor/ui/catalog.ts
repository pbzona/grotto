import type { PropType } from "../../model/world.ts";
import { PROP_INFO } from "../../model/prop-rules.ts";
import { HOUSE_PRESETS, type ToolId, type Tools } from "../tools/tools.ts";

// Hand-inked chart glyphs: slightly uneven strokes, drawn to sit on paper.
export const ICON: Record<string, string> = {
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
export const svg = (k: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${ICON[k]}</svg>`;

export const TOOLS: { id: ToolId; label: string; tab: string; key: string }[] = [
  { id: "select", label: "Select & edit", tab: "Select", key: "1" },
  { id: "house", label: "Buildings", tab: "Buildings", key: "2" },
  { id: "walk", label: "Walkways", tab: "Walkways", key: "3" },
  { id: "terrain", label: "Shape terrain", tab: "Land", key: "4" },
  { id: "paint", label: "Paint ground", tab: "Paint", key: "5" },
  { id: "prop", label: "Props & boats", tab: "Props", key: "6" },
  { id: "erase", label: "Remove", tab: "Remove", key: "7" },
];

export type CatalogGroup = { name: string; items: [string, string][] };
export const BUILDINGS: CatalogGroup[] = [
  { name: "Homes", items: Object.entries(HOUSE_PRESETS).map(([id, p]) => [id, p.label]) },
  { name: "Shops", items: [["market", "Market"], ["boatyard", "Boatyard"], ["bakery", "Bakery"],
    ["netYard", "Net yard"], ["bathhouse", "Bathhouse"], ["storehouse", "Storehouse"]] },
  { name: "Landmarks", items: [["hull", "Hull tavern"], ["lighthouse", "Lighthouse"]] },
];
const propGroup = (name: string, ids: PropType[]): CatalogGroup => ({ name, items: ids.map(id => [id, PROP_INFO[id].label]) });
export const PROPS = [propGroup("Green", ["palm", "bougainvillea", "scrub", "rock"]), propGroup("Dock", ["barrels", "crates", "lantern", "nets", "laundry", "crane"]),
  propGroup("Boats", ["rowboat", "sloop"]), propGroup("Market", ["fruitGarland", "pennant"]), propGroup("Places", ["grotto"])];

/** A few words for the hour, shown under the clock. */
export function partOfDay(h: number) {
  h = ((h % 24) + 24) % 24;
  return h < 5 ? "small hours" : h < 7 ? "dawn" : h < 11 ? "morning" : h < 13 ? "noon" : h < 17 ? "afternoon" : h < 19.5 ? "dusk" : "night";
}

export function hintText(t: Tools) {
  const k = (x: string) => `<kbd>${x}</kbd>`;
  const free = `hold ${k("Cmd")}/${k("Ctrl")} for no snap`;
  switch (t.tool) {
    case "select": return t.resident ? `camera for street view · ${k("Esc")} done` : t.sel?.kind === "house" ? `hover a wall to add a wing, the roof to lift · ${k("Esc")} done` : t.sel ? `${k("Del")} remove · ${k("Esc")} done` : `click to edit · right-drag to orbit · ${k("?")} help`;
    case "house":
      if (t.placingType === "hull") return `aim near a pier · turquoise ring joins the stairs · ${k("R")} flip · ${free}`;
      if (t.placingType === "netYard" || t.placingType === "bathhouse" || t.placingType === "storehouse")
        return `land or shallows · ${k("R")} turn · connect a walkway for visitors`;
      return t.placingSpecial ? t.placingType === "boatyard" ? `click near shallow shore · ${k("R")} turn · entrance on land` : t.placingType === "bakery" ? `land or beside a dock · stone quay · ${k("R")} turn` : t.placingType === "market" ? `land or water · ${k("R")} turn · connect a walkway` : `click to place · ${k("R")} turn` : `click or drag · snaps to walks · ${k("R")} turn · ${free}`;
    case "walk": return t.chain ? `click to add · ${k("[")}${k("]")} height · ${k("Esc")} finish · ${free}`
      : t.walkStyle === "path" ? `drag or click on land · ${k("[")} cut deeper · ${k("]")} raise · ${free}` : `click or drag · snaps to docks & walls · ${free}`;
    case "terrain": case "paint": return `drag to ${t.tool === "paint" ? "paint" : t.terrainOp} · ${k("[")}${k("]")} size`;
    case "prop": return t.propType === "grotto" ? `snaps into a cliff · ${k("R")} dock side` : `click to place · ${k("R")} turn`;
    case "erase": return `click to remove · ${k("Ctrl")}${k("Z")} undo`;
  }
}

export const HELP_HTML = `<div id="help" class="ui"><div class="card"><h2>Building the cove</h2><table>
  <tr><td>Orbit · zoom · pan</td><td>Right-drag · scroll · <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> or arrows</td></tr>
  <tr><td>Street view</td><td>Select a villager and click the camera. Drag to look around, release to face forward, or press <kbd>Esc</kbd> to return.</td></tr>
  <tr><td>Low, upward shots</td><td>Right-drag down to tip the view up · scroll toward a subject · <kbd>U</kbd> hides the interface · <kbd>O</kbd> toggles a slow orbit</td></tr>
  <tr><td>Turn the view · zoom · reset</td><td><kbd>Q</kbd> <kbd>E</kbd> · <kbd>+</kbd> <kbd>−</kbd> · <kbd>F</kbd> or <kbd>Home</kbd></td></tr>
  <tr><td>Tools</td><td><kbd>1</kbd> or <kbd>V</kbd> select · <kbd>2</kbd> buildings · <kbd>3</kbd> docks · <kbd>4</kbd> terrain · <kbd>5</kbd> paint · <kbd>6</kbd> props · <kbd>7</kbd> or <kbd>X</kbd> remove</td></tr>
  <tr><td>Houses</td><td>Drag out a footprint (or click). A marker shows where a nearby walkway meets a door. Hold <kbd>Cmd</kbd> or <kbd>Ctrl</kbd> to place houses and walkways without snapping. Select one: pull the <b>arrows</b> to stretch, <b>Shift-drag</b> an arrow for a new wing, drag the <b>four-way arrow</b> to move, or drag the <b>stacked storeys</b> up or down to change floors. Click a wall to cycle window / wall / door.</td></tr>
  <tr><td>Shops</td><td>The market stands on land or timber stilts over water. Click the dice to randomize the stalls. Props has hanging fruit and pennants to dress the cove. The bakery needs land or a live dock for its stone quay; the boatyard needs a gentle coast with shallow water. <kbd>R</kbd> turns homes and shops by 15°. Shift reverses the turn. Auto follows the shore or dock. Connect its entrance for visitors. Net yards, bathhouses and storehouses can stand inland or in shallow water.</td></tr>
  <tr><td>Stilts</td><td>Houses over water or on slopes stand on stilts at deck height automatically — the panel can force stilts or key a house into the slope.</td></tr>
  <tr><td>Walkways</td><td>Click to lay posts, or drag a segment. Start or end on a walkway to branch, on a house wall for a door. <kbd>[</kbd> <kbd>]</kbd> lower/raise the next post — steep runs become stairs. Rope makes sagging bridges. Draw a cliff path along a hillside to cut a level shelf, or aim uphill or downhill to follow the slope. Steep paths become stone steps. Choose Rope rail on decks or cliff paths. Double-click, right-click or <kbd>Esc</kbd> to finish.</td></tr>
  <tr><td>Edit a walkway</td><td>Drag any post — including the far end of a pier — to move it. The vertical arrows set its height; a dead end's cream arrow pulls out a new stretch.</td></tr>
  <tr><td>Wings & height variety</td><td>Hover a wall and pull an annex handle to add a wing. Hover the roof and drag a lift handle to raise one section a floor higher — the rest becomes a roof terrace with a door onto it (drag down to cut a terrace in instead).</td></tr>
  <tr><td>Built into the rock</td><td>Houses on steep ground perch on a sandstone outcrop automatically; pick <b>Rock outcrop</b> in the panel to force it.</td></tr>
  <tr><td>Size · floors · rotate</td><td><kbd>[</kbd> / <kbd>]</kbd> shrink/grow the brush (also Shift+scroll) or lower/raise selected house floors. <kbd>R</kbd> rotates.</td></tr>
  <tr><td>Delete · cancel</td><td><kbd>Del</kbd> / <kbd>Backspace</kbd> · <kbd>Esc</kbd></td></tr>
  <tr><td>Undo · redo</td><td>Cmd or Ctrl + <kbd>Z</kbd> · add Shift to redo, or use Cmd or Ctrl + <kbd>Y</kbd></td></tr>
  <tr><td>Help</td><td><kbd>?</kbd> · <kbd>/</kbd> · <kbd>H</kbd></td></tr>
  <tr><td>Time of day</td><td><kbd>N</kbd> play/pause · <kbd>,</kbd> <kbd>.</kbd> an hour back/forward</td></tr>
  </table><p>Your cove saves itself in this browser. Press <kbd>?</kbd> or <kbd>Esc</kbd> to close.</p></div></div>`;
