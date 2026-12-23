# RizeWorld — Phase 1.2 Remaining Risks & Security Register

**Phase:** 1.2 — Service Extraction and Ledger Consistency  
**Date:** 2026-12-14  
**Policy:** Every open security risk identified in Phase 1.1 remains tracked below. None were silently marked resolved by Phase 1.2 service extraction.

---

## 1. Carried-Forward Open Phase 1.1 Security Risks

| ID | Risk Description | Status | Impact | Recommended Next Action |
| :--- | :--- | :--- | :--- | :--- |
| **SEC-01** | Socket.IO room registration does not yet have verified JWT handshake authentication. | **OPEN** | Unauthenticated or spoofed socket clients could join internal notification/work rooms (`join_staff_room`, admin rooms) and observe realtime events. | Add JWT handshake middleware on `socket.io` server initialization (`io.use(...)`) verifying auth token identity and restricting room joins to authorized user/role. |
| **SEC-02** | Salary-sheet endpoint (`GET /api/staff/salary-sheet`) may not enforce `requireSalaryVerification` token check at route level consistently across all consumers. | **OPEN** | An admin/subadmin with broad permission or stolen auth JWT might query salary sheet rows without completing the secondary salary gate. | Require `requireSalaryVerification` middleware on `/api/staff/salary-sheet` and all salary/advance mutation routes after ensuring `adminside` pages attach `x-salary-verify-token`. |
| **SEC-03** | Ordinary staff may receive client financial fields (`totalPrice`, `paidAmount`, `pendingAmount`, `payments`) through `GET /api/clients` and `GET /api/clients/:id`. | **OPEN** | Confidential client pricing and payment history can leak to non-admin operational staff fetching client deliverables. | Strip/omit financial keys in client read projections whenever requester role is ordinary staff without `clients`/`dashboard` financial permission. |
| **SEC-04** | Clock-in / clock-out endpoints may allow actions against another staff member's ID without sufficient self-identity enforcement. | **OPEN** | A logged-in staff member could manipulate attendance records for a different employee by substituting `staffId` / `params.id`. | Enforce `req.user._id === targetStaffId` unless caller is an authorized admin/HR manager. |
| **SEC-05** | Permissions for notifications, blogs, masterpool, counselors, and reportees require systematic audit and backend RBAC alignment. | **OPEN** | Unchecked or overly permissive endpoints in auxiliary modules could permit horizontal or vertical privilege escalation or unintended AI tool exposure later. | Audit route middleware across notification, blog, masterpool, counselor, and reportee modules and bind explicit `requirePermission(...)` checks before AI tool registration. |
| **SEC-06** | In-memory rate limiting, idempotency cache, and auth/ledger TTL cache (`MemoryCache`) will not share state across multiple backend instances. | **OPEN** | Horizontal scaling beyond a single Node process would allow bypassed OTP rate limits, duplicate idempotency bypasses, and stale cross-node cache invalidation. | Acceptable for single-instance deployment; adopt Redis-backed shared store if multi-instance scaling is introduced in the future. |
| **SEC-07** | Staff-side (`stafSide`) and mobile (`stafSideMobile`) runtime end-to-end verification remains incomplete. | **OPEN** | `stafSide/node_modules` is absent in this workspace and mobile simulator checks were not executed; UI regressions against hardened backend endpoints are unverified at runtime. | Install dependencies in `stafSide` / `stafSideMobile` and run full manual/E2E login, clock-in/out, deliverable update, and salary-lock tests in staging. |
| **SEC-08** | Some `adminside` pages still use raw `fetch` instead of the shared `adminside/src/api.ts` client. | **OPEN** | Raw `fetch` calls can omit standardized auth headers, credentials, cache clearing, or 401/403 redirect handling (`SalarySheet.jsx`, `Clients.jsx`, `Wallet.jsx`). | Migrate remaining raw `fetch` calls in `adminside/src/pages/` to the shared API client with consistent token & error handling. |

---

## 2. Phase 1.2 Architecture & Operational Risks

| ID | Risk Description | Impact | Mitigation / Next Action |
| :--- | :--- | :--- | :--- |
| **FIN-01** | **Standalone MongoDB lacks multi-document ACID transactions.** | If production or staging runs a standalone `mongod` rather than a replica set / Atlas cluster, paired writes (`Transaction` + `Client`, or `Staff` + `Transaction`) rely on compensating rollback, which cannot recover from an abrupt mid-write process crash. | Confirm production `MONGO_URI` points to a MongoDB replica set / Atlas cluster so `money.runWithOptionalTransaction` uses native ACID sessions. |
| **FIN-02** | **Duplicate calculation mirror on frontend (`adminside/src/utils/salaryCalculator.js` & `stafSide/.../StaffProgressReport.jsx`).** | Backend `salaryService.js` now matches `salaryCalculator.js`, but `clearSalary` still honors client-submitted `earnedSalary`/`payoutSalary` when passed for backward compatibility unless omitted. | In a later approved phase, add server-side validation bounds or return computed monthly payouts from `/api/staff/salary-sheet` so frontend pages consume server-computed salary figures directly. |
| **FIN-03** | **Cash payment duplicate detection relies on optional `idempotencyKey`.** | Two identical cash amounts on the same client without `idempotencyKey` are permitted (since genuine split cash payments on the same day are valid); protection against accidental double-click for Cash requires callers to pass `X-Idempotency-Key`. | Attach per-submission UUID `X-Idempotency-Key` headers in `adminside` payment forms in a future UI-touching phase. |
