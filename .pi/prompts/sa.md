---
description: Prepare a GitHub security advisory and apply explicitly requested changes
argument-hint: "<advisory-url-or-draft-path>"
---
Work on $ARGUMENTS using `gh`. Default to a local draft. A file path, frontmatter, or positive feedback on the wording grants no permission to update GitHub. Updating the draft on GitHub, requesting a CVE, publishing and other state changes each require an explicit user request for that action and advisory.

## Check the facts

Identify the repository and GHSA from the URL or draft. Read the current advisory with `gh api repos/<owner>/<repo>/security-advisories/<GHSA>`. Preserve the original severity, CVSS vector and score. Verify the affected packages and ranges, patched versions, impact, CWE, credits and references against the code history, tags and releases.

Use pasted discussion when available. Otherwise disclose that comments were excluded. Do not probe guessed endpoints or use browser cookies. Resolve material uncertainties with the user, including disputed CVSS metrics. Ask for a CVE decision if needed.

## Local draft

Save private Markdown in the system temporary directory. Return its path and the advisory URL. Use the following format.

```markdown
---
advisory_url: https://github.com/<owner>/<repo>/security/advisories/<GHSA>
owner: <owner>
repo: <repo>
ghsa_id: <GHSA>
summary: <short advisory summary>
original_severity: <low|medium|high|critical|null>
original_cvss_vector: <original CVSS:3.1/... or null>
original_cvss_score: <original number or null>
severity: <proposed/confirmed low|medium|high|critical>
cvss_vector: <proposed/confirmed CVSS:3.1/...>
cvss_score: <proposed/confirmed number>
cwe_ids:
  - CWE-...
vulnerabilities:
  - package:
      ecosystem: npm
      name: <package-name>
    vulnerable_version_range: <range>
    patched_versions: <range-or-version>
request_cve: false
---

# <Advisory title>

<Concise description of the vulnerability and vulnerable behavior.>

## Info
<Root cause and relevant technical details for maintainers. Exclude exploit strings, payloads and PoC steps.>

## Impact
<Prerequisites, realistic deployments and consequences.>

## Affected versions
<Affected and patched versions.>

## The solution
<Fix and release details.>

## Recommendations
<Upgrade guidance and mitigations.>

## Workarounds
<Omit if none.>

## Timeline
<Verified dates only.>

## Credits
<Omit if not applicable.>

## References
<Links to fixes, releases and documentation.>
```

## Authorized operations

Re-read the draft and compare the target and current GitHub state with the approved change. If they differ materially, resolve the discrepancy before writing.

- **Update** with `gh api -X PATCH repos/<owner>/<repo>/security-advisories/<GHSA> --input <payload.json>`. Map the body to `description`, `cvss_vector` to `cvss_vector_string`, and include `summary`, `cwe_ids`, `vulnerabilities` and the applicable severity. Keep original scores, identifiers and CVE intent out of the payload.
- **Request a CVE** only with both explicit user authorization and `request_cve: true`. Use `gh api -X POST repos/<owner>/<repo>/security-advisories/<GHSA>/cve`. Report any existing request or assignment.
- Verify the resulting advisory. Report its URL, affected and patched versions, original and updated severity/vector/score, CVE status and actions actually taken.
