# PHASE 1.1 — CHANGED FILES INVENTORY

**Repository:** `rizeworldmain`  
**Git Status:** Uncommitted local changes only (no `git commit` or `git push` executed).

---

## 1. New Files Created

| File | Purpose |
| :--- | :--- |
| `backend/src/utils/jwtConfig.js` | Centralized JWT secret enforcement (`SECRET_KEY`), startup validation, SHA-256 token hashing, constant-time comparison, and purpose-scoped JWT sign/verify helpers (`auth`, `password_reset`, `salary_verify`). |
| `backend/src/middleware/rateLimiter.js` | In-memory sliding-window rate limiter middleware (`createRateLimiter`, `resetRateLimiters`) for login, OTP, password reset, and salary gate endpoints. |
| `backend/tests/phase1_1.security.test.js` | Automated `node:test` security & regression test suite (9 test suites covering auth, OTP/reset, admin RBAC, salary verification, body-spoofing, `/public-file`, and regression). |
| `docs/phase-1.1/PHASE_1_1_IMPLEMENTATION_REPORT.md` | Phase 1.1 implementation report. |
| `docs/phase-1.1/PHASE_1_1_SECURITY_TEST_REPORT.md` | Phase 1.1 automated test & verification report. |
| `docs/phase-1.1/PHASE_1_1_CHANGED_FILES.md` | Changed files inventory (this file). |
| `docs/phase-1.1/PHASE_1_1_REMAINING_RISKS.md` | Remaining risks & deferred items register. |

---

## 2. Modified Backend Files

| File | Functions / Sections Changed | Summary of Changes |
| :--- | :--- | :--- |
| `backend/index.js` | Startup config, `/uploads` static middleware, `/public-file` proxy | Added `validateSecurityConfig()` at startup; hardened `/uploads` and `/public-file` against prefix-sibling bypass & symlink escape; required JWT `protect` for sensitive `document-*` / non-image files. |
| `backend/src/middleware/authMiddleware.js` | `protect`, `restrictTo`, `requireAdmin`, `requireSuperAdmin`, `requirePermission`, `requireSalaryVerification` | Removed `'default_secret'`; enforced token `purpose`, DB `isActive`, `isRemoved`, `passwordChangedAt`, and DB-backed `adminRole`/`permissions[]`; added reusable RBAC & salary gate middlewares. |
| `backend/src/services/adminValidation.js` | `admin_login`, `sendOtpTOadmin`, `verifyOtp`, `admin_forgatePassword`, `changeAdminPassword`, `admin_logout`, `getAllSubAdmins`, `createSubAdmin`, `updateSubAdmin`, `deleteSubAdmin` | Hashed OTP & session/reset tokens; implemented single-use `password_reset` JWT bound to account/email; removed plaintext password/OTP logs; enforced `superadmin` & permission allowlist checks; protected final active superadmin. |
| `backend/src/controllers/adminValidation.js` | All 10 controller wrappers | Added consistent JSON HTTP error responses in `catch` blocks and forwarded `data.statusCode`. |
| `backend/src/routes/adminValidation.js` | All auth & `/admin-users` routes | Added `loginLimiter`, `sendOtpLimiter`, `verifyOtpLimiter`, `resetPasswordLimiter`; added `requireAdmin` on `change-password` and `requireSuperAdmin` on `/admin-users*`. |
| `backend/src/controllers/staffController.js` | `formatStaffLoginPayload`, `verifySalaryPassword`, `getStaffById`, `updateTodayWork` | Replaced `'default_secret'` with `signAuthToken`; secured `verifySalaryPassword` with `timingSafeCompare` + 15m `salary_verify` JWT; enforced access control in `getStaffById`; removed body-spoofable `isAdmin`/`role`/`adminPanelAccess` in `updateTodayWork`. |
| `backend/src/routes/staffRoutes.js` | Salary, staff CRUD, attendance, leave, approval, and advance routes | Protected `/salary-sheet/verify` (rate limit + `protect` + `requirePermission`) and `/salary-sheet`; applied `requirePermission(...)` to admin-only staff/payroll/advance/leave/approval routes while preserving staff self/reportee/counselor/sales routes. |
| `backend/src/controllers/delayWorkController.js` | `deleteDelayWork` | Removed body/header privilege spoofing and `'default_secret'`; enforced verified `req.user`/`req.role`. |
| `backend/src/routes/dashboardRoutes.js` | Router middleware | Applied `protect, requirePermission('dashboard')`. |
| `backend/src/routes/transactionRoutes.js` | Router middleware | Applied `protect, requirePermission('wallet')`. |
| `backend/src/routes/companyLeadRoutes.js` | Router middleware | Applied `protect, requirePermission('companyLeads')`. |
| `backend/src/routes/clientRoutes.js` | All client routes | Protected reads/task-updates (`allowAnyStaff: true` for staff portal compatibility) and restricted mutations/renewals/cycle-deletes to `clients` admins or `admin`/`data analyst` staff roles. |
| `backend/src/routes/oldClientRoutes.js` | Router middleware | Applied `protect, requirePermission('clients', { allowStaffRoles: ['admin', 'data analyst'] })`. |
| `backend/src/routes/ClientAmountPaid.js` | `POST /clientPayment/:clientId` | Applied `protect, requirePermission('clients', { allowStaffRoles: ['admin', 'data analyst'] })`. |
| `backend/src/routes/HR_hearing.js` | Hiring mutation & application routes | Applied `protect, requirePermission('hiring', { allowStaffRoles: ['hr'] })` while keeping `GET /getHearing` and `POST /hearing/:id/apply` public. |

---

## 3. Minimal Compatible Frontend Adjustments (`adminside/`)

| File | Function / Lines Changed | Reason |
| :--- | :--- | :--- |
| `adminside/src/api.ts` | `adminForgotPassword` | Added optional `resetToken` parameter to pass the verified single-use reset JWT to `POST /api/admin_forgatePassword`. |
| `adminside/src/pages/AdminLogin.jsx` | `handleVerifyOtp`, `handleResetPassword` | Stored `resetToken` returned by `verifyOtp` in React state and forwarded it to `adminForgotPassword` (no UI, styling, or UX changes). |
