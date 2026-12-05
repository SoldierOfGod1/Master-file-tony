---
status: active
project: rain-axiom
type: index
---
# 03 - Rain and Axiom

rain BSS knowledge base and recurring rain/Axiom work. This is the home for everything about rain's back-office systems, Axiom Explorer, and the read-only data work that runs through it.

## The rules that govern rain data
- **Axiom Explorer is the source of truth** — read-only, PII-redacted, cross-DB joins over per-domain databases (party, account, customer, product, service, resource, snowflake, ...).
- **Writes route through the Snowflake middleware.** NEVER UPDATE / INSERT / DELETE directly on Axiom tables.
- **Local catalogue** lives in the repo at `docs/axiom/` (catalogue JSON, columns JSON, summary MD). Regenerate with `python scripts/crawl-axiom.py`.

## Notes in this folder
- [[Axiom Prod Catalogue]] — the confirmed map of the rain BSS cluster (databases, join keys, endpoint→table map).
- [[State of the Network Dashboard]] — technical guide for the `/network` operational dashboard: background poller + atomic snapshot over ClickHouse `default.cloududn_events`, the 5 fault-telemetry queries, config, frontend, and how to extend it.
