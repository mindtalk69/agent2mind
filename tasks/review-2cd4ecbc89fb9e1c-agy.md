# Independently review a2a-spec-evidence: A1: sourced A2A protocol evidence for the runtime adapter spike

Implementation branch: agent/muse/a2a-spec-evidence

Reviewed base: 5b8b0388234dd741586780e2c0a07a52fd32663a
Reviewed head: aa88f45a219fe4c5135a86416e77557df311b817
Review exactly this diff: git diff 5b8b0388234dd741586780e2c0a07a52fd32663a aa88f45a219fe4c5135a86416e77557df311b817

Original deliverable: docs/research/a2a-2026-12.md evidence envelope

Original Files: docs/research/a2a-2026-12.md

Original acceptance criteria:
- every section in the brief present
- every claim has source URL and fetchedAt
- fleet support table covers every listed agent with evidence or no evidence found

Original verification: test -f docs/research/a2a-2026-12.md && grep -c fetchedAt docs/research/a2a-2026-12.md

Original constraints:


Inspect the implementation diff and surrounding context. Write only these files:
- tasks/reviews/a2a-spec-evidence-agy-review-2026-12-03-2cd4ecbc89fb9e1c.md
- tasks/reviews/a2a-spec-evidence-agy-review-2026-12-03-2cd4ecbc89fb9e1c.verdict.json

Write tasks/reviews/a2a-spec-evidence-agy-review-2026-12-03-2cd4ecbc89fb9e1c.verdict.json using docs/review-verdict.md: task=a2a-spec-evidence, reviewer=agy/gemini-4-hydrogen-high, base=5b8b0388234dd741586780e2c0a07a52fd32663a, head=aa88f45a219fe4c5135a86416e77557df311b817.

Write the verdict from your own findings; never copy another verdict file.

For every finding use a Markdown heading: ### <id> — <summary> (<severity>). Severity must be blocking, should-fix, or note. Include exactly the same finding ids and severities in the JSON. State explicitly when there are no findings.

Record checks performed and unverified areas. Follow .agents/skills/karpathy-guidelines/SKILL.md. Do not merge or push.

## A2A focus (operator 2026-12-03: agy reviews A2A work for precision)
Check every protocol claim against the primary A2A specification (a2a-protocol.org, github.com/a2aproject/A2A): spec version, exact JSON-RPC method names, task state strings and which are terminal, Agent Card well-known path and required fields, auth schemes, Message/Part/Artifact field names. Any wrong or unsourced wire-level name is blocking, because A3 implements these names. Also verify the fleet-support table does not claim A2A support without evidence.

This is an additional review alongside the gate reviewer; the Orchestrator treats your blocking findings as blocking.