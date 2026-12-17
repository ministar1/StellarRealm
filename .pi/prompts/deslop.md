---
description: Simplify the current change while preserving behavior
---
Review the current change and its callers. Simplify duplication, speculative abstractions, unnecessary state and checks already guaranteed by types or trusted boundaries. Keep the scope local and preserve comments that explain constraints.

Apply routine, behavior-preserving cleanup directly. Check apparent dead code for public, generated or extension entry points. Preserve compatibility, persisted data, validation, authorization, recovery and error handling. Keep tests meaningful.

Before a significant or uncertain removal, explain the impact and proposed replacement and get explicit approval. Continue independent cleanup while a decision is pending.

Check the final diff and follow AGENTS.md for verification. Summarize what changed, what was left for a decision and what passed.
