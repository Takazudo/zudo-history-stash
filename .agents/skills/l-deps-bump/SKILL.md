---
name: l-deps-bump
description: Combine native advisory reports and one first-party plan with safe dependency updates.
disable-model-invocation: true
---

# Composite update

Use scripts/agent-workflows/composite.mjs once per invocation. Its plan includes l-zudo-bump exactly once. Follow ../l-zudo-bump/SKILL.md for impact, pins and checks without invoking its resolver again. Pass --dry-run through every stage. No dry-run writes, installs, copies or commits. Inspect manager-native baseline reports for published dependency advisories in each lock root. Network, malformed or auth errors block. Compare native outdated reports, package changes and published remediation ranges. Reconcile third-party compatible patch/minor candidates and the first-party rows into one explicit reviewed plan per root. Record advisory IDs, reachable consumers, required migrations and reasons for deferring majors or unavailable fixes. No forced fixes, blanket overrides, relaxed policy or suppressed findings.

Only on explicit approval apply that combined plan once per root with reviewed manifest edits and one pinned manager resolution per root. Never use npm install in a pnpm workspace. Preserve documented exceptions. Reinstall frozen and run root-specific tests. Use --after for final native reports without another resolution. Compare residual and new findings with baseline, including blockers and tests. No release.
