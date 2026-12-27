---
name: l-zudo-bump
description: Plan or explicitly apply reviewed first-party dependency updates.
disable-model-invocation: true
---

# First-party update

From root run `node scripts/agent-workflows/resolve-bumps.mjs all --json` or substitute exact scoped names. Default plan is read-only. --dry-run wins over --apply throughout, including pins, copies, installs, staging and commits. Stop on incomplete data. Review every independent root and reported peer, catalog, override, template, generated pin and skipped spec. Check peer ranges against selected consumers. Resolve stale tags and seek a decision on graduation or line changes. Never downgrade.

Even when no manifest changes, inspect ZUDO_DEPS_PINS.md and vendored/generated resources against pinned public releases, including scaffold drift and co-version pins. Compare published release notes and package diffs, list affected consumers and compatibility changes. Only with explicit approval of the exact plan use --apply with --review=<fingerprint> from the reviewed plan. Reconcile approved pins and regenerate assets through their own tooling, adapt consumers and mirror user-facing changes. Install once per affected lock root using its pinned manager (pnpm install here), review lock diffs and run frozen installs, b4push, b4push:doc for docs and affected package checks. Preserve manager, trust, build and age policies. Report previous and new versions, reasons, tests, unresolved items and exceptions. No release.
