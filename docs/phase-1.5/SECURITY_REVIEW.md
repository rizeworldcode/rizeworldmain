# RizeWorld AI Automation — Phase 1.5 Security Review

**Phase:** 1.5 Baseline Audit (Read-Only)  
**Date:** 2026-12-14  
**Focus:** Security posture verification before expanding Phase 1.4 multi-module navigation.

---

## 1. Current Phase 1.4 Security Controls (Verified Intact)

1. **Strict Route Allowlist (Frontend & Backend):**
   - Backend (`aiNavigationIntent.js`): `ALLOWED_NAVIGATION_TARGETS = { CLIENTS: 'CLIENTS' }`, validated server-side against `actor.adminRole === 'superadmin' || permissions.includes('all') || permissions.includes('clients')`. Arbitrary targets/URLs return `400`; unauthorized sub-admins return `403`.
   - Frontend (`automationNavigation.js` & `App.jsx`): Only `/automation`, `/clients`, and `/clients/:id` are accessible. Direct URL access, page reload, and browser back navigation to legacy routes (`/`, `/wallet`, `/salary-sheet`, `/admin-users`, `/staff`, etc.) immediately redirect to `/automation`.
2. **UI Isolation:** Legacy `Sidebar`, `Header`, and `Overview` dashboard are absent from the Phase 1.4 `App.jsx` routing tree, preventing unintended UI navigation leakage.
3. **Read-Only AI Execution:** `aiToolRegistry.js` allows only 6 read-only BI tools with strict argument validation, bounded limits/date ranges, per-tool backend permissions, and PII stripping. Zero write tools exist.

---

## 2. Critical Security Gaps Found Across Candidate & Restricted Modules

Before any additional navigation targets beyond `CLIENTS` are introduced in Phase 1.5+, the following verified backend and frontend gaps must be taken into account:

| Severity | Finding | Verified Source Location | Impact on AI Navigation Expansion |
| :--- | :--- | :--- | :--- |
| **HIGH** | **Missing `requirePermission` on Location & Visiting Card Routes** | `backend/src/routes/locationRoutes.js` (line 14), `visitingCardRoutes.js` (line 11) | Only `protect` is applied. Any logged-in staff member or sub-admin lacking `salesTracking` / `salesPhotos` / `visitingCards` can call `/api/location/live`, `/history/:id`, `/photos`, or `/api/visiting-card/all` directly. **Do not expose `/tracking*` until backend RBAC is added.** |
| **HIGH** | **Sub-Admin Without `'costs'` Can Update Service Costs** | `backend/src/routes/serviceCostRoutes.js` (line 15) | `GET /api/service-costs` allows any `protect`-authenticated user (including staff), and `PUT /api/service-costs` checks `restrictTo('admin')` only — ignoring whether the sub-admin holds the `'costs'` permission. **Fix backend route guard before exposing `/costs`.** |
| **HIGH** | **`Overview.jsx` Fetches Salary Sheet & Lock Controls** | `adminside/src/pages/Overview.jsx` (lines 91–97, `getSalarySheet`, `toggleSalaryLock`) | Even if a sub-admin only has `'dashboard'` permission (and NOT `'salarySheet'`), `Overview.jsx` attempts to load payroll data and exposes payroll totals in the UI. **If `DASHBOARD` navigation is added later, `Overview.jsx` or `/salary-sheet` calls must be gated strictly by `salarySheet` permission and `SEC-02`.** |
| **HIGH** | **Staff Routes Lacking Granular Ownership/Permission Checks** | `backend/src/routes/staffRoutes.js` (`GET /:id` line 132, `/counselors`, `/my-reportees`, `/clock-in`, `/clock-out`), `delayWorkRoutes.js`, `notificationRoutes.js`, `masterPoolRoutes.js` | Carried forward from `SEC-04`/`SEC-05`. `StaffDetails.jsx`, `RemovedEmployees.jsx`, and `SalarySheet.jsx` also expose high-risk salary/termination UI controls and raw `fetch` calls (`SEC-08`). **Keep all Staff, Attendance, and Salary routes blocked in Automation mode.** |
| **MEDIUM** | **Sub-Admin With Zero BI Permissions Can Render `/automation` Shell Before Backend `403`** | `adminside/src/App.jsx` (lines 142–150) & `aiRoutes.js` (line 20) | Backend correctly blocks a sub-admin holding e.g. only `['hiring']` (`403` at `POST /api/ai/chat`), while frontend `App.jsx` renders `<AutomationCenter />` for any authenticated admin (showing an error upon chat send). If sub-admins with other non-BI permissions log in, clarify expected landing behavior vs permission gating. |
| **MEDIUM** | **Frontend `localStorage` Role/Permission Tampering Mitigated By Backend, Not Frontend Alone** | `adminside/src/App.jsx`, `AdminLogin.jsx` | Modifying `localStorage.adminPermissions` in browser DevTools could render empty UI shells (`Clients.jsx`), though `PasswordGate` + backend `protect` + `requirePermission` (loading DB `Admin.permissions`) block actual API data with `401`/`403`. |

---

## 3. Classification Recommendations for Next Phase Planning

### Keep Blocked Permanently in Automation Navigation
1. **Salary Sheet (`/salary-sheet`)** — Critical payroll & `SEC-02` risk.
2. **Staff Details / Add / Removed (`/staff`, `/staff/add`, `/staff/removed`)** — Employee PII, documents, salary clear/revert controls.
3. **Admin Users (`/admin-users`)** — Super Admin privilege/credential control.
4. **Wallet (`/wallet`) & Costs (`/costs`)** — High-risk financial mutation/deletion UI (`Wallet.jsx`) & coarse `serviceCostRoutes.js` RBAC (keep served safely via read-only Phase 1.3 BI tools).
5. **Sales Tracking / Photos / Visiting Cards (`/tracking*`)** — Missing backend `requirePermission` middleware on `locationRoutes` / `visitingCardRoutes`.
6. **Settings (`/settings`) & Unrouted Views** — Non-functional placeholder / unrouted files.

### Eligible for Controlled Expansion (Only With Explicit Approval & Pre-Checks)
1. **`CLIENTS` (`/clients`, `/clients/:id`)** — **Already live & verified in Phase 1.4.**
2. **`COMPANY_LEADS` (`/company-leads`)** — Strongest next candidate if CRM access via AI navigation is desired, because `companyLeadRoutes.js` already enforces `protect + requirePermission('companyLeads')` consistently on all routes (contains contact phone PII; UI includes CRM edits/deletes).
3. **`TODAY_WORK` (`/today-work`)** — Operational daily task board (`todayWork` permission); minimal PII, but should pair with adding `requirePermission` on `delayWorkRoutes.js`.
4. **`DASHBOARD` (`/`)** — Only safe if `Overview.jsx`'s `getSalarySheet()` / `toggleSalaryLock()` access is cleanly gated behind `salarySheet` permission (or replaced by a salary-free KPI view).
5. **`HIRING` (`/hiring`)** — Fairly isolated (`hiring` permission enforced in `HR_hearing.js`), contains applicant contact/resume PII.
