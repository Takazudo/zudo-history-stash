import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { inventory, resolve } from "./resolve-bumps.mjs";

const object = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
const severities = ["info", "low", "moderate", "high", "critical"];
export function report(result) {
  assert(!result.error && [0, 1].includes(result.status), "audit unavailable");
  const data = JSON.parse(result.stdout);
  assert(object(data) && !Object.hasOwn(data, "error") && !Object.hasOwn(data, "code"));
  const totals = data.metadata?.vulnerabilities;
  assert(object(totals));
  for (const key of severities) assert(Number.isSafeInteger(totals[key]) && totals[key] >= 0);
  const count = severities.reduce((n, key) => n + totals[key], 0);
  if (Object.hasOwn(totals, "total")) assert.equal(totals.total, count);
  const npm = Object.hasOwn(data, "vulnerabilities");
  const entries = npm ? data.vulnerabilities : data.advisories;
  assert(object(entries));
  const findings = Object.values(entries);
  assert.equal(Boolean(findings.length), Boolean(count));
  assert.equal(result.status, count > 0 ? 1 : 0);
  for (const item of findings) {
    assert(object(item) && severities.includes(item.severity));
    assert(totals[item.severity] > 0);
    const name = npm ? item.name : item.module_name;
    assert(typeof name === "string" && name.trim());
    if (npm)
      assert(
        Array.isArray(item.via) &&
          item.via.length &&
          item.via.every((v) =>
            typeof v === "string"
              ? v.trim()
              : object(v) && typeof v.title === "string" && v.title.trim(),
          ),
      );
    else
      assert(
        Number.isSafeInteger(item.id) &&
          item.id > 0 &&
          typeof item.vulnerable_versions === "string" &&
          item.vulnerable_versions.trim(),
      );
  }
  return data;
}
export async function composite(root, args = [], run = spawnSync, lookup) {
  assert(args.every((a) => ["--after", "--json", "--dry-run"].includes(a)));
  const index = inventory(root);
  assert(index.roots.length);
  const after = args.includes("--after");
  const reports = index.roots.map(({ dir, manager }) => {
    assert(
      ["pnpm", "npm"].includes(manager),
      "obtain equivalent native report manually for " + manager,
    );
    const options = { cwd: join(root, dir), encoding: "utf8", maxBuffer: 16 * 1024 * 1024 };
    const audit = report(run(manager, ["audit", "--json"], options));
    return { dir, manager, audit };
  });
  if (after) return { after: reports };
  const firstParty = await resolve(root, ["--dry-run"], lookup, index);
  for (const row of reports) {
    const result = run(
      row.manager,
      row.manager === "pnpm" ? ["outdated", "--json", "--recursive"] : ["outdated", "--json"],
      {
        cwd: join(root, row.dir),
        encoding: "utf8",
      },
    );
    assert(!result.error && [0, 1].includes(result.status));
    const outdated = JSON.parse(result.stdout);
    assert(object(outdated) && !outdated.error && !outdated.code);
    row.thirdParty = Object.fromEntries(
      Object.entries(outdated).filter(([name]) => !name.startsWith("@takazudo/")),
    );
  }
  return { before: reports, firstParty };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  console.log(JSON.stringify(await composite(process.cwd(), process.argv.slice(2)), null, 2));
