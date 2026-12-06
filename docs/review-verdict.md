# Review verdict files

Write only the `.verdict.json` file named in the review task. The gate renders the Markdown report
from the validated verdict. For example, `tasks/reviews/example.verdict.json` supplies the report
for `tasks/reviews/example.md`. For older reviews that supplied both files, the gate still checks
that the Markdown findings agree with the verdict.

This example includes the optional `details` and `notes` fields. All other fields are required.

```json
{
  "verdict": "reject",
  "reviewer": "agy/gemini-4-hydrogen-high",
  "task": "T27",
  "base": "a47bc56",
  "head": "0123456789abcdef0123456789abcdef01234567",
  "findings": [
    {
      "id": "B1",
      "severity": "blocking",
      "file": "src/assessment.mjs",
      "line": 42,
      "summary": "The scheduler accepts the task before the required reviewer verdict is recorded.",
      "details": "A pending review leaves the task eligible for acceptance.\nRecheck review status before recording acceptance."
    },
    {
      "id": "S1",
      "severity": "should-fix",
      "file": "test/review-verdict.test.mjs",
      "line": null,
      "summary": "Add a test for malformed verdict data."
    }
  ],
  "checks": ["node --test test/review-verdict.test.mjs -> passed"],
  "unverified": ["Integration with the autonomous review gate"],
  "notes": "The review covered the recorded base and head."
}
```

`verdict` is `accept` or `reject`; a reject needs at least one `blocking` finding, and an accept
must have none. `should-fix` and `note` findings are allowed on an accept. Finding IDs are unique,
severity is `blocking`, `should-fix`, or `note`, and each finding has a repository-relative `file`,
an integer `line` or `null`, and a one-line `summary`. `base` and `head` are 7-40 digit hexadecimal
Git SHAs. `reviewer` is written as `agent/model`; `task` is the task ID. `checks` and `unverified`
are arrays of non-empty strings.

Use the optional `details` string for prose about a finding. Use the optional top-level `notes`
string for prose about the review as a whole. Both strings may contain multiple lines. The report
includes `details` below its finding and `notes` under Notes.

Use `parseVerdict(text)` to parse and validate JSON; it returns `{ ok, verdict, errors }`. On malformed
JSON, `verdict` is `null`; on parsed but invalid data, it contains the parsed value and `errors`
describes validation failures. `validateVerdict(obj)` returns `{ ok, errors }`.
`isCleanAccept(verdict)` returns true for an accept with no blocking findings (including accepts with
`should-fix` or `note` findings). `verdictPathFor(reportPath)` computes the paired filename.
