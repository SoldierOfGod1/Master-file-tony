---
status: active
project: blacklist
type: index
---
# 02 - The Blacklist

rain's port-in / port-out (number portability) tracking dashboard and blacklist workflows. Python/FastAPI backend (`the-blacklist`) + React front (`the-blacklist-front`), behind Azure AD / Entra SSO.

## What it is
- **Backend:** `the-blacklist` — FastAPI service (`app/`), auth via Azure AD OAuth (`app/services/auth_service.py`, `app/api/auth.py`), deployed to Kubernetes (`kubernetes/the-blacklist/sit.yaml`).
- **Frontend:** `the-blacklist-front` — React app, SSO login screen + auth gate (`src/components/auth/`), API client in `src/lib/api.ts`.
- **Tracked products:** RainOne Unlimited, Loop Phone, 4G Mobile — port-in / port-out counts and completion %.

## Open threads
- **Azure AD SSO `invalid_client` (AADSTS7000215):** checked 1 Dec 2026. `GET https://the-blacklist-front-sit.vibe.rain.co.za/api/login/sso` returns 302 to Microsoft with `client_id=f1e121a6-4f4f-4192-ad27-b13b6790f65c` and `redirect_uri` `https://the-blacklist-front-sit.vibe.rain.co.za/api/auth/callback`. That is the redirect the runbook in `the-blacklist-front/docs/runbooks/sso-setup.md` asks for. The error code itself is the token exchange, which uses the client secret stored in Vault at `apps/vibe/the-blacklist-front/sit`. The FastAPI backend is not in this repo, and the secret is not read or written from here. Confirm in Vault that the stored value is the secret **value**, not the secret ID, and that it is unexpired.

## Notes in this folder
- _(add project notes here — specs, runbooks, decisions)_
