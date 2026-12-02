# EDUNEXA — Enhanced Master Blueprint

**Product:** EDUNEXA  
**Slogan:** One Platform. Every School. Endless Possibilities.  
**Vision:** Provide schools with one secure digital platform for smarter attendance management and school administration.  
**Status:** Live deployment established; functional development and production testing continue.

This document is the master product specification. A feature listed here is a requirement, not proof that it has been implemented. The implementation status below is based on repository inspection and functions demonstrated so far.

## 1. Product principles

1. Attendance management remains the core product.
2. Support multiple independent schools and multiple campuses per school.
3. Enforce school-level data isolation on every server and database operation.
4. Keep privileged actions server-authorised; hiding a button or page is not security.
5. Preserve existing school, student, staff, authentication and audit records during upgrades.
6. Use clear role permissions, audit trails, confirmation for sensitive actions and fail-closed behaviour.
7. Design mobile-first for phones, tablets and desktop browsers.
8. Never describe a planned integration as active until its complete workflow has been tested.

## 2. Design system

- Primary dark green: #073D2B
- Green: #0C6245
- Gold: #D6AD50
- Background: #F4F7F4
- White surfaces, readable contrast, clear focus states and accessible form labels.
- English language initially; architecture should allow additional languages.
- Responsive navigation, dashboard cards, tables, empty states, loading states and useful error messages.
- School logo and approved brand customisation.

## 3. Roles and access boundaries

### Platform Super Admin
Global school applications, verification, school status, platform staff, global settings, announcements, emergency alerts, subscriptions, platform analytics, audit history and platform health.

### Platform Staff
Limited platform-wide duties granted explicitly by the Super Admin. Permissions must be granular and revocable.

### School Administrator / Principal
Only their own school and authorised campuses: school profile, campuses, students, staff, classes, subjects, attendance review, corrections, reports, guardians and school settings.

### Teacher
Only assigned classes, subjects and attendance sessions. Can record and submit attendance, and view permitted history. Cannot approve their own submitted corrections unless separately authorised.

### Student
View-only access to their own permitted attendance and school information. Student access uses the approved school code and EDUNEXA Student ID authentication design. Students never mark their own attendance.

### Parent / Guardian
View only children linked to a verified parent account; receive authorised school communications and attendance notices.

## 4. Core modules

### A. Public website and onboarding
- Public homepage, product information, pricing proposal, FAQs and contact.
- School application, application tracking and secure school login.
- Clear application states: draft, submitted, under review, more information required, approved, rejected, suspended and archived.
- No automatic approval where verification is required.

### B. Global platform control centre
- Live school, student, teacher and platform-staff statistics.
- Pending applications, active/inactive/suspended schools and geographic distribution.
- Maintenance mode with clear public messaging.
- Countries, currencies, time zones, academic settings and feature flags.
- Global announcements and emergency alerts.
- Platform activity feed, searchable audit history and health indicators.
- Admin invitations, granular permissions, MFA, login/device history and sensitive-action confirmations.
- Backup status and recovery-test monitoring.

### C. School verification and lifecycle
- Application review, duplicate detection and request-for-information workflow.
- Secure document upload, malware/type/size validation and reviewer decisions.
- Ownership and accreditation details, verification badge and certificate.
- Multiple campuses, campus locations and maps.
- Renewal reminders, ownership transfer, merger, closure, archive and reinstatement.
- Complete, append-only application and decision history.

### D. Student management
- Create, view, edit and archive student profiles under school scope.
- Unique EDUNEXA Student ID and optional school admission number.
- Student photo, school/campus/class assignment, guardian links and status history.
- QR identification card; QR is an identifier, not proof of physical presence.
- Bulk import with preview, validation, duplicate checks and error report.
- Class promotion, transfer, graduation and secure account recovery.
- Student portal access limited to the authenticated student's own records.

### E. Staff and teacher management
- Staff profiles, qualifications and employment details.
- Teacher, administrator and other staff roles.
- Permission assignment, class/subject allocation and campus scope.
- Staff attendance and leave workflow.
- Active/inactive/suspended status and complete activity history.
- Secure invitations, password recovery and account deactivation.

### F. Attendance (core module)
- Class- and subject-based attendance sessions.
- Teacher-controlled present, absent, late, excused and early-departure statuses.
- Draft, submitted, returned-for-correction and approved states.
- School administrator/principal approval; separation of duties.
- Correction requests with reason, before/after values, approver and timestamps.
- Duplicate prevention, session closing, late-arrival tracking and anomaly flags.
- Daily, weekly, monthly, term and academic-year reports.
- Student attendance percentage and class/school summaries.
- PDF/CSV/XLSX exports with school-scope checks.
- Offline queue with stable operation IDs, conflict handling, duplicate-safe retry and visible sync status.
- Manual sync and automatic sync when connectivity returns.
- Optional QR and campus-location assistance, with teacher supervision and privacy safeguards.
- No biometric or facial recognition feature should be enabled without a separate legal, privacy, security and consent review.

### G. Student and parent portals
- Student: own attendance, profile basics, notices and permitted reports.
- Parent: verified relationship, multiple linked children, attendance notices and school announcements.
- Notification preferences, consent and delivery history.
- Parents cannot view unrelated students.

### H. Academic management (optional expansion)
- Academic sessions, terms, classes, subjects and curriculum.
- Timetables, examinations, continuous assessment and report cards.
- Configurable grading, assignments, learning resources and performance analytics.
- This expansion must not delay a secure, reliable attendance release.

### I. Subscriptions and payments
- Seven-day trial, monthly, quarterly, half-yearly and annual plans.
- Invoices, bank transfer instructions, payment evidence and manual verification.
- Payment provider integration only after provider credentials and test-mode verification.
- Three-day grace period, renewal reminders and expiry enforcement.
- Idempotent payment processing, reconciliation, refunds and disputes.
- A receipt upload alone never confirms payment or activates a subscription.

### J. Communications
- Global and school announcements, emergency alerts and scheduled messages.
- Email, SMS and WhatsApp Business integrations.
- Templates, audience checks, delivery status, failures, retries and credits.
- Publishing a message is not proof that it was delivered.

### K. PWA, offline and reliability
- Valid manifest, icons, install prompt and service-worker lifecycle.
- Cached application shell and offline fallback.
- Offline attendance queue with durable local storage, sync retries and conflict review.
- Authentication and Firebase access must be treated as online unless explicitly supported and tested.
- Backup schedule, restore drills, monitoring and incident response.

## 5. Security and data architecture

- Firebase Authentication, Cloud Firestore, Firebase Storage where required, server-side Firebase Admin APIs and Vercel hosting.
- Keep service-account credentials and connector secrets server-side only.
- Use least-privilege role and school/campus scope checks on every read and write.
- Validate input on the server; never trust client-supplied school IDs, roles or prices.
- Firestore Rules must be tested against every role and cross-school access attempt.
- Admin SDK bypasses Firestore Rules, so every privileged API must perform its own authorisation.
- Audit sensitive actions with actor, role, school, action, target, timestamp, outcome and correlation ID; do not log passwords, tokens or unnecessary personal data.
- Use rate limits, short-lived tokens, replay protection, idempotency keys and safe error messages.
- Secure file uploads with allowlists, size limits, content checks and private storage paths.
- Define retention, export, deletion and backup policies consistent with applicable privacy requirements.
- Keep a documented rollback and incident-response process.

Suggested logical collections include: schools, campuses, students, schoolStaff, parents, attendance, attendanceSessions, attendanceCorrections, classes, subjects, platformSettings, globalAnnouncements, emergencyAlerts, subscriptions, payments, auditLog/platformActivity, notificationJobs and secure server-only nonce/idempotency records. Existing collection names and fields must be inspected before any migration; do not rename or replace live collections based only on this suggested list.

## 6. OMNIADMIN integration

OMNIADMIN is a separate central control centre. Each target website retains its own database and authority.

- Existing verified EDUNEXA capabilities: health:read, overview:read and students:read.
- Current student directory is read-only and returns a limited set of directory fields.
- Future capabilities must be separately scoped, explicitly authorised, server-side and audited.
- Suggested future scopes: students:create, students:update, students:status, staff:read, staff:create, staff:update, attendance:read, attendance:review, schools:read and reports:read.
- Write actions require fresh owner authentication, strict payload validation, school-scope validation, confirmation and an audit record.
- Never add a generic unrestricted database proxy or expose service-account credentials to OMNIADMIN's browser.
- Start with read-only testing, then enable one narrowly scoped write capability at a time.

## 7. Current implementation status

Status labels: **Verified** = demonstrated in a live workflow; **Foundation** = code or interface exists but full production workflow is not verified; **Not verified** = no evidence of a complete implementation/test.

### Verified in recent integration testing
- EDUNEXA production deployment is live.
- OMNIADMIN production deployment is live.
- OMNIADMIN owner authentication was verified.
- EDUNEXA connector health check works.
- Secure read-only overview returned aggregate counts.
- Secure read-only student directory returned one test record.
- Connector scopes health:read, overview:read and students:read were displayed in OMNIADMIN.

### Foundation previously demonstrated; needs full regression testing
- Public homepage and navigation.
- School registration form and campus fields.
- School login and dashboard shells.
- Super Admin dashboard foundation.
- School records and school status controls.
- Student registration/test student record.
- Some staff management.
- Global platform settings, announcements and emergency alerts.
- PWA manifest, service worker and install helper.

### Known gaps from repository inspection
- README explicitly states unfinished placeholder modules and authentication/Firebase features are not all complete.
- School registration page currently says supporting documents are not uploaded and warns that registration is automatically approved; this must be corrected before claiming a verified approval workflow.
- A root-level live Firestore rules file was not found in the inspected repository listing. Do not infer or replace the rules currently published in Firebase.
- School login, student portal, teacher attendance and administrator approval require end-to-end testing.
- The repository does not yet establish that the seven-page workflow is production-ready.
- OMNIADMIN student management is read-only; student create/edit/status actions are not enabled.

### Not yet verified as complete
- All role authentication and granular permissions.
- School data isolation under adversarial tests.
- Full school verification/document upload and approval.
- Complete student and staff lifecycle.
- Complete teacher attendance submission and administrator approval.
- Correction workflow, reports and exports.
- Reliable offline attendance sync.
- Student and parent portals end-to-end.
- Subscription enforcement and verified payment processing.
- Actual SMS/WhatsApp delivery.
- PWA install and offline behaviour on supported devices.
- Backup restore, security review and controlled pilot.

## 8. Delivery roadmap and acceptance gates

1. **Repository and production audit:** map every page, API, collection, role, environment variable name, and current live behaviour. No secret values are copied into source.
2. **Authentication and security:** complete role matrix, school isolation, rules tests, recovery and admin protections.
3. **Student and staff lifecycle:** registration, IDs, profiles, imports, updates, status history and recovery.
4. **Attendance workflow:** teacher capture, submission, administrator approval, corrections, reports and audit.
5. **Student and parent portals:** verified identity and record-level access.
6. **School onboarding and verification:** applications, documents, review, campuses and lifecycle.
7. **PWA and offline:** durable queue, sync conflict handling and install tests.
8. **Subscriptions and communications:** verified payments and delivery integrations.
9. **Optional academic modules:** timetable, exams, results and learning resources.
10. **Security, pilot and launch:** automated and manual tests, backup restore drill, sample-data pilot and release checklist.

### Release acceptance checklist
A release is not complete until:
- All affected pages and navigation work on mobile and desktop.
- Each role can perform only its permitted actions.
- Cross-school reads and writes are denied.
- Attendance submission, approval and correction are auditable.
- Reports reconcile with source records.
- Offline queue retries do not create duplicate attendance.
- Payment and notification states reflect verified provider outcomes.
- Backup restoration has been tested.
- No secrets or unnecessary personal data appear in browser code or logs.
- Production deployment and smoke tests pass.

## 9. Change management

- Inspect existing code and live data structures before each implementation.
- Prefer additive, backward-compatible changes.
- Never delete or bulk-migrate production records without explicit approval and a verified backup.
- Never publish a replacement Firestore Rules file without comparing it to the actual live rules and testing all roles.
- Keep each implementation change reviewable, testable and reversible.
- Update this status document only when the corresponding test evidence exists.
