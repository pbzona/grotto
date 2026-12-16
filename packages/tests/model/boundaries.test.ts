import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const SRC_ROOT = path.join(import.meta.dirname, "../../../apps/game/src");

function walkTs(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkTs(full, out);
    else if (entry.name.endsWith(".ts")) out.push(full);
  }
  return out.sort();
}

function parseImports(file: string) {
  const src = readFileSync(file, "utf8");
  const runtime: string[] = [];
  const types: string[] = [];
  const re = /import\s+(type\s+)?(?:[\s\S]*?from\s+)?["']([^"']+)["']/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    if (m[1]) types.push(m[2]);
    else runtime.push(m[2]);
  }
  return { src, runtime, types };
}

function resolveLocal(fromFile: string, spec: string): string | null {
  if (!spec.startsWith(".")) return null;
  return path.relative(SRC_ROOT, path.resolve(path.dirname(fromFile), spec)).split(path.sep).join("/");
}

test("model layer stays independent of Three.js, DOM, and higher layers", () => {
  const files = walkTs(path.join(SRC_ROOT, "model"));
  assert.ok(files.length > 0);
  for (const file of files) {
    const rel = path.relative(SRC_ROOT, file).split(path.sep).join("/");
    const { src, runtime, types } = parseImports(file);
    for (const spec of [...runtime, ...types]) {
      assert.ok(!spec.startsWith("three"), `${rel} must not import Three.js (${spec})`);
      const target = resolveLocal(file, spec);
      if (target) {
        assert.ok(target.startsWith("model/"), `${rel} must only import from src/model/ (got ${target})`);
      }
    }
    assert.ok(
      !/\b(document\.|window\.|localStorage\.|AudioContext|HTMLElement|PointerEvent|KeyboardEvent|requestAnimationFrame)\b/.test(src),
      `${rel} must not depend on browser DOM APIs`,
    );
  }
});

test("geometry layer stays below scene and editor layers", () => {
  const files = walkTs(path.join(SRC_ROOT, "geometry"));
  assert.ok(files.length > 0);
  for (const file of files) {
    const rel = path.relative(SRC_ROOT, file).split(path.sep).join("/");
    const { runtime, types } = parseImports(file);
    for (const spec of [...runtime, ...types]) {
      const target = resolveLocal(file, spec);
      if (target) {
        assert.ok(
          target.startsWith("model/") || target.startsWith("geometry/"),
          `${rel} must only import from model/ or geometry/ (got ${target})`,
        );
      }
    }
  }
});

test("src has no runtime circular dependencies", () => {
  const files = walkTs(SRC_ROOT);
  const graph = new Map<string, string[]>();
  for (const file of files) {
    const rel = path.relative(SRC_ROOT, file).split(path.sep).join("/");
    const { runtime } = parseImports(file);
    const edges: string[] = [];
    for (const spec of runtime) {
      const target = resolveLocal(file, spec);
      if (target) edges.push(target);
    }
    graph.set(rel, edges);
  }
  const visited = new Set<string>();
  const stack = new Set<string>();
  const cycles: string[] = [];
  const dfs = (u: string, trail: string[]) => {
    visited.add(u);
    stack.add(u);
    for (const v of graph.get(u) ?? []) {
      if (!graph.has(v)) continue;
      if (stack.has(v)) cycles.push([...trail.slice(trail.indexOf(v)), v].join(" -> "));
      else if (!visited.has(v)) dfs(v, [...trail, v]);
    }
    stack.delete(u);
  };
  for (const node of graph.keys()) if (!visited.has(node)) dfs(node, [node]);
  assert.deepEqual(cycles, []);
});
