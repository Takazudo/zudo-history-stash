---
name: l-release-recover
description: Resume an explicitly authorized release by PR, run or version.
disable-model-invocation: true
---

# Recover one round

Resolve the supplied PR, run or version to one ledger using remote branches, PR history, accepted merge parents, tag target, exact Actions runs and logs, GitHub release, deployment records and fresh npm version, integrity, provenance and complete dist-tags for each package. Stop on ambiguity, missing access or mismatch. Keep the original permission, frozen inputs, accepted SHA, targets, version and latest channel. Follow the l-release gates in ../l-release/SKILL.md. Rebuild missing ledger rows from positive evidence only.

Use scripts/agent-workflows/release.mjs to classify each row. Never resend a verified artifact. For unknown state re-query once then park. A 404 alone cannot prove no submission. Require logs proving no publish attempt plus registry absence before retrying an incomplete package. If any submit may have occurred, park until reconciled. Only retry transient failures once per unchanged SHA and run, recording budget durably. With authorization rerun the original immutable tag run only after checking every earlier published package has matching provenance and latest and each remaining row is safe. Verify that the exact-version safeguards skip completed packages. Never republish, move tags, unpublish or use manual npm writes.

If all packages landed, repair only missing verification or metadata with the original approvals. Check for an existing GitHub release before creating notes. Never rerun a publish job for metadata. If only sync failed retry that PR alone against current develop. Source repairs before merge require a new reviewed head and full fresh gates. After merge use a corrective PR and, for immutable artifacts, a separately authorized new patch round. Preserve evidence, warnings, failed commands and run URLs.
