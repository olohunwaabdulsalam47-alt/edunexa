# DAUD connector adapter

EDUNEXA exposes a small server-side adapter at `POST /api/daud-connector` for DAUD's signed, owner-approved read-only checks. It does not create a school login, issue Firebase tokens, or replace the school's existing administrator authentication.

Configure these values privately in the EDUNEXA Vercel environment for the intended preview/deployment:

- `DAUD_BASE_URL`: DAUD staging URL while testing, e.g. `https://daud-staging.onrender.com`.
- `DAUD_SITE_ID`: the website record ID shown in DAUD.
- `DAUD_CONNECTOR_KEY_ID`: the key ID generated in that DAUD website record.

Do not add credentials, connector secrets, Firebase service-account JSON, or environment values to Git. The connector secret stays encrypted inside DAUD; this adapter forwards the signed request to DAUD's authorization endpoint, which verifies the HMAC, timestamp, nonce, and current capability grant.

Only `overview:read` and `health:read` are supported by this first adapter. It returns aggregate service metadata only. User records, school records, analytics, and write/management operations are not exposed. Unsupported capabilities fail closed.

The owner must separately approve each capability in DAUD. The adapter is not active until the DAUD site ID and key ID are configured in the target deployment and the website is registered with its adapter URL in DAUD.
