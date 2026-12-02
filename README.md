# EDUNEXA

EDUNEXA multi-school web platform source project.

## Publish with Vercel
1. Upload the contents of this folder to the root of the `edunexa` GitHub repository.
2. Keep the Vercel project connected to that repository and the `main` branch.
3. For this static HTML project, use Framework Preset `Other`, Root Directory `./`, and leave Build Command and Output Directory empty unless Vercel requests otherwise.
4. Deploy, then open the HTTPS deployment URL in Google Chrome.

## PWA files
- `manifest.json` defines the installed app identity and icons.
- `service-worker.js` caches the app shell and provides basic offline page fallback.
- `app-install.js` registers the service worker and exposes an install button when the browser supports it.
- `edunexa-192.png` and `edunexa-512.png` are the app icons.

PWA installation depends on browser support, HTTPS, a valid manifest, and successful service-worker registration. The install prompt is controlled by Chrome; this code cannot force Chrome to show it. Offline caching does not mean Firebase operations, sign-in, or live data will work without internet.

## Existing application limitations
This replacement package preserves the original HTML pages and their current implementation. It does not claim that unfinished placeholder modules, authentication flows, or Firebase features have become fully functional. Test each portal and Firebase permission before using real school or student data.


## OMNIADMIN SuperAdmin access correction

The hidden `OLOHUNWA` shortcut has been removed from the Staff Login page.
The existing `super-admin.html` dashboard and its EDUNEXA Firebase
authentication and administrator-role checks are preserved. This source
correction does not yet complete the secure OMNIADMIN-to-EDUNEXA single-sign-on
connector. Do not mark EDUNEXA as connected or enable remote management until
the server-side connector has been installed, configured with server-only
credentials, and verified. The SuperAdmin page remains protected by its own
authentication.


## OMNIADMIN SSO integration milestone 1

Added `api/omniadmin/sso-exchange.js` and `omniadmin-sso.html` for a short-lived, single-use handoff from OMNIADMIN to the existing EDUNEXA SuperAdmin account. Configure `EDUNEXA_FIREBASE_SERVICE_ACCOUNT` and the shared `OMNIADMIN_EDUNEXA_SSO_SECRET` in Vercel. Review `firestore.rules.omniadmin` before publishing; do not overwrite live rules without checking the administrator document fields. Full setup and rollback instructions are in `OMNIADMIN-SSO-SETUP.md`. This is not yet an in-OMNIADMIN remote management API.
