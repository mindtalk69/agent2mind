# Routing log

Dispatch rows (one per finished dispatch):
`date | agent | lane | files | result (merged / fixed / dropped) | note`

Wiki log entries (LLM Wiki pattern; ignored by parseRoutingLog):
`## [YYYY-MM-DD] <ingest|query|lint> | <title>`

## [2026-11-04] ingest | LLM Wiki pattern + consistency remediation

Adopted the LLM-wiki key map (`schema` / `index` / `log` / `glossary`), added `docs/LLM-WIKI.md`,
and recorded the current working-tree state in `docs/HANDOFF.md`. No agent dispatch has run against
this repository yet; the ladder stays absent until one does.
