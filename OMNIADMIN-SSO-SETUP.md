# EDUNEXA ↔ OMNIADMIN SSO setup (integration milestone 1)

This package adds a short-lived one-time handoff from the authenticated OMNIADMIN owner to the existing EDUNEXA SuperAdmin account. It does **not** add general remote CRUD APIs or replace EDUNEXA's dashboard. The existing dashboard continues to perform its own UID/email/role/active checks.

## Required Vercel environment variables

Both Vercel projects must have the exact same randomly generated value for `OMNIADMIN_EDUNEXA_SSO_SECRET` (at least 48 characters; use a password manager's random generator). Generate one value, paste it into both projects, and do not send it in chat or commit it to GitHub.

**OMNIADMIN project**
- Existing `OMNIADMIN_FIREBASE_SERVICE_ACCOUNT` must contain the OMNIADMIN service-account JSON for project `omniadmin-22cfa`.
- Add `OMNIADMIN_EDUNEXA_SSO_SECRET` with the shared random value.

**EDUNEXA project**
- Existing `EDUNEXA_FIREBASE_SERVICE_ACCOUNT` must contain the EDUNEXA service-account JSON for project `edunexa-35d82`.
- Add `OMNIADMIN_EDUNEXA_SSO_SECRET` with the identical shared random value.

Select Production, Preview and Development for each. Keep all credentials server-side only. Redeploy both projects after setting variables.

## Deploy

1. Upload the contents of this package's `edunexa-main` folder to the EDUNEXA GitHub repository root, replacing same-named files. Preserve all other files.
2. Upload the contents of the OMNIADMIN package's `omniadmin-main` folder to the OMNIADMIN repository root.
3. Confirm both Vercel deployments are Ready.
4. In Firebase Console → EDUNEXA → Firestore → Rules, review `firestore.rules.omniadmin`. It tightens the existing SuperAdmin check by requiring the expected UID, email, `/admins/{uid}` role and active flag. It preserves the existing school-owner create/read behavior. Publish only after comparing with your live rules and confirming the admin document fields.
5. Test OMNIADMIN login, open EDUNEXA workspace, and choose **Open EDUNEXA SuperAdmin securely**. The one-time ticket expires after 60 seconds and cannot be exchanged twice.

## Important limitations and safeguards

- This is a single-sign-on handoff to the existing EDUNEXA dashboard, not a full remote management API. It does not yet expose EDUNEXA CRUD operations inside the OMNIADMIN page itself.
- The API functions use Firebase Admin SDK on the server. The service-account JSON is never placed in browser code.
- The shared HMAC secret must be kept private and rotated if exposed.
- The EDUNEXA endpoint checks its own admin document and Auth user before minting a custom token. The one-time ticket ID is stored atomically in Firestore to block replay.
- Firestore Admin SDK bypasses Firestore Rules; therefore the API explicitly checks the expected issuer, OMNIADMIN UID/email, EDUNEXA admin role/active flag, and EDUNEXA Auth user email.
- Vercel Node functions require network access to Firebase. If the service account lacks required permissions, the function fails closed.
- The `omniadminSsoTickets` collection is server-only. Consider configuring Firestore TTL on `expiresAt` later to clean up expired ticket documents; TTL is optional for security.
- Do not set `OMNIADMIN_CONNECTOR_PAIRED=true`; this SSO path does not rely on the starter health endpoint.

## Rollback

If anything fails, remove the SSO button/API files and the bridge page, or roll both GitHub repositories back to the previous deployment. Do not delete the existing EDUNEXA Auth account, admin document, or school data.
