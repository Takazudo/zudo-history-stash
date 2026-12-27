import { spawnSync } from "node:child_process";
import { safeguards } from "../release/publication.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { check, names } from "./check.mjs";
import { resolve, choose } from "./resolve-bumps.mjs";
import { composite, report } from "./composite.mjs";
import { acquire, freeze, authorize, next, packages, required } from "./release.mjs";
const read = (p) => fs.readFileSync(p, "utf8");
function fixture(t) {
  const root = fs.mkdtempSync(join(tmpdir(), "contracts-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  function put(path, value) {
    const dest = join(root, path);
    fs.mkdirSync(dirname(dest), { recursive: true });
    fs.writeFileSync(dest, typeof value === "string" ? value : JSON.stringify(value));
  }
  function snapshot() {
    return fs
      .readdirSync(root, { recursive: true })
      .sort()
      .map((path) => [
        path,
        fs.lstatSync(join(root, path)).isFile() ? read(join(root, path)) : null,
      ]);
  }
  return { root, put, snapshot };
}
test("clean ordinary guides and entries, no discovery dependency", (t) => {
  check(process.cwd());
  const { root, put, snapshot } = fixture(t);
  populateGuidesAndSkills(put);
  assert.throws(() => check(root));
  check(root, true);
  const initial = snapshot();
  check(root, true);
  check(root);
  assert.deepEqual(snapshot(), initial);
  for (const [path, body] of initial) {
    if (!path.endsWith("SKILL.md") || path.startsWith(".agents")) continue;
    const name = path.split("/")[2];
    assert(body.includes("$ARGUMENTS") && body.includes("unchanged"));
    const dest = join(root, dirname(path), body.match(/Read (\S+)/)[1]);
    assert.equal(
      dest,
      join(root, ".agents/skills", name === "l-make-release" ? "l-release" : name, "SKILL.md"),
    );
  }
  for (const [path, value] of [
    ["CLAUDE.md", read("AGENTS.md")],
    ["doc/AGENTS.md", "@CLAUDE.md"],
    [".grok/skills/l-release/SKILL.md", "stale"],
    [".agents/skills/l-release/SKILL.md", "---\nname: l-release\n'name': other\n---\n"],
  ]) {
    put(path, value);
    assert.throws(() => check(root));
    put(path, read(path));
  }
  const dir = join(root, ".agents/skills/l-release");
  fs.renameSync(dir, root + "/saved");
  assert.throws(() => check(root, true));
  fs.symlinkSync(root + "/saved", dir);
  assert.throws(() => check(root, true));
  fs.unlinkSync(dir);
  fs.renameSync(root + "/saved", dir);
  const link = join(root, ".claude/skills/l-release/SKILL.md");
  fs.unlinkSync(link);
  fs.symlinkSync(dir + "/SKILL.md", link);
  assert.throws(() => check(root, true));
  fs.unlinkSync(link);
  check(root, true);
  for (const scope of ["doc", "packages/core", "workers/viewer"]) {
    const path = scope + "/.codex/skills/unrelated/SKILL.md";
    for (const key of [
      "name: l-release",
      "name: other\n'name': l-release",
      'name: other\n"name": l-release',
      "name: other\n? name\n: l-release",
    ]) {
      put(path, "---\n" + key + "\n---");
      assert.throws(() => check(root, true));
    }
    fs.unlinkSync(join(root, path));
    fs.symlinkSync(dir + "/SKILL.md", join(root, path));
    assert.throws(() => check(root));
    fs.unlinkSync(join(root, path));
    fs.symlinkSync(dir, join(root, scope, ".grok"));
    assert.throws(() => check(root));
    fs.unlinkSync(join(root, scope, ".grok"));
    check(root);
  }
  put(".codex/skills/other/SKILL.md", "---\n'name': 'l-release'\n---");
  assert.throws(() => check(root));
});
const pkg = "@takazudo/a";
const meta = {
  "dist-tags": { latest: "1.2.0", next: "1.1.0-next.9" },
  versions: { "1.2.0": {}, "1.1.0-next.9": {}, "1.1.0-next.10": {} },
};
test("semver lanes, stale tags and graduation", () => {
  assert.deepEqual(choose("1.1.0-next.9", meta), {
    version: "1.1.0-next.10",
    stale: true,
    graduation: true,
  });
  assert.equal(choose("1.3.0", meta).version, "1.3.0");
  for (const bad of [
    null,
    [],
    { ...meta, versions: { "1.2.0": null } },
    { ...meta, "dist-tags": { latest: "1.1.0-next.9" } },
  ])
    assert.throws(() => choose("1.0.0", bad));
});
test("reviewed changes only, no partial writes", async (t) => {
  const { root, put, snapshot } = fixture(t);
  put("pnpm-lock.yaml", "");
  put("doc/package-lock.json", "{}");
  put("ZUDO_DEPS_PINS.md", "source");
  put("package.json", {
    dependencies: {
      [pkg]: "^1.0.0",
      "@takazudo/b": "workspace:*",
      "@takazudo/c": "npm:other@1",
      "@takazudo/d": "catalog:",
      "@takazudo/e": "latest",
    },
    peerDependencies: { [pkg]: "^1" },
  });
  put("doc/package.json", { devDependencies: { [pkg]: "~1.0.0", "@takazudo/z": "1.0.0" } });
  put("fixtures/package.json", "invalid");
  put("other/.git", "");
  put("other/package.json", "bad");
  put("templates/package.json", "bad");
  fs.symlinkSync(root, root + "/loop");
  const before = snapshot();
  const plan = await resolve(root, [pkg, "--apply", "--dry-run", "--json"], () => meta);
  assert.equal(plan.roots.length, 2);
  assert.deepEqual(plan.changes.map((x) => x.next).sort(), ["^1.2.0", "~1.2.0"]);
  assert(plan.review.some((x) => x.kind === "peer"));
  assert(plan.review.some((x) => x.kind === "catalog"));
  await assert.rejects(
    resolve(root, ["--apply"], (name) => {
      if (name !== pkg) throw Error("registry");
      return meta;
    }),
    /registry/,
  );
  await assert.rejects(
    resolve(root, ["--apply"], () => meta),
    /review/,
  );
  assert.deepEqual(snapshot(), before);
  await resolve(root, [pkg, "--apply", "--review=" + plan.fingerprint], () => meta);
  assert.equal(JSON.parse(read(root + "/package.json")).dependencies[pkg], "^1.2.0");
  for (const bad of [[], null, { [pkg]: 1 }, { [pkg]: "" }]) {
    put("doc/package.json", { dependencies: bad });
    await assert.rejects(resolve(root, [], () => meta));
  }
});
function audit(n) {
  return {
    status: n,
    stdout: JSON.stringify({
      metadata: { vulnerabilities: { info: 0, low: 0, moderate: 0, high: n, critical: 0 } },
      advisories: n
        ? { 1: { id: 1, severity: "high", module_name: "dep", vulnerable_versions: "<1" } }
        : {},
    }),
  };
}
test("one composite resolution, native reports, no dry-run writes", async (t) => {
  const { root, put, snapshot } = fixture(t);
  put("pnpm-lock.yaml", "");
  put("package.json", { dependencies: { [pkg]: "1.0.0" } });
  put("doc/package.json", { dependencies: { [pkg]: "1.1.0" } });
  let calls = 0;
  const before = snapshot();
  const result = await composite(
    root,
    ["--dry-run"],
    (manager, args) => {
      assert.equal(manager, "pnpm");
      assert.deepEqual(args.slice(1), args[0] === "audit" ? ["--json"] : ["--json", "--recursive"]);
      if (args[0] === "audit") return audit(1);
      assert.equal(args[0], "outdated");
      return { status: 0, stdout: "{}" };
    },
    () => {
      calls++;
      return meta;
    },
  );
  assert.equal(calls, 1);
  assert.equal(result.before[0].audit.metadata.vulnerabilities.high, 1);
  assert.equal(
    (await composite(root, ["--after"], () => audit(0))).after[0].audit.metadata.vulnerabilities
      .high,
    0,
  );
  assert.deepEqual(snapshot(), before);
  for (const value of [
    { status: 1, stdout: '{"error":"auth"}' },
    audit("1"),
    audit(-1),
    { ...audit(0), status: 1 },
    { ...audit(1), stdout: audit(1).stdout.replace('"dep"', "null") },
  ])
    assert.throws(() => report(value));
});
const hash = (x) => x.repeat(40);
test("one create-only claim under contention", async (t) => {
  const { root } = fixture(t);
  const adapter = {
    active: async () => null,
    create: async (repo, ref, m) => fs.writeFileSync(join(root, "claim"), m, { flag: "wx" }),
    read: async () => read(join(root, "claim")),
  };
  const both = await Promise.all([acquire(adapter, hash("a")), acquire(adapter, hash("a"))]);
  assert.equal(both.filter((x) => x.owner).length, 1);
  assert.equal(both.filter((x) => x.resume).length, 1);
});
test("frozen release approval and ordered idempotent recovery", () => {
  const c = freeze({
    repo: "Takazudo/zudo-history-stash",
    base: "main",
    source: "release/latest",
    main: hash("a"),
    develop: hash("b"),
    head: hash("c"),
    tree: hash("d"),
    targets: [...packages],
    version: "1.0.0",
    channel: "latest",
    additional: [],
  });
  const approval = freeze({ candidate: c, authorized: true });
  const evidence = freeze({
    candidate: structuredClone(c),
    checks: Object.fromEntries([...required, ...c.additional].map((n) => [n, "success"])),
  });
  const live = { main: c.main, head: c.head, tree: c.tree };
  for (const source of ["feature", "sync"])
    assert.deepEqual(authorize({ ...c, source, base: "develop" }), []);
  for (const key of ["main", "head", "tree"])
    assert.throws(() => authorize(c, approval, evidence, { ...live, [key]: hash("e") }));
  for (const mutation of [
    { head: hash("e") },
    { targets: ["core"] },
    { develop: hash("e") },
    { channel: "next" },
  ])
    assert.throws(() => authorize(freeze({ ...c, ...mutation }), approval, evidence, live));
  assert.throws(() =>
    authorize(
      c,
      approval,
      freeze({ ...evidence, checks: { ...evidence.checks, [required[0]]: "skipped" } }),
      live,
    ),
  );
  for (const state of [undefined, "failure", "skipped"]) {
    const checks = { ...evidence.checks };
    if (state) checks["Build and check documentation"] = state;
    else delete checks["Build and check documentation"];
    assert.throws(() => authorize(c, approval, freeze({ ...evidence, checks }), live));
  }
  const round = authorize(c, approval, evidence, live);
  assert.deepEqual(round.candidate.targets, packages);
  assert.throws(() => {
    round.candidate.head = hash("e");
  });
  const bot = freeze({ ...c, head: hash("e") });
  const current = { ...live, head: bot.head };
  const approved = freeze({ ...approval, candidate: bot });
  assert.throws(() => authorize(bot, approved, evidence, current));
  assert.equal(
    authorize(bot, approved, freeze({ ...evidence, candidate: bot }), current).candidate.head,
    bot.head,
  );
  const accepted = { sha: hash("f"), parents: [c.main, c.head], tree: c.tree, tag: "v1.0.0" };
  const rows = Object.fromEntries(
    packages.map((name) => [
      name,
      {
        package: name,
        state: "absent",
        sha: accepted.sha,
        version: c.version,
        neverSubmitted: true,
      },
    ]),
  );
  const writes = [];
  function step() {
    const name = next(round, accepted, rows, false, false);
    writes.push(name);
    Object.assign(rows[name], { state: "verified", provenance: true, latest: c.version });
  }
  step();
  rows.client.state = "unknown";
  assert.throws(step);
  rows.client.state = "absent";
  rows.client.neverSubmitted = false;
  assert.throws(step);
  rows.client.neverSubmitted = true;
  step();
  step();
  assert.deepEqual(writes, packages);
  assert.equal(next(round, accepted, rows, false, false), "metadata");
  assert.equal(next(round, accepted, rows, true, false), "sync");
  rows.ui.provenance = false;
  assert.throws(step);
});
test("actual routing, stable jobs, age and packaging boundaries", () => {
  const yaml = (name) => read(".github/workflows/" + name + ".yml");
  for (const name of [
    "ci",
    "actionlint",
    "security",
    "doc-checks",
    "doc-preview",
    "preview",
    "preview-teardown",
  ]) {
    assert.match(
      yaml(name),
      /pull_request:\n    branches:\n      - main\n      - develop\n      - "base\/\*\*"/,
    );
  }
  for (const name of ["deploy-stash", "deploy-viewer", "doc-deploy"])
    assert.match(yaml(name), /push:\n    branches:\n      - main\n    paths:/);
  for (const name of required)
    assert(
      (yaml("ci") + yaml("security") + yaml("doc-checks")).includes("    name: " + name + "\n"),
    );
  assert.doesNotMatch(yaml("ci"), /labels|skip ci/i);
  assert(
    yaml("ci").includes(
      "if: github.event_name == 'pull_request' && github.base_ref == 'main'\n        run: pnpm release:gate",
    ),
  );
  assert.match(yaml("release"), /push:\n    tags:\n      - "v\*"/);
  assert.doesNotMatch(yaml("release"), /branches:|pull_request:/);
  assert.doesNotMatch(yaml("preview-reaper") + yaml("preview-teardown"), /default_branch/);
  const policy = read("pnpm-workspace.yaml");
  assert.match(
    policy,
    /minimumReleaseAge: 1440\nminimumReleaseAgeExclude:\n  - "@takazudo\/\*"\nconfirmModulesPurge:/,
  );
  const allowed = (name, hours) =>
    hours * 60 >= Number(policy.match(/minimumReleaseAge: (\d+)/)[1]) ||
    name.startsWith(policy.match(/- "(@takazudo\/)\*"/)[1]);
  assert(
    allowed("@takazudo/new", 1) &&
      allowed("normal", 25) &&
      !allowed("@other/new", 1) &&
      !allowed("create-demo", 1),
  );
  assert.match(read("doc/zfb.config.ts"), /claudeResources: false/);
  for (const name of packages) {
    const files = JSON.parse(read("packages/" + name + "/package.json")).files;
    assert(files.length && !files.some((f) => /AGENTS|CLAUDE|skills|agent-workflows/.test(f)));
  }
});

test("release.yml safeguards require prior skipped steps and signed immutable provenance", async () => {
  const yaml = read(".github/workflows/release.yml");
  assert(yaml.includes("node scripts/release/publication.mjs"));
  for (const target of packages)
    assert(
      yaml.includes(
        "github.event_name == 'workflow_dispatch' || steps.safeguards.outputs." +
          target +
          "_already_published == 'false'",
      ),
    );
  const repo = "Takazudo/zudo-history-stash",
    sha = hash("a"),
    ref = "refs/tags/v1.0.0",
    version = "1.0.0";
  const env = {
    GITHUB_REPOSITORY: repo,
    GITHUB_SHA: sha,
    GITHUB_REF: ref,
    GITHUB_EVENT_NAME: "push",
    VERSION: version,
    GITHUB_RUN_ID: "11",
    GITHUB_RUN_ATTEMPT: "2",
  };
  const steps = ["core", "client", "UI"].map((target) => ({
    name: "Publish " + target,
    status: "completed",
    conclusion: "skipped",
  }));
  for (const label of ["core", "client", "UI"])
    steps.push({
      name: "Verify " + label + " publication",
      status: "completed",
      conclusion: "skipped",
    });
  const job = {
    run_attempt: 1,
    run_id: 11,
    head_sha: sha,
    status: "completed",
    conclusion: "failure",
    steps,
  };
  const io = { previous: () => ({ total_count: 1, jobs: [job] }), get: async () => null };
  const empty = packages.map((p) => p + "_already_published=false");
  assert.deepEqual(await safeguards({ ...env, GITHUB_RUN_ATTEMPT: "1" }, io), empty);
  assert.deepEqual(await safeguards(env, io), empty);
  delete job.steps;
  await assert.rejects(safeguards(env, io));
  job.steps = steps;
  steps[0].conclusion = "success";
  await assert.rejects(safeguards(env, io), /non-submission/);
  const name = "@takazudo/zudo-history-stash-core",
    repository = "https://github.com/" + repo,
    path = ".github/workflows/release.yml";
  const record = {
    name,
    "dist-tags": { latest: version },
    versions: {
      [version]: {
        name,
        version,
        dist: {
          integrity: "sha512-" + Buffer.alloc(64).toString("base64"),
          attestations: {
            url: "https://registry.npmjs.org/-/npm/v1/attestations/" + name + "@" + version,
          },
        },
      },
    },
  };
  const predicateType = "https://slsa.dev/provenance/v1";
  const statement = {
    predicateType,
    subject: [
      {
        name: "pkg:npm/%40takazudo/zudo-history-stash-core@1.0.0",
        digest: { sha512: "0".repeat(128) },
      },
    ],
    predicate: {
      buildDefinition: {
        externalParameters: { workflow: { ref, repository, path } },
        internalParameters: { github: { event_name: "push" } },
        resolvedDependencies: [
          { uri: "git+" + repository + "@" + ref, digest: { gitCommit: sha } },
        ],
      },
      runDetails: { metadata: { invocationId: repository + "/actions/runs/11/attempts/1" } },
    },
  };
  io.get = async (p) =>
    p.startsWith("-/")
      ? {
          attestations: [
            {
              predicateType,
              bundle: {
                dsseEnvelope: {
                  payload: Buffer.from(JSON.stringify(statement)).toString("base64"),
                },
              },
            },
          ],
        }
      : p.endsWith("-core")
        ? record
        : null;
  io.verify = async () => {
    throw Error("untrusted signer");
  };
  await assert.rejects(safeguards(env, io), /untrusted signer/);
  io.verify = async (_, identity) => assert.equal(identity, repository + "/" + path + "@" + ref);
  assert.deepEqual(await safeguards(env, io), ["core_already_published=true", ...empty.slice(1)]);
  steps[1].conclusion = "failure";
  const ledger = [];
  await assert.rejects(
    safeguards(env, io, (row) => ledger.push(row)),
    /non-submission/,
  );
  assert.deepEqual(ledger, [name + "@" + version + " verified on latest for " + sha]);
  steps[1].conclusion = "skipped";
  statement.predicate.buildDefinition.resolvedDependencies[0].digest.gitCommit = hash("b");
  await assert.rejects(safeguards(env, io));
  await assert.rejects(safeguards({ ...env, GITHUB_RUN_ATTEMPT: "3" }, io));
});

test("actual workflow shell refuses a retry after submission on registry 404", (t) => {
  const { root, put } = fixture(t);
  const yaml = read(".github/workflows/release.yml");
  const script = yaml
    .split("id: safeguards")[1]
    .split("run: |\n")[1]
    .split("      - name: Publish core")[0]
    .replace(/^          /gm, "");
  assert(!script.includes("pnpm publish"));
  const version = JSON.parse(read("packages/core/package.json")).version;
  const sha = hash("b");
  const job = {
    head_sha: sha,
    run_attempt: 1,
    run_id: 42,
    status: "completed",
    conclusion: "failure",
    steps: [{ name: "Publish core", status: "completed", conclusion: "success" }],
  };
  put("gh", "#!/bin/sh\necho '" + JSON.stringify({ total_count: 1, jobs: [job] }) + "'\n");
  fs.chmodSync(join(root, "gh"), 0o755);
  put(
    "registry.cjs",
    'globalThis.fetch=async()=>({status:404,json:async()=>({error:"Not found"})});',
  );
  const env = {
    PATH: root + ":" + process.env.PATH,
    NODE_OPTIONS: "--require=" + join(root, "registry.cjs"),
    GITHUB_REPOSITORY: "Takazudo/zudo-history-stash",
    GITHUB_SHA: sha,
    GITHUB_RUN_ID: "42",
    GITHUB_REF: "refs/tags/v" + version,
    GITHUB_EVENT_NAME: "push",
    VERSION: version,
    GITHUB_OUTPUT: join(root, "out"),
    GITHUB_STEP_SUMMARY: join(root, "summary"),
  };
  const run = (attempt) =>
    spawnSync("bash", ["-c", script], {
      env: { ...env, GITHUB_RUN_ATTEMPT: attempt },
      encoding: "utf8",
    });
  const retry = run("2");
  assert.equal(retry.status, 1);
  assert.match(retry.stderr, /no positive evidence of non-submission/);
  assert(!fs.existsSync(env.GITHUB_OUTPUT));
  const first = run("1");
  assert.equal(first.status, 0, first.stderr);
  assert.deepEqual(
    read(env.GITHUB_OUTPUT).trim().split("\n"),
    packages.map((p) => p + "_already_published=false"),
  );
});

function populateGuidesAndSkills(put) {
  for (const scope of ["", "doc/"])
    for (const file of ["AGENTS.md", "CLAUDE.md"]) put(scope + file, read(scope + file));
  for (const name of names) {
    const file = ".agents/skills/" + name + "/SKILL.md";
    put(file, read(file));
  }
}

test("recursive skill registration rejects grouped copies and linked paths without touching unrelated entries", (t) => {
  const { root, put, snapshot } = fixture(t);
  populateGuidesAndSkills(put);
  check(root, true);
  const copied = ".agents/skills/group/l-release/SKILL.md";
  put(copied, read(".agents/skills/l-release/SKILL.md"));
  assert.throws(() => check(root), /duplicate/);
  fs.unlinkSync(join(root, copied));
  const other = "doc/.grok/skills/group/tools/helper/SKILL.md";
  for (const declaration of [
    "name: l-release",
    "'name': 'l-release'",
    '"name": "l-release"',
    "name: helper\n'name': l-release",
    "name: helper\n? name\n: l-release",
  ]) {
    put(other, "---\n" + declaration + "\n---\n");
    assert.throws(() => check(root, true));
  }
  put(other, '---\n"name": "helper"\ndescription: >-\n  A useful helper\n---\n');
  put("doc/.grok/skills/group/README.md", "unrelated");
  const wisdom = "doc/.claude/skills/zudo-history-stash-wisdom";
  put(
    wisdom + "/SKILL.md",
    "---\nname: zudo-history-stash-wisdom\nmetadata:\n  topic: documentation\n---\n",
  );
  fs.symlinkSync(join(root, "doc/src/content/docs"), join(root, wisdom, "docs"));
  const before = snapshot();
  check(root, true);
  assert.deepEqual(snapshot(), before);
  const nested = join(root, dirname(other));
  for (const [target, link] of [
    [nested, "loop"],
    [join(root, ".agents/skills/l-release"), "alias"],
    [join(root, copied), "dangling"],
  ]) {
    fs.symlinkSync(target, join(nested, link));
    assert.throws(() => check(root), /unsafe path/);
    fs.unlinkSync(join(nested, link));
  }
  check(root);
});
