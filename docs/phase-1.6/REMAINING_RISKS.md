# RizeWorld AI Automation — Phase 1.6 Remaining Risks & Limitations

**Date:** 2026-12-14  

---

## 1. Phase 1.6B (CRM AI Operations) Residual Risks & Design Limits

| ID | Description | Status | Notes / Recommended Action |
| :--- | :--- | :--- | :--- |
| **CRM-AI-01** | **In-memory pending confirmation store (`aiConfirmationService.js`)** | Open (Single-Instance OK) | Pending confirmation tokens reside in process memory (`5`-minute TTL). A server restart clears unconfirmed drafts (fail-safe: zero unintended mutations), and multi-instance deployments without sticky sessions would need Redis-backed confirmation storage. |
| **CRM-AI-02** | **Hard delete matches existing `CompanyLead` policy** | Open (Schema Policy) | `CompanyLead` has no `isDeleted` / soft-delete field in Mongoose; confirming a delete executes `CompanyLead.findByIdAndDelete` + notification cleanup, matching manual CRM deletion behavior. If soft-delete with restore is desired later, introduce a schema migration + `isDeleted` filter separately. |
| **CRM-AI-03** | **Live LLM non-determinism & prompt injection surface** | Mitigated (Requires Live QA) | Untrusted lead fields are truncated/projected and confirmation tokens cannot be invoked without user action on `/api/ai/crm/confirm`. Live Chrome QA with real `GEMINI_API_KEY` should be verified in staging before production rollout. |
| **CRM-AI-04** | **No live headless browser E2E test executed for Phase 1.6B preview cards** | Untested at Runtime | Automated suites verify backend API contracts, permissions, replay/expiry guarantees, and Vite bundle compilation; live browser interaction test against staging server remains recommended. |

---

## 2. Phase 1.6A (`SEC-02` & `SEC-08`) Status & Open Security Register

- **`SEC-02` (Secondary verification on `/api/staff/salary-sheet` & alternative salary exposure):** **REMEDIATED**
  - `GET /api/staff/salary-sheet` enforces `protect` + `requirePermission('salarySheet')` + `requireSalaryVerification`.
  - Alternative staff reads (`GET /api/staff`, `GET /api/staff/:id`) strip salary & bank fields when callers lack `'salarySheet'`, `'staffDetail'`, `'removedEmployees'`, or `'superadmin'`.
- **`SEC-08` (Raw `fetch()` usage):** **REMEDIATED FOR SALARY FLOWS; OPEN IN UNRELATED PAGES**
  - `SalarySheet.jsx`, `StaffPerformance.jsx` (`PerformancePasswordGate`), `StaffDetails.jsx`, and `RemovedEmployees.jsx` payroll requests now route through `adminside/src/api.ts`.
  - Unrelated non-salary pages (`Clients.jsx`, `ClientProjects.jsx`, `AddStaff.jsx`, `SalesTracking.jsx`, `StudentAdmissions.jsx`, `Wallet.jsx` PasswordGate) still contain raw `fetch()` calls (covered by `main.jsx` global interceptor, outside Phase 1.6).

| ID | Description | Status | Notes |
| :--- | :--- | :--- | :--- |
| **SAL-01** | Salary mutation endpoints (`/clear-salary`, `/revert-salary`, `/advance`) rely on route permissions without secondary salary-gate JWT | Open (Workflow Compatibility) | Preserved intentionally so `StaffDetails.jsx` and `RemovedEmployees.jsx` workflows are unbroken. |
| **SAL-02** | In-memory `salaryVerifyTokenMemory` resets on browser tab reload | Mitigated (`HttpOnly` Cookie) | Same-site `HttpOnly` cookie keeps verification valid for 15m; cross-origin fallback cleanly locks back to `PasswordGate`. |
| **SEC-01, SEC-03..07, FIN-01, AI-01..05** | Pre-existing Phase 1.1–1.5 security & architecture items (Socket.IO auth, staff-side client financial fields, clock-in IDOR check, etc.) | **OPEN** | Unchanged and carried forward outside Phase 1.6 scope. |
