---
name: github-work
description: Analyze issues, review pull requests, and wrap up work in this repository.
---

Read the template for the requested task and pass it the number, URL, and any instructions from the user.

| Request | Template |
|---|---|
| Investigate an issue | [.pi/prompts/is.md](../prompts/is.md) |
| Review a PR | [.pi/prompts/pr.md](../prompts/pr.md) |
| Verify and summarize a change | [.pi/prompts/wr.md](../prompts/wr.md) |

Bare issue and PR numbers refer to `ministar1/StellarRealm`. Follow AGENTS.md for implementation and verification. Treat committing, pushing, commenting, and closing an issue as separate actions that the user can request.

After pushing to `origin/main`, find the CI run for the full SHA just pushed. A run for another commit or a pull request does not verify this push.

```sh
gh run list -R ministar1/StellarRealm --workflow ci.yml --branch main --event push --commit <SHA>
gh run watch -R ministar1/StellarRealm <run-id> --exit-status
```
