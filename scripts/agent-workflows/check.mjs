import fs from "node:fs";
import { join, dirname, basename, resolve } from "node:path";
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
// Group directories may contain registrations at any depth, even under another skill.
function* registrations(dir, root) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const target = join(dir, entry.name);
    // The documentation setup script creates these resource links, never registrations.
    if (
      entry.isSymbolicLink() &&
      [".claude", ".codex"].some(
        (client) => dir === join(root, "doc", client, "skills", "zudo-history-stash-wisdom"),
      ) &&
      ["docs", "docs-ja"].includes(entry.name) &&
      resolve(dir, fs.readlinkSync(target)) === resolve(root, "doc/src/content", entry.name)
    )
      continue;
    assert(!entry.isSymbolicLink(), "unsafe path " + target);
    if (entry.name === "SKILL.md") {
      inspect(target, false);
      yield target;
    } else if (entry.isDirectory()) {
      yield* registrations(target, root);
    }
  }
}

function declaredName(target) {
  const header = fs
    .readFileSync(target, "utf8")
    .match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1];
  assert(header, "invalid header " + target);
  let name;
  for (const line of header.split(/\r?\n/)) {
    if (!line.trim() || line.startsWith("#")) continue;
    const key = line.match(/^(?:name|"name"|'name')\s*:\s*(.*)$/);
    if (key) {
      const value = key[1].match(/^(?:([a-z0-9-]+)|"([a-z0-9-]+)"|'([a-z0-9-]+)')(?:\s+#.*)?\s*$/);
      assert(!name && value, "ambiguous name " + target);
      name = value[1] ?? value[2] ?? value[3];
    } else {
      // Reject flow mappings, explicit keys, aliases and escaped key spellings.
      assert(/^(?:[a-z][a-z0-9-]*:(?: |$)|  )/.test(line), "unsupported header " + target);
    }
  }
  assert(name, "missing name " + target);
  return name;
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
  const scopes = ["", "doc/"];
  for (const parent of ["packages", "workers"]) {
    if (!inspect(join(root, parent), true)) continue;
    for (const entry of fs.readdirSync(join(root, parent), { withFileTypes: true })) {
      assert(!entry.isSymbolicLink(), "linked package " + entry.name);
      if (entry.isDirectory()) scopes.push(parent + "/" + entry.name + "/");
    }
  }
  const canonical = new Set(names.map((name) => path(".agents/skills/" + name + "/SKILL.md")));
  const reserved = new Set([...names, legacy]);
  for (const scope of scopes)
    for (const client of [".codex", ".agents", ".claude", ".grok"]) {
      const dir = dirname(path(scope + client + "/skills/probe"));
      if (!inspect(dir, true)) continue;
      for (const target of registrations(dir, root)) {
        if (expected.has(target) || canonical.has(target)) continue;
        assert(
          !reserved.has(basename(dirname(target))) && !reserved.has(declaredName(target)),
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
