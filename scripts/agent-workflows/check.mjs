import fs from "node:fs";
import { join, dirname } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";

export const names = [
  "l-release",
  "l-release-audit",
  "l-release-recover",
  "l-zudo-bump",
  "l-deps-bump",
];
const legacy = "l-make-release";
function inspect(path, directory) {
  const stat = fs.lstatSync(path, { throwIfNoEntry: false });
  if (stat)
    assert(
      directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1,
      "unsafe path " + path,
    );
  return stat;
}
export function check(root, write = false) {
  function path(file) {
    let p = root;
    inspect(p, true);
    for (const part of file.split("/").slice(0, -1)) {
      p = join(p, part);
      inspect(p, true);
    }
    const dest = join(root, file);
    inspect(dest, false);
    return dest;
  }
  const read = (file) => fs.readFileSync(path(file), "utf8");
  const guides = new Set();
  for (const scope of ["", "doc/"]) {
    assert.equal(read(scope + "CLAUDE.md"), "@AGENTS.md\n");
    const common = read(scope + "AGENTS.md");
    assert(common.startsWith("# ") && !/^\s*@|CLAUDE\.md/im.test(common));
    assert(!guides.has(common), "duplicate guide");
    guides.add(common);
    assert(Buffer.byteLength(common) < 32768);
  }
  const expected = new Map();
  for (const name of names) {
    const file = ".agents/skills/" + name + "/SKILL.md";
    const body = read(file);
    const match = body.match(
      /^---\nname: ([a-z-]+)\ndescription: ([a-zA-Z0-9 ,.-]+)\ndisable-model-invocation: true\n---\n\n# [^@]/,
    );
    assert(
      match && match[1] === name && !/^@|SKILL\.md\s*$/m.test(body),
      "invalid canonical " + file,
    );
    for (const client of [".claude", ".grok"]) {
      for (const entry of client === ".claude" && name === "l-release" ? [name, legacy] : [name]) {
        const target = path(client + "/skills/" + entry + "/SKILL.md");
        expected.set(
          target,
          "---\nname: " +
            entry +
            "\ndescription: " +
            match[2] +
            "\ndisable-model-invocation: true\n---\n\nRead ../../../" +
            file +
            " (repository root " +
            file +
            "). Stop if missing or unreadable. Follow it with all original arguments unchanged, including flags, order and quoting ($ARGUMENTS).\n",
        );
      }
    }
  }
  for (const client of [".codex", ".agents", ".claude", ".grok"]) {
    const dir = dirname(path(client + "/skills/probe"));
    if (!inspect(dir, true)) continue;
    for (const entry of fs.readdirSync(dir)) {
      if (!inspect(join(dir, entry), true)) continue;
      const target = path(client + "/skills/" + entry + "/SKILL.md");
      if (expected.has(target) || (client === ".agents" && names.includes(entry))) continue;
      if (!inspect(target, false)) continue;
      const header = fs.readFileSync(target, "utf8").split(/\r?\n---/)[0];
      // Admit simple unrelated registrations, reject ambiguous YAML keys and aliases.
      const declarations = header
        .split(/\r?\n/)
        .filter((line) => /^\s*(?:name|"name"|'name')\s*:/.test(line));
      assert(
        declarations.length === 1 &&
          /^name: [a-z0-9-]+$/.test(declarations[0]) &&
          !/[\\{}]|^\s*[?&*]|^<<:/m.test(header),
        "ambiguous name " + target,
      );
      assert(
        ![...names, legacy].includes(entry) &&
          ![...names, legacy].includes(declarations[0].slice(6)),
        "duplicate " + target,
      );
    }
  }
  for (const [dest, content] of expected) {
    if (write) {
      fs.mkdirSync(dirname(dest), { recursive: true });
      fs.writeFileSync(dest, content);
    }
    assert.equal(fs.readFileSync(dest, "utf8"), content, dest);
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  check(process.cwd(), process.argv[2] === "--write");
