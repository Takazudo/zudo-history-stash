import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { realpathSync, appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const repo = "Takazudo/zudo-history-stash";
const url = "https://github.com/" + repo;
const workflow = ".github/workflows/release.yml";
const targets = ["core", "client", "ui"];
const names = [
  "@takazudo/zudo-history-stash-core",
  "@takazudo/zudo-history-stash",
  "@takazudo/zudo-history-stash-ui",
];
const registry = "https://registry.npmjs.org/";
async function get(path) {
  const response = await fetch(registry + path, {
    redirect: "error",
    signal: AbortSignal.timeout(20000),
  });
  if (response.status === 404 && path.startsWith("@")) {
    const body = await response.json();
    assert.equal(body.error, "Not found");
    return null;
  }
  assert.equal(response.status, 200);
  const result = await response.json();
  assert(result && typeof result === "object" && !Array.isArray(result));
  return result;
}
function previous(run) {
  return JSON.parse(
    execFileSync("gh", ["api", "repos/" + repo + "/actions/runs/" + run + "/attempts/1/jobs"], {
      encoding: "utf8",
    }),
  );
}
async function verify(bundle, identity) {
  // Resolve the verifier bundled with the runner's npm, never from the workspace.
  const npm = realpathSync(execFileSync("which", ["npm"], { encoding: "utf8" }).trim());
  const sigstore = createRequire(npm)("sigstore");
  await sigstore.verify(bundle, {
    certificateIssuer: "https://token.actions.githubusercontent.com",
    certificateIdentityURI: new RegExp("^" + identity.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "$"),
  });
}

async function authenticate(record, name, env, io) {
  const { VERSION: version, GITHUB_REF: ref, GITHUB_SHA: sha, GITHUB_RUN_ID: run } = env;
  const entry = record.versions[version];
  assert.equal(entry.name, name);
  assert.equal(entry.version, version);
  assert.equal(record["dist-tags"].latest, version);
  assert.deepEqual(
    Object.keys(record["dist-tags"]).filter((k) => record["dist-tags"][k] === version),
    ["latest"],
  );
  const digest = entry.dist.integrity;
  assert.match(digest, /^sha512-[A-Za-z0-9+/]{86}==$/);
  const path = "-/npm/v1/attestations/" + name + "@" + version;
  assert.equal(decodeURIComponent(entry.dist.attestations.url), registry + path);
  const { attestations } = await io.get(path);
  const type = "https://slsa.dev/provenance/v1";
  const matches = attestations.filter((a) => a.predicateType === type);
  assert.equal(matches.length, 1);
  const { bundle } = matches[0];
  await io.verify(bundle, url + "/" + workflow + "@" + ref);
  const statement = JSON.parse(Buffer.from(bundle.dsseEnvelope.payload, "base64").toString());
  assert.equal(statement.predicateType, type);
  assert.deepEqual(statement.subject, [
    {
      name: "pkg:npm/" + name.replace("@", "%40") + "@" + version,
      digest: { sha512: Buffer.from(digest.slice(7), "base64").toString("hex") },
    },
  ]);
  const build = statement.predicate.buildDefinition;
  assert.deepEqual(build.externalParameters.workflow, { repository: url, path: workflow, ref });
  assert.equal(build.internalParameters.github.event_name, "push");
  assert.deepEqual(build.resolvedDependencies, [
    { uri: "git+" + url + "@" + ref, digest: { gitCommit: sha } },
  ]);
  assert.equal(
    statement.predicate.runDetails.metadata.invocationId,
    url + "/actions/runs/" + run + "/attempts/1",
  );
}

export async function safeguards(env, io = { get, previous, verify }, recordVerified = () => {}) {
  const {
    GITHUB_RUN_ATTEMPT: attempt,
    GITHUB_RUN_ID: run,
    GITHUB_SHA: sha,
    VERSION: version,
  } = env;
  assert.equal(env.GITHUB_REPOSITORY, repo);
  assert.match(version, /^\d+\.\d+\.\d+$/);
  if (env.GITHUB_EVENT_NAME === "workflow_dispatch") return [];
  assert.equal(env.GITHUB_EVENT_NAME, "push");
  assert.equal(env.GITHUB_REF, "refs/tags/v" + version);
  assert.match(sha, /^[a-f0-9]{40}$/);
  assert.match(run, /^[1-9]\d*$/);
  assert(["1", "2"].includes(attempt), "retry budget exhausted");
  let steps;
  if (attempt === "2") {
    const data = await io.previous(run);
    assert.equal(data.total_count, 1);
    assert.equal(data.jobs.length, 1);
    const job = data.jobs[0];
    assert.equal(job.head_sha, sha);
    assert.equal(String(job.run_id), run);
    assert.equal(job.run_attempt, 1);
    assert.equal(job.status, "completed");
    assert.equal(job.conclusion, "failure");
    assert(Array.isArray(job.steps));
    steps = job.steps;
  }
  const results = [];
  let pending = false;
  for (const [i, name] of names.entries()) {
    const record = await io.get(name.replace("/", "%2f"));
    if (record !== null) {
      assert.equal(record.name, name);
      const tags = record["dist-tags"];
      assert(tags && typeof tags === "object" && !Array.isArray(tags));
      assert(
        typeof tags.latest === "string" &&
          tags.latest.length &&
          Object.hasOwn(record.versions, tags.latest),
      );
      assert(
        record.versions && typeof record.versions === "object" && !Array.isArray(record.versions),
      );
    }
    const present = record !== null && Object.hasOwn(record.versions, version);
    if (steps) {
      const publish = steps.filter((s) => s.name === "Publish " + (i === 2 ? "UI" : targets[i]));
      assert.equal(publish.length, 1);
      assert.equal(publish[0].status, "completed");
      if (present) assert(["success", "failure"].includes(publish[0].conclusion));
      else {
        assert.equal(publish[0].conclusion, "skipped", "no positive evidence of non-submission");
        const verification = steps.filter(
          (s) => s.name === "Verify " + (i === 2 ? "UI" : targets[i]) + " publication",
        );
        assert.equal(verification.length, 1);
        assert.equal(verification[0].status, "completed");
        assert.equal(verification[0].conclusion, "skipped");
      }
    }
    if (present) {
      assert(steps && !pending, "unexpected existing version");
      await authenticate(record, name, env, io);
      recordVerified(name + "@" + version + " verified on latest for " + sha);
    } else {
      if (record) assert(!Object.values(record["dist-tags"]).includes(version));
      pending = true;
    }
    results.push(targets[i] + "_already_published=" + present);
  }
  return results;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // Preserve evidence of completed deliveries even if a later row blocks all outputs.
  const rows = await safeguards(process.env, undefined, (row) =>
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, row + "\n"),
  );
  for (const row of rows) {
    appendFileSync(process.env.GITHUB_OUTPUT, row + "\n");
  }
}
