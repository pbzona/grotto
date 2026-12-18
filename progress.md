Original prompt: look for bugs and lets redesign the handle icons for modifying buildings. lets also rethink the UI, the separate text menu on the side when you open a category of buildings/props feels disjointed

The shelf must stay open for repeated placement on desktop and narrow screens. Inspection found focus loss on catalog refresh, hover-induced movement of stacked handles, and automatic return to Select after placing a home.

Implemented the illustrated catalog, repeated placement, keyboard focus restoration, action glyphs, hover captions and surface highlights. Explicit landmark options survive repeat placement. `pnpm run check` passed (79 model tests and a production build), and `pnpm run test:browser` passed on WebGL and WebGPU. Visually inspected desktop and 390×844 layouts, then placed two townhouses with real mouse input on the narrow layout without reopening the shelf. No outstanding blockers.


Graphics pass: lowered terrace decks with rigid rails, fitted corner posts under concave roofs, and corrected the sloop berth and both turns. Added lighting, coastal scenery, water, harbour animation, placement feedback, slow orbit and quality settings. No save format changes.

`pnpm run check` passed (88 tests, typecheck and build). `pnpm run test:browser` passed both modes. Checked the night berth and concave eaves close up. Follow-up: profile quality settings on physical mobile devices; the generated-world sweep found safe berths in 29/48 coves, so retain coverage when changing route rules.

Wall highlights now sit behind trim. Walkways preview settled graph geometry and support reversible cliff paths, level grading and optional rails. Houses and walks snap in both directions with Cmd/Ctrl bypass. New junctions require 60 degrees between spans (80 for stairs) and enough run between landings. Existing saves are not rerouted.

Final verification: pnpm run check (128 tests, typecheck and build) and pnpm run test:browser passed. Inspected desktop and narrow controls, a railed stone shelf with stairs, a snapped cliff house, and rejected versus accepted turns.

Expanded the grid to 54×54, retaining the hand-built harbour and shaping a buildable eastern terrace. First check passed (129 tests); inspected the WebGL starter view.

Added three homes on the east lane with a railed stair to the grotto walk. Eight homes have routes to the pier. Inspected the harbour and lane in WebGL. pnpm run check passed (129 tests and build); pnpm run test:browser passed WebGL and WebGPU. Synthetic events logged pointer-capture errors; a real mouse paint at (51.5, 24.5), undo and redo passed without browser errors. No map work outstanding.

Sea grotto: compared seeds 17, 34 and 85 at two distances. A projecting sandstone lip now clears both quay arms. All 132 tests and WebGL/WebGPU browser suites passed. Design-only sketches are attached on the board.

Lighthouse hillside: preserve straight flights across stone/timber seams and check tread clearance before adding a terrace post. Tested conversions in both orders, undo/redo and angled runs on the 54×54 starter. Final pnpm run check (132 tests) and pnpm run test:browser passed.

Harbour chart and inspector: selected the lighter composition over the bound sketchbook. Paired 1280 and 390 views, checked slider rejection and cancellation, disclosure/focus restoration and tailored prop cards. pnpm run check (132) and both browser backends passed.

Harbour trades: player-placed Net-Menders’ Yard, Cliff Bathhouse and Smugglers’ Storehouse share shop siting, saves and walk ties. The yard leaves the apron empty, the baths use a stone shelf against the bank rather than carving the world, and the hidden hatch faces water. Checked daytime and night views, the 390px shelf, and walkway ties in both placement orders. pnpm run check passed (156 tests); pnpm run test:browser passed WebGL and WebGPU.

Dock repairs: aim the tavern from a pier tip or click a short pier then its stair ring; external rope corners now follow the platform. The lighthouse turn at (3,48) connects to (5,51) in both directions without manual height changes. Verified 162 model tests and both browser backends, including real mouse checks for the near-miss tie and lighthouse climb.

Open shores: generated coves now start with three connected homes and no shops. Home frames keep the local wing grid while doors, supports, walks and picking follow the building. Tested 192 generated layouts, a real click at a 21.8° pier, the side-entry doorstep, and a 390px shelf. pnpm run check passed (181 tests); pnpm run test:browser passed (936 assertions on WebGL and WebGPU).

Rope bridges: bank approaches carry slats to the cliff edge; only the clear gap hangs. No terrain mutations. Checked real mouse placement, undo/redo, diagonal and unequal banks, and 45 generated crossings including raised rims on Islets 2 and 10. pnpm run check: 186 tests. pnpm run test:browser: 938 PASS lines across WebGL/WebGPU.

Cliff walkways: over 20% clear grade, sandstone paths get treads instead of a long ramp. Mixed junctions carry timber through the intersection. Walkways now offers None / Rope rail for paths and decks. Verified both construction orders, diagonal joins, mobile controls, and inspector undo/redo; pnpm run check (191 tests), pnpm run test:browser (946 passes on WebGL and WebGPU).

Bearing slider: homes and shops preview rotation while dragging; the compass follows Auto, arrow keys fine-tune, and a placed building drag is a single undo. Checked real mouse drags at 390 and 1200px, cancelled input and a pier-blocked market. pnpm run check passed 191 model tests; pnpm run test:browser passed 972 checks across WebGL and WebGPU.

Covered passages: pull a room wing across one straight deck or cliff path, or draw the walk through the wing. The derived opening leaves 1.32 units clear, and returns to a solid wall when the span goes away. Checked wing gestures, width changes, side-open and rotated geometry, an actual villager crossing, dusk and street-level captures. pnpm run check passed 200 tests; pnpm run test:browser passed 1,084 checks on WebGL and WebGPU.

Wing handles highlight without a tooltip or intermediate overlap warning. Home and shop sliders now read Rotation. Verified pnpm run check (200 tests) and pnpm run test:browser (1,092 passes).

Rock clusters: Props → Green → Rock now offers Pebble, Rock and Boulder. Real clicks placed a five-stone group on the shore, with repeat placement and individual resizing. pnpm run check passed 201 tests and pnpm run test:browser passed 1,106 checks on WebGL/WebGPU.

Grotto cliff props: land placement, previews and meshes share the visible terrain surface; boats retain the flooded channel. Verified palm and crates by mouse, model save/load, and browser undo/redo. pnpm run check (206 tests) and pnpm run test:browser passed.

Automatic cliff path grade: removed the Grade toggle. Clicks, drags and extensions compare the uncut hillside across and along the run. Real mouse input built a level shelf then connected stairs. pnpm run check (207 tests) and pnpm run test:browser (WebGL and WebGPU) passed.

Procedural placement: deck heights, compact pier ends, palm clearance, neighbour and shore bearings, grotto docks and tavern approaches are automatic. Manual adjustments are still available. Rock clearance now allows shoulder contact, with the fine-tune slider limited to room at the site. Verified real mouse pier placement and adjacent rock resize/undo/redo; pnpm run check passed 224 tests and production build, pnpm run test:browser passed 1,138 checks on WebGL and WebGPU.

Decorative props now have only Small/Large buttons on the shelf and inspector. Palms retain detailed controls. Verified repeat placement, blocked rock enlargement, undo/redo and all 11 preview pairs. pnpm run check (224 tests) and pnpm run test:browser both passed.

Relaxed storehouse, bathhouse and net yard siting. Verified all three side by side on high flat land using mouse clicks, plus inland rotation, shallow-water moves and undo. pnpm run check passed 227 tests and production build; pnpm run test:browser passed 1,178 checks.

Compact inspectors: moved Randomize to a labeled dice icon in object and placement headers, removed Turn/Remove footers, and kept R and Delete shortcuts. Checked desktop and narrow screenshots, randomize undo and keyboard edits. pnpm run check passed 227 tests and the build; pnpm run test:browser passed 1,192 checks.

Placement analytics: provider-independent sender, Vercel adapter and VITE_CUSTOM_EVENTS=false build switch. Verified all five categories, rejection, history, repeat placements and generation. Production SDK interception captured one rock event enabled and none disabled. pnpm run check (227 tests) and pnpm run test:browser passed.

Front-wing passages: a straight deck or path split at a snapped front door stays open under a room wing. Verified a real centre-handle drag from street level, connected doors, rotated houses, cancellation, undo/redo and reload. pnpm run check passed 231 tests plus build; pnpm run test:browser passed 1,252 checks.

Villager street view: derive stable profiles from existing seeds, inspect visible residents with Select, follow at eye height with drag-to-look and restore map framing on exit. No saved state. Profile tests passed (9 villager tests).

Implemented Select picking, the resident inspector and drag-to-look camera with Escape and touch exit. Verified real mouse selection, street-level framing, free look, recentering and restoration in Chromium; pnpm run check passed 232 tests and build.

Street-view browser regression uses a close map angle and mouse pointer IDs to avoid occluded walkers and invalid synthetic captures. Both WebGL and WebGPU passed all ten new checks. Final pnpm run check passed 232 tests and production build; pnpm run test:browser passed 1,272 checks. No outstanding work.

Level house extensions: preserve floors and carve uphill additions rather than lifting connected walks. Plan in docs/plans/2026-12-17-level-extensions-design.md.

Derived feathered cuts from the added footprint only. Save validation, local clearance and restoration checks passed (5 house tests); typecheck passed.

Routed wall pulls, wing drags and menu wings through the anchored site. Seven focused model tests pass, including repeated edits, moving, cancellation and undo/redo.

Real mouse extrusion on a raised bank kept the stilt home at 0.95 and the pier connected. pnpm run check passed (257 tests and build); pnpm run test:browser passed (1,286 checks). The synthetic pointer suite logs pointer capture warnings; the real mouse check did not.

Raised shop entrances: derive the floor from attached walk ends and open level boardwalks along the storefront, retaining the dry foundation minimum and water bakery dock rules. Reproduced a 0.7 bakery beside a 2.0 deck; Chrome confirmed a flush apron after the fix. Verified both build orders, oblique fronts and undo/redo. pnpm run check (261 tests and build) and pnpm run test:browser passed.
