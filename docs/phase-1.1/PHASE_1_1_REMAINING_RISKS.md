# PHASE 1.1 — REMAINING RISKS & RECOMMENDATIONS

**Scope:** Items outside Phase 1.1 scope, intentionally preserved for backward compatibility, or requiring further investigation in Phase 1.2+.

---

## 1. Status Classification

### Fixed and Verified (in Phase 1.1)
- Unauthenticated `POST /api/admin_forgatePassword` `auth_key` exploit & plaintext password logging
- Missing `superadmin` authorization on `/api/admin-users`
- Body-spoofable `isAdmin`/`role`/`adminPanelAccess` authorization in `updateTodayWork` & `deleteDelayWork`
- Missing backend `requirePermission` / `requireAdmin` / `requireSuperAdmin` enforcement across `/api/dashboard`, `/api/transactions`, `/api/company-leads`, `/api/staff/salary-sheet`, payroll/advance/leave/staff mutations, `/api/clients`, `/api/old-clients`, `/api/clientPayment`, and `/api/addHearing`+applications
- Unauthenticated brute-forceable `POST /api/staff/salary-sheet/verify`
- `'default_secret'` JWT fallback, unexpiring `verifyOtp` JWT, and missing `isActive` check in `protect`
- `/public-file` prefix-sibling traversal & unauthenticated access to sensitive `document-*`/non-image files

### Fixed but Not Fully Verified Against Live Infrastructure
- **Brevo Email Delivery (`sendOTP`):** `sendOtpTOadmin` email dispatch could not be tested against live Brevo SMTP due to Strict Rule #6/#9 (no production credentials/services).
- **Live MongoDB Query Behavior:** Controller handlers were verified with in-memory Mongoose stubs rather than a live MongoDB instance.

### Not Fixed / Deferred Beyond Phase 1.1
1. **Unauthenticated Socket.IO Room Registration (`backend/index.js:314-338`):**
   - `socket.on('register-admin')` and `socket.on('register-staff')` do not verify a JWT on socket handshake (`io.use(...)`), and `adminside` still lacks `socket.io-client` (so `ADMIN_FORCE_LOGOUT` is not received in real time by `adminside` browsers).
   - *Recommendation:* Add JWT handshake auth in `socket.js`/`index.js` and `socket.io-client` in `adminside` during Phase 1.2/1.3.
2. **Client-Side-Only Secondary Gate on `GET /api/staff/salary-sheet`, `/api/clients`, `/api/transactions`:**
   - `POST /api/staff/salary-sheet/verify` now issues a short-lived `verificationToken` (`purpose: 'salary_verify'`), and `requireSalaryVerification` middleware is implemented, **but** `GET /api/staff/salary-sheet` does not enforce `requireSalaryVerification` yet because `Overview.jsx` fetches `/api/staff/salary-sheet` on dashboard load without unlocking `PasswordGate`.
   - *Recommendation:* Split dashboard summary totals into `/api/dashboard/stats` (server-side `salaryService`) so `/api/staff/salary-sheet` can enforce `requireSalaryVerification` strictly in Phase 1.2.
3. **Cross-App Staff Access to Client Financial Totals (`GET /api/clients`):**
   - `stafSide/src/pages/Dashboard.jsx:2012` calls `GET /api/clients` as any active staff member to view client deliverable tasks. Preserving compatibility leaves `GET /api/clients` readable by active staff (`allowAnyStaff: true`), which includes financial fields (`totalPrice`, `paidAmount`, `pendingAmount`).
   - *Recommendation:* Add field projection for non-admin/non-analyst staff in `clientController.getAllClients` or introduce a dedicated `/api/clients/tasks-summary` endpoint in Phase 1.2.
4. **In-Memory Rate Limiter & Cache Across Multi-Instance Scaling:**
   - `rateLimiter.js` and `cache.js` are process-local (`Map`). If deployed across multiple Node workers/containers, rate limits and 30s auth cache invalidations (`cache.del`) are per-process.
   - *Recommendation:* Back with Redis if scaling horizontally; single-instance Render/Hostinger deployments work cleanly as-is.
5. **Unauthenticated Public/Semi-Public Routes Requiring Product Review (Unclear Access Requirements):**
   - `GET /api/staff/counselors` & `GET /api/staff/my-reportees`: Currently behind `protect` only (accessible to any staff/admin).
   - `GET /api/notifications*`, `POST /api/notifications/test`, `GET/POST/DELETE /api/notifications`: Currently behind `protect` only; `POST /api/notifications/test` and `DELETE /api/notifications/:id` should be restricted to `requireAdmin` if not needed by staff.
   - `GET /api/blogs`, `POST/PUT/DELETE /api/blogs`: Shared with marketing staff (`stafSide/BlogManagement.jsx`); currently behind `protect` without department/role restriction.
   - `GET/POST/DELETE /api/masterpool*`: Currently behind `protect` only (`stafSide` usage not audited in Phase 1.1).
   - `POST /api/staff/:id/clock-in` & `clock-out`: Protected by `protect` + `requireOfficeWifi`, does not block Staff A from passing Staff B's `:id` (needs self-or-admin check if not used by TLs).
6. **Admin Panel `api.ts` vs Raw `fetch()` & Dead Stubs:**
   - 8 `adminside` pages still use raw `fetch()`, `StudentAdmissions.jsx` lacks auth headers if wired, and `api.ts` contains dead wrappers (`/projects`, `/payments`, `/admin/login`). (Deferred to Phase 1.2 cleanup.)
7. **Legacy Pre-Phase 1.1 `ADMIN_PANEL_WORKFLOW_REPORT.md`:**
   - Existing untracked report in repo root from prior conversation step; left untouched.
