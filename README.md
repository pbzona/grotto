# Grotto — a cove village builder

A small, cozy, procedural village builder set in a sheltered sandstone cove. You build a fishing
village with a light smugglers'-hideout feel: stilt houses over a turquoise lagoon, a network of
docks and walkways, rope bridges, stairs up the cliffs, a hidden sea grotto, a hull turned tavern
and a lookout on the headland.

Built with Three.js (`WebGPURenderer`, with automatic WebGL 2 fallback). All shading is written
in TSL node materials: terraced sandstone strata, luminous shallows with foam and caustics, and
warm lanterns against a teal night.

## Run

    pnpm install       # Node.js 24+ (native TypeScript model tests)
    pnpm dev           # http://localhost:5173
    pnpm run check     # typecheck, model regressions, production build
    pnpm build         # static site in dist/

URL flags: `?webgl` forces the WebGL backend, `?dpr=1` caps the pixel ratio, `?fresh` ignores the
saved cove and loads the starter village.

## Workspace and CI

Run commands from the repository root. `apps/game` (`@grotto/game`) contains the Vite app and writes the production build to the root `dist/`. Keep the Vercel project root at the repository root. `packages/tests` (`@grotto/tests`) depends on the game through `workspace:*` and imports TypeScript directly, not from `dist/`.

- `pnpm run check` preserves the sequential checks. `pnpm run check:turbo` runs those same three checks in parallel with caching.
- `pnpm exec turbo run build typecheck test test:browser:webgl test:browser:auto --affected --dry` previews affected tasks against `main`. The `source` entry is a hash-only dependency: changing the game invalidates both test suites without making them build the game. Each suite ignores the other suite’s files.
- `turbo.json` tags build, typecheck, model tests and browser tests for [Vercel CI](https://vercel.com/docs/ci). WebGL and automatic backend selection run in separate Ubuntu jobs to stay within the 15-minute task limit. Each installs Chrome and its dependencies; use `pnpm run test:browser` with your local browser for development. Vite dev and preview servers are not CI tasks.
- The fallback GitHub workflow remains in `.github/workflows/check.yml`. Use `gh workflow enable check.yml` to reactivate it if disabled.

## Placement analytics

Production builds send one `Object Placed` [Vercel Web Analytics custom event](https://vercel.com/docs/analytics/custom-events) per successful player placement. Filter by `category` (`home`, `shop`, `landmark`, `prop`, `boat`) and `type` (e.g. `townhouse`, `bakery`, `grotto`, `palm`, `rowboat`). Previews, edits, undo/redo, generated coves, loads, development and `?test` sessions do not count.

To stop all custom events, set `VITE_CUSTOM_EVENTS=false` in the Vercel project environment and redeploy. Page views are independent. Define new events in `apps/game/src/analytics.ts`. To switch providers, replace `track` in the `createAnalytics` call in `apps/game/src/main.ts` with a sender accepting `(name, properties)`. No editor changes are needed.

## Building

Buildings and Props open an illustrated shelf above the toolbar. Choose a category and a piece, then click in the cove to place it. The shelf stays open for repeated placement; switch to Select (`1`) to edit what you built.

| | |
|---|---|
| **Buildings** (2) | **Homes:** drag out a footprint or click to drop a cottage, townhouse, flat-roof house, longhouse, lookout, or tower. Select one to stretch walls, add wings, lift a storey, move it, or edit windows and doors. Over water or gentle slopes houses stand on tarred stilts; on steep ground they perch on a sandstone outcrop. **Shops:** place a covered market on land or on timber stilts over water. The bakery always rests on a solid sandstone base: on land it keys into the slope, and on water it becomes a stone quay joined to an existing dock. The boatyard finds a coastal site with a landward entrance and a slipway leading into shallow water. Markets have seeded fish, fruit, or flower vendors, with different goods, awnings and signs; use the dice to randomize them. Generated coves begin with three connected homes and no shops, leaving the shoreline open. The hand-built starter keeps one connected market. They have no trade or production yet. Villagers from connected homes may linger at the market or briefly enter the bakery and boatyard when a walkway reaches the entrance. **Landmarks:** place the hull tavern or lighthouse here. |
| **Walkways** (3) | Click to lay posts or drag a segment. Heights and landings adapt automatically. Select a post to change its height or enlarge its landing. With Select, drag any post (including the far end of a pier) to move it, use the vertical arrows for height, or pull a dead end's arrow to extend it. Over water it's a dock on posts, on land a boardwalk, and steep runs become stairs. Start or end on an existing walkway to branch (junctions get landings); end against a house wall and a door opens there, on whichever floor matches. `[` lowers the next post and `]` raises it. Rope bridges keep a timber approach on each bank and sag across the open gap. The fit follows terrain edits without cutting the land; on solid ground rope becomes a railing. **Cliff path** cuts a sandstone shelf into dry land. Draw along a hillside to keep a level shelf, or aim uphill or downhill to follow the slope. The preview shows the grade automatically. Use `[` to cut deeper or `]` to raise the next point. Cliff paths above a 20% grade become sandstone steps, except for tiny height changes. A branch onto a deck keeps the timber intersection. Choose **Railing → Rope rail** when building or editing either style. |
| **Terrain** (4) | Raise, lower, flatten and smooth, in terraces. Cliffs form on their own. |
| **Paint** (5) | Sandy paths, cobbles, greenery (with bougainvillea blooms) and sand. |
| **Props & boats** (6) | Palms, bougainvillea, barrels, crates, lanterns, drying nets, laundry, a crane, hanging fruit garlands, vendor pennants, rowboats and sloops that bob at their moorings, and the sea grotto. Buildings and the grotto are sited rather than dropped: the ghost searches around the cursor for ground that fits and clears existing structures. The hull tavern prefers a clear approach to a pier or stairs facing the bank (R flips it). A turquoise ring shows where the stairs will meet a pier end or a short boarding walk. To close a small gap, use Docks and click the pier tip, then the ring at the foot of the stairs. Hold Cmd/Ctrl to place it separately, or draw a walk to its landing later. Moving the tavern searches for a new connection. Removing it leaves player-built docks intact. The grotto cuts into a cliff with water in front and chooses a dock near a walk or low bank. Use R or **Customise** to override it. The hull has size, cabin, roof, masts and annex variants; the grotto has size, arch and dock variants. Moving or removing a grotto restores the cliff it cut. |

**Three more places in Buildings → Shops:** The Net-Menders’ Yard, Cliff Bathhouse and Smugglers’ Storehouse fit inland, on banks or in shallow water. The baths can nestle into a cliff, but don’t require one. The storehouse works like a warehouse in any orientation. The preview finds a nearby site; `R` turns the entrance. Connect a walk to the front landing for visitors. Select a building or prop and click the dice icon to randomize its details. Press `R` to turn it or `Delete` to remove it. These are player-placed, not added to generated villages.

**Prop sizes:** Choose Small or Large for rocks, shrubs, dock props and market decorations. Each item remembers its size for repeat placement. Select a placed prop to switch sizes. Palms keep individual turn, size, height and lean controls.

**Building angles:** Homes line up with walkways that can take a door, then neighbouring buildings or the shoreline. Open **Adjust rotation** for a manual angle. Select a house and open **Foundation options** to override its base. Shops try 24 bearings and can face straight down a pier at its exact angle. Drag the **Rotation** slider to rotate a home or shop before or after placing it. Arrow keys fine-tune by 1°; `R` and `Shift+R` turn by 15°. Choose Auto to follow the site again. Turn ridge in the inspector changes only the roof.

**Extending homes:** Pulling a wing or stretching a wall keeps the existing floor level. The new rooms cut into rising ground or stand on supports downhill. Retracting the extension restores the hillside. Moving the house or choosing a new foundation re-sites it.

**Covered passages:** Pull a room wing across a straight deck or cliff path, or draw the walk from outside one wall to beyond the opposite wall. If the house is snapped along a walk, pull a front wall handle past the far edge of the walk to keep the front door and route open under the new wing. Turquoise outlines mark both openings in the walkway preview. The wing frames the route automatically, keeping the boards or stone underfoot. A single storey makes a roofed arcade; taller wings keep the rooms above. Leave space for supports on at least one side and keep turns, landings and rope bridges outside. Remove the walk to restore the walls. A walk ending at the wall still opens an ordinary door.

**Connecting houses and walks:** A turquoise marker shows when a new house will connect to a nearby
walkway end or split a span at its door. Walkways also snap to nearby exposed walls. Hold Cmd or
Ctrl to bypass snapping while placing either. A house snapped to a cliff path can cut a terrace at the
path height; removing the house or changing its foundation releases the cut.

Leave at least 60° between branches, or 80° if either is a stair. Landings take up part of the run. A turn can raise the lower stair post a little and put a new free end on taller stilts. For larger climbs, give the stairs more length. Rails wrap around the outside of turns between railed decks. To double back, use two right-angle turns with a short level stretch between.

**Street view:** With Select, click a villager to see their name, age and trade. Click the camera icon to follow at eye level. Drag to look around and release to face forward again. Press `Esc` or choose Back to map to restore your view. The camera also returns when the villager goes indoors.

Camera: right-drag to orbit, scroll to zoom, WASD or the arrow keys to pan, Q/E to turn, +/- to zoom, F or Home to reset.
O toggles a slow orbit; U hides the interface. N plays the day, and `,` `.` step the hour. Open help with `?`, `/` or `H`.

`V` selects and `X` removes (also `1` and `7`). With a house selected, `[` removes a floor and `]` adds one. In Terrain and Paint they shrink and grow the brush. Undo with Cmd/Ctrl+Z; redo with Cmd/Ctrl+Shift+Z or Cmd/Ctrl+Y.

## Model and editing

`apps/game/src/model/` owns plain world data, terrain queries, save validation (`world.ts`, `schema.ts`, `save.ts`, `coves.ts`, `grotto.ts`, `shop-rules.ts`), and renderer-free rules (`house-model.ts`, `house-ops.ts`, `walkway-rules.ts`, `placement.ts`, `world-ops.ts`). Player edits replace individual records after validation; rendering buffers and world generation can still mutate their working data. `apps/game/src/model/seed.ts` builds starter and generated coves through `WorldOps`; it also runs in Node without `App`. `apps/game/src/geometry/` (`houses.ts`, `walks.ts`, `landmarks.ts`, `props.ts`, `boats.ts`, `scatter.ts`, `shops/`) builds geometry from those rules. `apps/game/src/model/edits.ts` owns provisional edits, cancellation, undo and redo. Tools and panel controls (`apps/game/src/editor/tools/`, `apps/game/src/editor/ui/`) begin an edit, preview changes, and commit once at the end of the gesture. Escape and pointer cancellation restore the pre-edit world; no-op edits preserve redo. For walkway clicks, `Tools` resolves a pointer to a `WalkTarget`; `WorldOps` owns pending posts, splits, settling, and atomic rejection of invalid connections. `apps/game/src/editor/app.ts` connects accepted model changes to saving and generated geometry. Dirty flags accumulate until a rebuild; painting also invalidates scatter.

The height array stores editable **base terrain**. Cliff paths cut the rendered surface and `height()` after terracing; `uncutHeight()` ignores just the paths. Moving or deleting a path exposes the underlying rock, including any terrain edits. Only the walkway graph is saved, not the cut. Grotto caps are derived from the current
props: `level()` and `height()` return the carved surface, while `baseLevel()` and
`height(x, z, true)` read the underlying terrain. Terraforming edits the base, including beneath
a grotto. Moving or removing a grotto reveals those edits.

The buildable grid is 54×54 cells. Older 48×48 maps cannot be loaded.
JSON saves use version 2 and store base terrain, with no carved-cell backups. Version 1 saves
migrate their saved original levels on load. Loading validates the complete payload before
changing the live world. Imports restore the saved hour as well. Autosave skips provisional
gestures and flushes on page hide; storage failures show an export reminder. An unreadable
stored save is copied to `grotto.cove.v1.recovery` before the original can be replaced.

## Performance

The renderer is built to stay light, since the cove gets shared with people on all kinds of hardware:
the default pixel ratio is capped at 1.5, the frame rate at 60 fps (30 when idle or unfocused, and none
at all while hidden), and every static structure is merged into a single draw call. Lamp glow comes
from a CPU-baked light map rather than dynamic lights.

The cove menu cycles between Light (1× pixel ratio cap, 1024 shadow map, no structure reflections),
Standard (1.5×, 2048) and High (2×, 3072). The browser remembers your choice independently of the
world save. Reflections use a small colour map refreshed on structure edits, not a second camera.

Soft shading (ambient occlusion under eaves, docks and in corners) runs at half resolution from a
flat depth-and-normal pre-pass, then two depth-aware blur passes. It is on by default; "Soft
shading" in the cove menu switches it off, which skips those passes entirely, and the choice is
remembered per browser. Roof tiles, boards and stonework get their relief from the same patterns
that colour them, so it costs no textures or geometry.

## Tests

`pnpm test` runs model regressions without a browser: generation, placement and editing rules,
atomic loading, edit history, edge splitting, grotto modifiers, legacy migration and terrain
edits through undo/redo.

For browser checks, install [agent-browser](https://github.com/vercel-labs/agent-browser) and
its browser, then run `pnpm run test:browser`. The runner starts its own Vite server on an
ephemeral port with a per-process browser session, so simultaneous runs don't collide. It runs
the interaction suites on fresh worlds with forced WebGL and automatic backend selection, and
renders an on-demand frame after each suite. Any failed assertion exits nonzero. The output
names the actual backend (automatic selection can fall back to WebGL) and reports warmed
structure-rebuild timings. These timings are diagnostics, not a hardware-independent budget.

`packages/tests/browser/regressions.js` covers cancellation, abandoned walkway splits, paint invalidation,
grotto terrain preservation, import failures, storage errors, autosave and page reload.
The older suites in `packages/tests/browser/` cover house handles, placement, erase and shortcuts. They project world points
and dispatch pointer events; `packages/tests/tools/ab-lib.sh` also provides real mouse-input helpers.
`packages/tests/tools/ab-shot.sh` renders an on-demand frame (`?test`) and screenshots it. Set
`AGENT_BROWSER_EXECUTABLE_PATH` when you need a specific browser executable.

MIT licensed.
