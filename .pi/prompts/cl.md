---
description: Audit and complete unreleased changelog entries
---
Review commits since the newest stable release tag reachable from HEAD. Use the same package set as [the release script](../../scripts/release.mjs) (`getPublicWorkspacePackages()` with a changelog). Check each affected package's `[Unreleased]` section.

- Cover user-visible changes. Skip housekeeping, documentation-only changes and generated catalog churn unless they change product behavior.
- Also record dependency changes in coding-agent when they affect its users.
- Add missing entries in the existing format. Keep released sections intact. For external contributions include the PR and author links.
- Propose release highlights for approval before adding a `### New Features` section to coding-agent.

Report the tag, entries added and any unresolved commits.
