# EDUNEXA Attendance Management — Progress and Verification

This checklist separates code implementation from live testing. A GitHub commit or Vercel deployment alone does not mean a workflow has been tested.

## Current implementation progress

- [ ] Complete administrator attendance approval testing — administrator pending list and approval action exist; verify a fresh teacher-submitted session end-to-end with a test account.
- [x] Attendance correction request and review interface — teacher/staff request form, administrator review queue, approve/reject actions, and server-side school/role checks added. Live workflow test still required.
- [x] Attendance PDF reports — approved-session report can be opened in a print view and saved as PDF. Live report test still required.
- [x] Attendance Excel reports — downloadable Excel-compatible CSV with student, class, date, status, arrival and departure columns. This is CSV, not a native .xlsx workbook; live export test still required.
- [x] Attendance closing-time settings — administrator can configure school start time, attendance closing time, and late grace period. Settings save/load test still required.
- [x] Automatic late and early-departure detection — server compares submitted arrival/departure times against the saved school start/closing times and grace period. Live test with controlled sample times still required.
- [x] Offline attendance recording and synchronisation — IndexedDB stores one pending draft per signed-in account; reconnect synchronises it as a draft using a server idempotency key. Teacher must review and submit the synced draft. Offline/reconnect test still required.
- [x] Attendance analytics and anomaly detection — class summaries, attendance rates, duplicate-session signals, low-attendance signals and early-departure signals. Indicators are advisory and require human review. Live test still required.

## Existing foundations retained
- Secure teacher/staff attendance session creation, submission, and administrator approval API actions.
- Administrator pending-attendance list and approval controls.
- Approved-session date-range report API.
- School-scoped access and role checks in the server workflow API.

## Important behaviour and limitations
- PDF export uses the browser print dialog; choose “Save as PDF”.
- Excel export is an Excel-compatible CSV file, not a native .xlsx workbook.
- Automatic late/early detection requires arrival/departure times to be entered for the student. It does not invent timestamps.
- Late threshold = configured school start time plus the grace period. Early departure = recorded departure before configured closing time.
- Offline drafts remain local to the device until synchronised. They are created as server drafts and are not automatically submitted or approved.
- Analytics flags are advisory; they do not prove misconduct or data errors.
- Attendance report and analytics use approved sessions only.

## Safety and compatibility requirements
- Preserve existing student, staff, teacher, attendance, and school records.
- Do not modify or publish Firestore security rules as part of this work.
- Keep all school data scoped to the authenticated school and enforce role checks server-side.
- Keep OMNIADMIN read-only.
- Use the saved school timezone for school-local display; attendance time comparisons use the configured HH:MM school clock values.
- Do not treat browser/PWA page caching as offline write synchronisation.
- Do not mark the section fully complete until the live tests above have passed.

## Next live tests
1. Teacher submits a new attendance session; administrator reviews the student-level entries and approves it.
2. Teacher requests a correction; administrator approves and separately rejects test requests; verify the approved record changes only on approval.
3. Generate a report for a date range containing approved attendance; test both PDF and CSV downloads.
4. Save new attendance hours and grace period; record sample arrival/departure times on both sides of the configured thresholds.
5. Test offline draft creation, close/reopen the dashboard, reconnect, verify synchronisation, then submit the synced draft.
6. Generate analytics for a range with approved sessions and review each advisory signal.

## Recent implementation commits
- `6e9d4ab` — correction listing and detailed report data
- `290fc86` — correction review interface and downloadable reports
- `37fcb47` — attendance start/closing time preferences
- `b04c4e0` — IndexedDB offline attendance draft queue
- `4ce201a` — attendance analytics and advisory anomaly signals
- `837474e` — server-side late and early-departure detection
- `e73903e` — idempotent offline attendance synchronisation
