---
name: l-release-audit
description: Review release impact and evidence without changing files.
disable-model-invocation: true
---

# Read-only impact audit

Accept a PR, run or version and optional narrow scope. Use read-only GitHub, npm metadata and git show/log/diff on available objects. No fetch, builds, writes, posts or dispatch. Stop on missing facts. Compare each destination's last verified delivered tree (empty for a confirmed first release) to the proposed main plus frozen develop tree and later to the final candidate. Compare each packed file list, exports, versions and lock dependencies against prior artifacts. List every included PR and unexpected change, including bots. For each affected path record old and new behavior, evidence with SHA and file or URL, gap, rationale and suggested correction. Include HTTP/OpenAPI, SDK and UI APIs, defaults, credentials and operator steps, schema and migration impact, README, English and Japanese guides, examples, templates, local skills, per-package source notes and generated changelogs. Explain omissions for unchanged surfaces. Evaluate combined compatibility and recommend one stable increment.

Report publish or skip separately for core, client and UI. A package change requires the whole lockstep trio. With no package impact skip all three and the tag. Check main deployment path filters separately for stash, viewer and docs, including effects of version files. Require owner approval for the full resulting set. Return blockers and missing check, provenance, deployment and smoke evidence. Repeat after all edits and before acceptance.
