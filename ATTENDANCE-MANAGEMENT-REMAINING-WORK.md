# EDUNEXA Attendance Management — Completion Work

This file records the remaining implementation and verification work for Section D.
It is a development checklist, not a claim that the listed features are already live.

## Existing foundations verified in the current code
- Secure teacher/staff attendance session creation, submission, and administrator approval API actions exist.
- Administrator pending-attendance list and approval controls exist.
- Attendance correction request and review API actions exist, but the complete request/review interface is not present.
- An approved-session date-range report API and a basic on-screen summary exist.
- The service worker caches application pages/assets, but it does not queue attendance writes for offline submission.

## Remaining work

- [ ] Complete end-to-end administrator approval testing using a dedicated test attendance session; verify submitted sessions appear, approval changes state, and approved sessions disappear from the pending list.
- [ ] Build the attendance correction request interface for authorised teachers/staff, including session/student selection, current status, requested status, mandatory reason, and clear submission feedback.
- [ ] Build the administrator correction review interface with pending requests, before/after status, reason, approve/reject actions, and audit history.
- [ ] Add downloadable PDF attendance reports for a selected date range, class, and approved sessions.
- [ ] Add downloadable Excel-compatible attendance reports for a selected date range, class, and approved sessions.
- [ ] Add administrator-configurable attendance closing-time settings, with validation and clear school-local timezone handling.
- [ ] Add automatic late-arrival and early-departure detection based on configured school times and recorded timestamps; retain manual override only with an audit reason.
- [ ] Add a safe offline attendance outbox with unique operation IDs, duplicate prevention, visible queued/synchronising/synchronised/failed states, and retry after connectivity returns. Never silently mark a queued record as approved.
- [ ] Add attendance analytics for attendance rates, present/absent/late/left-early trends, class comparisons, and date-range filtering.
- [ ] Add anomaly indicators for unusual attendance patterns, duplicate submissions, missing expected sessions, and outlier rates. Indicators must be advisory and explain why they were raised.

## Safety and compatibility requirements
- Preserve all existing student, staff, teacher, attendance, and school records.
- Do not modify or publish Firestore security rules as part of this work.
- Keep all school data scoped to the authenticated school and enforce role checks server-side.
- Keep OMNIADMIN read-only.
- Use Africa/Lagos as the default school timezone while respecting saved school preferences where applicable.
- Do not treat browser/PWA caching as offline write synchronisation.
- Do not report a feature as complete until its interface, server behaviour, failure handling, and mobile workflow have been tested.

## Completion evidence
For each item, record the commit/deployment and the test result here after implementation. A GitHub commit alone does not mean the feature is deployed or verified.
