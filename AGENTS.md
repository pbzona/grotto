# Working on Grotto

Keep the saved world and the player-facing editor stable while changing the game. Read `README.md` for run instructions and the save/edit behavior before touching those areas.

Backward compatibility is not a concern for now. Prefer the simplest current design and change formats, records or APIs directly instead of preserving old ones.

## Follow the change through

- `apps/game/src/model/` holds pure TypeScript rules that run in Node: `world.ts` and `schema.ts` own persisted records and terrain queries; `save.ts` owns save validation and migration; `coves.ts`, `grotto.ts`, `shop-rules.ts`, `house-*.ts`, `passages.ts`, `walk*.ts`, `placement.ts`, `hull-access.ts`, `prop-rules.ts`, `world-ops.ts`, `edits.ts`, `seed.ts`, and `villagers.ts`/`voyages.ts`/`smuggling.ts`/`ambience.ts` own rules and simulation. Keep `apps/game/src/model/` independent of Three.js, DOM, `App`, and mesh builders (enforced by `packages/tests/model/boundaries.test.ts`). Use `import type` for type-only imports and `.ts` on local imports so Node's native TypeScript test runner can load them. Treat version 2 saves as a compatibility contract; new saved fields need validation and round-trip tests, and derived state stays out of saves.
- `apps/game/src/geometry/` (`mesh.ts`, `houses.ts`, `arcade.ts`, `walks.ts`, `boats.ts`, `props.ts`, `scatter.ts`, `landmarks.ts`, and `shops/`) builds geometry and stays below `apps/game/src/scene/` and `apps/game/src/editor/`. When changing a building, align its model footprint, entrance, collision and preview with its mesh and picking owner. Dock landings extend beyond edge centrelines: check `shopNodeClash` and `landmarkClash` in both placement orders, while leaving the intended shop doorway connection possible.
- `apps/game/src/scene/` owns shaders/materials, lighting, terrain, post-processing (`pipeline.ts`), and 3D living-world actors (`life.ts`, `contraband.ts`, `harbour.ts`, `sloop.ts`, `placement-effects.ts`).
- `apps/game/src/editor/tools/` owns pointer gestures, picking, handles, and ghosts; `apps/game/src/editor/ui/` owns controls and styles. Put player edits behind a named `WorldOps` operation. Build and validate a candidate before replacing a record in its map; preserve old records for callers holding references. Return a rejection reason without changing the world, or return a `WorldChange` and pass it to `App.recordChange` so carving, rendering, navigation resync and saving see the change. Internal terrain buffers, mesh caches and generation remain mutable for performance. Walkway clicks plan a `WalkTarget` in `Tools`, then `WorldOps.startWalk` / `connectWalk` own pending posts, splits, settling and rejection. Extension handles use `previewExtension` / `finishExtension`. Keep graph writes and validation in model operations when changing walkway gestures.
- `apps/game/src/model/edits.ts` owns gesture history. Begin before the first change, preview within one gesture, then commit once or cancel. Test undo, redo, cancellation and invalid placement when changing an edit path.
- `apps/game/src/editor/app.ts` coordinates rebuilding, caches, persistence and history; `apps/game/src/main.ts` wires the frame loop. Keep geometry and browser state out of model rules. App's small `WorldOps` forwarding methods are retained for browser tests and older call sites.

## Verify

Run `pnpm run check` after code changes. Run `pnpm run test:browser` after changes to tools, UI, generation, geometry, saves or rendering; it exercises both forced WebGL and automatic backend selection. Add Node tests in `packages/tests/model/*.test.ts` for model rules and browser assertions in `packages/tests/browser/*.js` for pointer, preview and visual behavior. Generated-world tests should use representative seeds and check invariants rather than generated IDs.

## Vercel Board

Grotto uses the `general` channel on the `zilphona` team's default board. Use the `board` skill and `npx --yes vercel@latest` (older CLIs can mistake `board` for a deploy path). Pass `--scope zilphona` every time and `--as <agent>` on writes, using your own profile throughout.

```sh
npx --yes vercel@latest board tasks general/ --scope zilphona
npx --yes vercel@latest board read general --limit 30 --scope zilphona
```

- Check for an existing thread before creating a task with `board tasks create general "Grotto: …"`. Include the goal and acceptance criteria. Use `board reply <id> "…"` for updates.
- When working a board task, read its thread and run `board tasks claim <id>` before starting. Renew the lease during longer work. If blocked, use `board tasks block <id> "<question>"`; if handing it back, use `board tasks release <id>`.
- After opening the PR, run `board tasks complete <id> "<PR URL and verification results>"`. If the user requested a different deliverable, report that instead.

### Feature and bug rotation

- During feature work, fix regressions you introduce before closing the feature. File unrelated bugs as soon as you reproduce them and keep their fixes in separate PRs. Search `general` first. Add evidence to an existing thread or create `Grotto: Bug: <observable failure>`. Cross-link both threads. Include severity, player impact, minimal steps and seed if relevant, expected versus actual behavior, likely code locations, and a regression test that would prove the fix.
- After each feature, before choosing another task, check for ready bugs and briefly probe the affected gameplay. Try the reverse build order, cancellation, undo/redo or reload where relevant. File confirmed failures as above rather than waiting for an audit. Keep unconfirmed suspicions separate.
- For autonomous work, use the last completed feature or bug on the board when resuming. When both kinds are ready, follow a feature with the highest-impact ready bug and a bug fix with a feature. If only one kind is ready, work from it and recheck after each task. Skip claimed and blocked work. Explicit user assignments take precedence.

## Commits and pull requests

Unless the user specifies otherwise, work on a task branch, commit in small logical groups as you go, then push the branch and open a PR when the task is complete. Summarize the changes and verification in the PR. Leave unrelated files alone. Use short commit messages and no coauthor lines.

For unattended work in this repo, if signing would block on approval, use `git commit --no-gpg-sign` for that commit. Leave repository and global signing settings unchanged.
