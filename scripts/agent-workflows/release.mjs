import assert from "node:assert/strict";
export const packages = Object.freeze(["core", "client", "ui"]);
export const required = Object.freeze([
  "Build and check",
  "Playwright e2e",
  "Production dependency audit",
  "Build and check documentation",
]);
const repo = "Takazudo/zudo-history-stash";
const claim = "refs/heads/release/latest";
const sha = (value) => assert(typeof value === "string" && /^[a-f0-9]{40}$/.test(value));

// Adapters must perform a create-only POST, never a check followed by an upsert.
export async function acquire(remote, main) {
  sha(main);
  const active = await remote.active(repo);
  if (active) return { resume: active };
  try {
    await remote.create(repo, claim, main);
    return { owner: true };
  } catch (error) {
    const existing = await remote.read(repo, claim);
    if (!existing) throw error;
    return { resume: existing };
  }
}

// Keep the approved snapshot independent from mutable provider responses.
export function freeze(input) {
  function lock(value) {
    if (value && typeof value === "object") {
      Object.values(value).forEach(lock);
      Object.freeze(value);
    }
    return value;
  }
  return lock(structuredClone(input));
}
export function authorize(candidate, approval, evidence, live) {
  if (candidate.base !== "main") return [];
  for (const snapshot of [candidate, approval, evidence]) {
    assert(snapshot && Object.isFrozen(snapshot), "capture independent frozen evidence");
  }
  assert(Object.isFrozen(candidate.targets) && Object.isFrozen(candidate.additional));
  assert(
    Object.isFrozen(approval.candidate) &&
      Object.isFrozen(evidence.candidate) &&
      Object.isFrozen(evidence.checks),
  );
  assert.equal(candidate.repo, repo);
  assert.equal(candidate.source, "release/latest");
  assert.equal(candidate.channel, "latest");
  assert.equal(typeof candidate.version, "string");
  assert.match(candidate.version, /^(0|[1-9]\d*)(\.(0|[1-9]\d*)){2}$/);
  for (const key of ["main", "develop", "head", "tree"]) sha(candidate[key]);
  assert.deepEqual(candidate.targets, packages);
  assert.deepEqual(approval, { candidate, authorized: true });
  assert.deepEqual(live, { main: candidate.main, head: candidate.head, tree: candidate.tree });
  assert.deepEqual(evidence.candidate, candidate);
  assert(Array.isArray(candidate.additional));
  for (const name of new Set([...required, ...candidate.additional])) {
    assert.equal(evidence.checks[name], "success", name);
  }
  return freeze({ candidate, approval, evidence, live });
}

// Reconstruct the entire ledger before permitting any next action.
export function next(round, accepted, rows, metadata, synced) {
  const { candidate, approval, evidence, live } = round;
  assert.equal(candidate.base, "main");
  authorize(candidate, approval, evidence, live);
  sha(accepted.sha);
  assert.deepEqual(accepted.parents, [candidate.main, candidate.head]);
  assert.equal(accepted.tree, candidate.tree);
  assert.equal(accepted.tag, "v" + candidate.version);
  assert.deepEqual(candidate.targets, packages);
  assert.equal(candidate.channel, "latest");
  assert.deepEqual(Object.keys(rows).sort(), [...packages].sort());
  let pending;
  for (const name of packages) {
    const row = rows[name];
    assert.equal(row.package, name);
    assert.equal(row.version, candidate.version);
    assert.equal(row.sha, accepted.sha);
    if (row.state === "verified") {
      assert.equal(row.provenance, true);
      assert.equal(row.latest, candidate.version);
      assert(!pending, "out of order");
    } else {
      assert.equal(row.state, "absent");
      assert.equal(row.neverSubmitted, true);
      pending ??= name;
    }
  }
  if (pending) return pending;
  for (const state of [metadata, synced]) assert(typeof state === "boolean");
  return !metadata ? "metadata" : !synced ? "sync" : "done";
}
