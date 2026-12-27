import fs from "node:fs";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";

const map = (x) => assert(x && typeof x === "object" && !Array.isArray(x), "expected object");
const first = /^@takazudo\/[a-z0-9][a-z0-9._-]*$/;
const ignored =
  /^(node_modules|dist|build|out|coverage|worktrees|vendor|_temp-resource|__inbox|test-results|playwright-report|__fixtures__|fixtures?|\.git|\.cache|\.next|\.turbo|\.wrangler|\.zfb.*|\.pnpm.*)$/;
const locks = {
  "pnpm-lock.yaml": "pnpm",
  "package-lock.json": "npm",
  "npm-shrinkwrap.json": "npm",
  "yarn.lock": "yarn",
  "bun.lock": "bun",
  "bun.lockb": "bun",
};
export function inventory(root) {
  const manifests = [],
    roots = [],
    review = [];
  function walk(dir) {
    const entries = fs
      .readdirSync(dir, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name));
    if (dir !== root && entries.some((e) => e.name === ".git")) return;
    for (const e of entries) {
      const file = join(dir, e.name),
        path = relative(root, file);
      if (e.isSymbolicLink() || ignored.test(e.name)) continue;
      if (e.isDirectory()) {
        if (/^(templates?|scaffolds?|generated|examples?)$/i.test(e.name)) {
          review.push({ path, kind: "template or example" });
          continue;
        }
        walk(file);
        continue;
      }
      if (!e.isFile()) continue;
      if (Object.hasOwn(locks, e.name))
        roots.push({ dir: relative(root, dir) || ".", manager: locks[e.name] });
      if (["ZUDO_DEPS_PINS.md", "pnpm-workspace.yaml"].includes(e.name))
        review.push({
          path,
          kind: "generated pins, catalogs and overrides",
          content: fs.readFileSync(file, "utf8"),
        });
      if (e.name !== "package.json") continue;
      assert.equal(fs.lstatSync(file).nlink, 1);
      const source = fs.readFileSync(file, "utf8"),
        data = JSON.parse(source);
      map(data);
      manifests.push({ path, data, source });
      for (const key of ["overrides", "pnpm", "resolutions", "catalog", "catalogs"])
        if (Object.hasOwn(data, key)) review.push({ path, kind: key, value: data[key] });
    }
  }
  assert(fs.lstatSync(root).isDirectory());
  walk(root);
  assert.equal(new Set(roots.map((r) => r.dir)).size, roots.length, "ambiguous lock roots");
  return { manifests, roots, review };
}
const pattern =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?(?:\+[0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*)?$/;
function parse(v) {
  assert.equal(typeof v, "string");
  const m = v.match(pattern);
  assert(m, "invalid semver " + v);
  const pre = m[4]?.split(".") ?? [];
  assert(!pre.some((x) => /^0\d+$/.test(x)));
  return { v, base: m.slice(1, 4), pre };
}
function compare(a, b) {
  for (const [xs, ys] of [
    [a.base, b.base],
    [a.pre, b.pre],
  ]) {
    if (!xs.length || !ys.length) return ys.length - xs.length;
    for (let i = 0; i < Math.min(xs.length, ys.length); i++) {
      const x = xs[i],
        y = ys[i];
      if (x === y) continue;
      const n = /^\d+$/.test(x),
        m = /^\d+$/.test(y);
      if (n !== m) return n ? -1 : 1;
      return (n ? BigInt(x) > BigInt(y) : x > y) ? 1 : -1;
    }
    if (xs.length !== ys.length) return xs.length - ys.length;
  }
  return 0;
}
export function choose(current, meta) {
  map(meta);
  map(meta.versions);
  map(meta["dist-tags"]);
  const tags = meta["dist-tags"];
  const versions = Object.entries(meta.versions).map(([v, data]) => {
    map(data);
    if (Object.hasOwn(data, "version")) assert.equal(data.version, v);
    return parse(v);
  });
  const tagged = (tag) => {
    const item = versions.find((x) => x.v === tags[tag]);
    assert(item, "invalid tag " + tag);
    return item;
  };
  for (const key of Object.keys(tags)) tagged(key);
  const latest = tagged("latest");
  assert(!latest.pre.length, "unstable latest");
  const old = parse(current),
    line = old.pre[0];
  const options = versions
    .filter((x) =>
      line ? x.base.join(".") === old.base.join(".") && x.pre[0] === line : !x.pre.length,
    )
    .sort(compare);
  const best = options.at(-1);
  const target = line ? best : latest;
  const stale =
    !best ||
    !Object.hasOwn(tags, line ?? "latest") ||
    compare(best, tagged(line ?? "latest")) !== 0 ||
    compare(best, old) < 0;
  const graduation = !!line && versions.some((x) => !x.pre.length && compare(x, old) > 0);
  return { version: target && compare(target, old) > 0 ? target.v : current, stale, graduation };
}
export async function lookup(name) {
  const res = await fetch("https://registry.npmjs.org/" + encodeURIComponent(name), {
    signal: AbortSignal.timeout(15000),
  });
  assert(res.ok, "registry status " + res.status);
  const result = await res.json();
  assert.equal(result.name, name);
  return result;
}
export async function resolve(root, args = [], fetchMeta = lookup, index = inventory(root)) {
  const fields = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];
  const options = args.filter((x) => !x.startsWith("--"));
  const filters = new Set(options);
  for (const arg of args)
    assert(
      arg === "all" ||
        first.test(arg) ||
        ["--dry-run", "--json", "--apply"].includes(arg) ||
        /^--review=[a-f0-9]{64}$/.test(arg),
      "invalid argument " + arg,
    );
  assert(!filters.has("all") || filters.size === 1);
  const cache = new Map(),
    seen = new Set(),
    changes = [],
    review = [...index.review],
    writes = [];
  for (const { path, data, source } of index.manifests) {
    let changed = false;
    for (const field of fields) {
      if (!Object.hasOwn(data, field)) continue;
      map(data[field]);
      for (const [name, old] of Object.entries(data[field])) {
        assert(
          /^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/i.test(name) &&
            typeof old === "string" &&
            old.trim() === old &&
            old.length,
          "invalid dependency " + name,
        );
        if (name.startsWith("@takazudo/")) assert(first.test(name));
        const row = { path, field, name, old };
        if (first.test(name)) seen.add(name);
        if (field === "peerDependencies" || old.startsWith("catalog:")) {
          review.push({ ...row, kind: field === "peerDependencies" ? "peer" : "catalog" });
          continue;
        }
        if (!first.test(name) || (filters.size && !filters.has("all") && !filters.has(name)))
          continue;
        const prefix = old.match(/^[~^]?/)[0],
          version = old.slice(prefix.length);
        if (!pattern.test(version)) {
          assert(
            /^(?:workspace:|file:|link:|git(?:\+[^:]+)?:|https?:|npm:|github:|git@|[.]{1,2}\/|[a-z0-9.-]+\/).+/i.test(
              version,
            ) ||
              /^[a-z][a-z0-9._-]*$/i.test(version) ||
              /^(?:[0-9]+\.){0,2}(?:[0-9]+|[xX*])$/.test(version) ||
              /^(?:[<>]=?\s*\d|\d+(?:\.\d+){0,2} +(?:\|\||- )).*/.test(version),
            "malformed spec",
          );
          review.push({ ...row, kind: "unchanged spec" });
          continue;
        }
        if (!cache.has(name)) cache.set(name, await fetchMeta(name));
        const choice = choose(version, cache.get(name)),
          next = prefix + choice.version;
        if (choice.stale || choice.graduation)
          review.push({ ...row, ...choice, kind: "tag decision" });
        if (next === old) continue;
        changes.push({ ...row, next });
        data[field][name] = next;
        changed = true;
      }
    }
    if (changed)
      writes.push({
        path,
        source,
        text: JSON.stringify(data, null, source.match(/\n([ \t]+)"/)?.[1] ?? 2) + "\n",
      });
  }
  for (const name of filters) assert(name === "all" || seen.has(name), "unknown package " + name);
  const plan = { roots: index.roots, review, changes };
  plan.fingerprint = createHash("sha256")
    .update(JSON.stringify([plan, writes]))
    .digest("hex");
  if (args.includes("--apply") && !args.includes("--dry-run")) {
    assert(args.includes("--review=" + plan.fingerprint), "review current plan first");
    for (const w of writes) {
      const path = join(root, w.path);
      assert.equal(fs.realpathSync(path), path);
      assert.equal(fs.lstatSync(path).nlink, 1);
      assert.equal(fs.readFileSync(path, "utf8"), w.source);
    }
    for (const w of writes) fs.writeFileSync(join(root, w.path), w.text);
  }
  return plan;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2),
    plan = await resolve(process.cwd(), args);
  console.log(JSON.stringify(plan, null, args.includes("--json") ? 0 : 2));
}
