---
status: active
project: rain-axiom
type: reference
---
# Axiom Prod Catalogue

The confirmed map of rain's production BSS cluster as reached through Axiom Explorer. Look here first before writing any rain data query.

## The cluster at a glance
- ~46 databases, ~5.2 TB, organized by domain: `party`, `account`, `customer`, `product`, `service`, `resource`, `snowflake`, and more.
- Axiom Explorer lives at `/axiom` in the app (backend `/api/v1/axiom/*`). Every endpoint is **read-only** with PII redaction baked in.

## Source of truth + local copy
- Live: Axiom Explorer cross-DB joins walk the per-domain databases.
- Local catalogue: `docs/axiom/axiom-prod-catalogue.json`, `docs/axiom/axiom-prod-columns.json`, `docs/axiom/axiom-prod-summary.md`.
- Regenerate the local catalogue with `python scripts/crawl-axiom.py`.
- The endpoint→Axiom table map (83 rows) lives in code at `backend/internal/axiom/correlate.go`.

## Hard rules
- **Read-only.** Never UPDATE / INSERT / DELETE directly on Axiom tables.
- **All writes go through the Snowflake middleware.**

## To fill in over time
- Confirmed table paths per domain, as they're verified.
- Cross-DB join keys used in practice.
- Common query recipes (customer 360, daily CDR / usage, etc.).
