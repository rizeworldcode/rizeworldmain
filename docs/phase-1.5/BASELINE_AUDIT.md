# RizeWorld AI Automation — Phase 1.5 Baseline Audit

**Phase:** 1.5 — Multi-Module AI Navigation Baseline Audit (Read-Only)  
**Date:** 2026-12-14  
**Scope:** Strictly read-only inspection of frontend React routing, pages, role/permission handling, backend route authorization middleware, Phase 1.3 read-only AI BI tools, and Phase 1.4 `CLIENTS` navigation workflow. Zero source code or schema modifications made.

---

## 1. Executive Audit Summary

1. **Current Active Mode (Phase 1.4):** `adminside/src/App.jsx` currently runs in **restricted Automation Mode**, exposing only:
   - Unauthenticated login (`AdminLogin.jsx`)
   - `/automation` (`AutomationCenter.jsx`)
   - `/clients` (`Clients.jsx`, guarded by `checkHasClientsPermission`)
   - `/clients/:id` (`ClientProjects.jsx`, guarded by `checkHasClientsPermission`)
   All other routes redirect immediately to `/automation` via `<Navigate to="/automation" replace />` and a `useEffect` path guard calling `isPathAllowedInAutomationMode()`.
2. **Legacy Multi-Page Admin Routes Preserved in Git/Backups & `pages/`:** Inspection of `adminside/src/pages/` (19 files), `Sidebar.jsx`, `AdminUsers.jsx`, and the pre-1.4 backup `App.jsx.bak` verified **17 legacy routes** plus **2 non-routed / embedded page files** (`StaffPerformance.jsx`, `StudentAdmissions.jsx`).
3. **Important Non-Existent Standalone Routes (Confirmed From Source):**
   - **No `/projects` route exists:** Client projects live under `/clients/:id` (`ClientProjects.jsx`).
   - **No `/transactions` route exists:** Transactions live inside `/wallet` (`Wallet.jsx`) backed by `/api/transactions`.
   - **No `/attendance` route exists:** Attendance is managed inside `ManageAttendanceModal` (embedded in `StaffDetails.jsx` / `SalarySheet.jsx`) calling `POST /api/staff/:id/attendance`, `GET /api/staff/leaves/all`, `/clock-in`, `/clock-out`.
   - **No `/reports` route exists:** Daily work reports live in `/today-work` (`TodayAssignedWork.jsx`, `/api/staff/reports`, `/api/delay-work`) and `StaffPerformance.jsx` (embedded view).
   - **No real `/settings` backend module exists:** Pre-1.4 `/settings` rendered a static `"Coming soon in the next update."` placeholder.
4. **Phase 1.3 & Phase 1.4 AI Implementation Status:**
   - Backend AI endpoint `POST /api/ai/chat` enforces `protect` -> `requireAdmin` -> `requirePermission(['ai', 'dashboard', 'wallet', 'clients'])` -> `aiChatLimiter`.
   - Phase 1.3 `aiToolRegistry.js` keeps 6 strictly read-only BI tools with per-tool DB permission enforcement and PII stripping.
   - Phase 1.4 `aiNavigationIntent.js` keeps `ALLOWED_NAVIGATION_TARGETS = { CLIENTS: 'CLIENTS' }` strictly separate from BI tools and requires server-side `clients` permission before returning `{ type: 'NAVIGATE', target: 'CLIENTS' }`.

---

## 2. Authentication, Role & Permission Architecture

### 2.1 Backend RBAC (`backend/src/middleware/authMiddleware.js`)
- `protect`: Verifies JWT signature/expiry/purpose via `jwtConfig.js`, loads user from `Admin` (`adminModel.js`) or `Staff` (`Staff.js`) via 30s TTL cache (`auth:user:<id>`), rejects deactivated admins (`isActive === false`) and removed staff (`isRemoved === true`), checks `passwordChangedAt`, and populates `req.user`, `req.role` (`'admin'` | `'student'`), `req.adminRole` (`'superadmin'` | `'subadmin'` | `null`), and `req.permissions`.
- `requireAdmin`: Enforces `req.role === 'admin' && req.user.isActive !== false`.
- `requireSuperAdmin`: Enforces `req.adminRole === 'superadmin'`.
- `requirePermission(keys, options)`: Allows `superadmin`, `'all'` permission, matching sub-admin keys in `req.permissions`, or explicitly configured `allowStaffRoles` / `allowAnyStaff`.
- `requireSalaryVerification`: Verifies secondary `x-salary-token` (issued by `POST /api/staff/salary-sheet/verify`).

### 2.2 Admin Sub-Admin Permission Keys (`AdminUsers.jsx` & `adminValidation.js`)
`ALLOWED_SUBADMIN_PERMISSIONS` on backend & `AVAILABLE_PERMISSIONS` on frontend define the canonical 14 module permission keys:
`dashboard`, `todayWork`, `staffDetail`, `addStaff`, `removedEmployees`, `hiring`, `clients`, `companyLeads`, `wallet`, `costs`, `salesTracking`, `salesPhotos`, `visitingCards`, `salarySheet`.
*(Note: `'adminUsers'` is also checked in `Sidebar.jsx` and pre-1.4 `App.jsx` for Admin Account management, which on backend uses `requireSuperAdmin` in `adminValidation.js`; `'ai'` is recognized in `aiRoutes.js` and `App.jsx`.)*

### 2.3 Frontend Permission Enforcement & Secondary `PasswordGate`
- Pre-1.4 `App.jsx` stored `adminRole` and `adminPermissions` in `localStorage` and checked `hasAccess(key)`.
- Current Phase 1.4 `App.jsx` requires BOTH `isLoggedIn === 'true'` and non-empty `adminToken`, restricts routes to `/automation`, `/clients`, and `/clients/:id`, and maps AI navigation exclusively through `AUTOMATION_ROUTE_ALLOWLIST = { CLIENTS: '/clients' }`.
- Five confidential modules additionally enforce client-side `PasswordGate` (`POST /api/staff/salary-sheet/verify` against `SALARY_SHEET_PASSWORD`, stored per-tab in `sessionStorage`):
  - `Clients.jsx` (`clients_unlocked`)
  - `ClientProjects.jsx`
  - `Wallet.jsx`
  - `SalarySheet.jsx` (`salary_unlocked`)
  - `StaffPerformance.jsx` (`PerformancePasswordGate`)

---

## 3. Navigation Expansion Readiness Recommendations (Summary)

- **Preserve As-Is (Already Safe & Active):** `CLIENTS` (`/clients`, `/clients/:id`) — already RBAC-gated (`clients`), backed by `PasswordGate`, and strictly allowlisted.
- **Safe Read-Only Candidates (Require explicit user approval & backend/route audit checks):**
  - `DASHBOARD` (`/`) — Safe high-level aggregate KPIs (`dashboard` permission), provided staff/salary-sheet shortcuts are scoped safely.
  - `COMPANY_LEADS` (`/company-leads`) — Safe CRM read/navigation candidate with strong backend `requirePermission('companyLeads')` already in place, though contains client contact numbers/emails (Medium PII).
  - `TODAY_WORK` (`/today-work`) — Operational task board (`todayWork` permission); minimal financial/PII exposure, though backend `delayWorkRoutes.js` needs `requirePermission` alignment before exposing broadly.
  - `HIRING` (`/hiring`) — Recruitment posts (`hiring` permission); applicant resumes/emails exist inside applications.
- **High-Sensitivity Modules (Restrict / Exclude From General AI Navigation Until Audited & Hardened):**
  - **Salary Sheet** (`/salary-sheet`) & **Salary/Advance endpoints** — High-risk payroll data (`SEC-02` still open on `/api/staff/salary-sheet`).
  - **Admin Users** (`/admin-users`) — Strictly Super Admin privilege control; should remain inaccessible in Automation workflow.
  - **Staff Details / Add / Removed** (`/staff`, `/staff/add`, `/staff/removed`) — Contains employee compensation, bank/document uploads, and `GET /api/staff/:id` lacks granular RBAC middleware on the route itself.
  - **Wallet & Transactions** (`/wallet`) & **Costs** (`/costs`) — Sensitive financial ledger and profit/unit pricing; `serviceCostRoutes.js` GET allows any logged-in staff (`protect` only), and AI BI tools already provide summarized read-only revenue/transactions safely without exposing raw Wallet mutation UI.
  - **Sales Tracking / Photos / Visiting Cards** (`/tracking*`) — Employee GPS coordinates and camera uploads; backend `locationRoutes.js` and `visitingCardRoutes.js` currently enforce only `protect` without `requirePermission(...)`.
