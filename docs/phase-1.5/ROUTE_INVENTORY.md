# RizeWorld AI Automation — Route Inventory

**Phase:** 1.5 Baseline Audit (Read-Only)  
**Date:** 2026-12-14  
**Sources Verified:** Current `adminside/src/App.jsx`, pre-1.4 `App.jsx.bak`, `adminside/src/components/layout/Sidebar.jsx`, `adminside/src/pages/*`, `backend/index.js`, and all 17 files in `backend/src/routes/`.

---

## 1. Frontend React Routes (`adminside/`)

| Module / Concept | Route Path | React Component | Current Phase 1.4 State | Pre-1.4 Permission Key | Notes / Verification |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Login** | `/` (when unauthenticated) | `AdminLogin.jsx` | **ACTIVE** | Public | Post-login redirects directly to `/automation` |
| **Automation Center** | `/automation` | `AutomationCenter.jsx` | **ACTIVE** | Any logged-in Admin (`isLoggedIn && adminToken`) | Default landing page in Phase 1.4; hides Sidebar, Header & Dashboard |
| **Clients** | `/clients` | `Clients.jsx` (wrapped in `PasswordGate`) | **ACTIVE (CLIENTS target)** | `clients` | Existing Phase 1.4 AI navigation target (`NAVIGATE / CLIENTS`) |
| **Client Projects (Detail)** | `/clients/:id` | `ClientProjects.jsx` (wrapped in `PasswordGate`) | **ACTIVE (CLIENTS sub-route)** | `clients` | Reached by clicking a client on `/clients`; no standalone `/projects` route exists |
| **Dashboard (Overview)** | `/` (pre-1.4 `/dashboard` tab) | `Overview.jsx` | **BLOCKED -> `/automation`** | `dashboard` | Legacy home route; currently blocked & redirected to `/automation` |
| **Today Assigned Work** | `/today-work` | `TodayAssignedWork.jsx` | **BLOCKED -> `/automation`** | `todayWork` | Daily staff task tracker (no standalone `/reports` route exists) |
| **Staff Details** | `/staff` | `StaffDetails.jsx` | **BLOCKED -> `/automation`** | `staffDetail` | Includes Attendance modal (`ManageAttendanceModal`) & Salary actions |
| **Add Staff** | `/staff/add` | `AddStaff.jsx` | **BLOCKED -> `/automation`** | `addStaff` | Staff onboarding form |
| **Removed Employees** | `/staff/removed` | `RemovedEmployees.jsx` | **BLOCKED -> `/automation`** | `removedEmployees` | Archived staff list with rejoin/salary controls |
| **Staff Admissions (Dead link)** | `/staff/admissions` | *(Not routed in `App.jsx.bak`)* | **UNROUTED / BLOCKED** | *(Referenced in `handleNavClick` only)* | `StudentAdmissions.jsx` exists on disk but had no `<Route>` |
| **Hiring Posts** | `/hiring` | `HearingManagement.jsx` | **BLOCKED -> `/automation`** | `hiring` | Job postings and applicant review |
| **Company Leads (CRM)** | `/company-leads`, `/leads` | `CompanyLeads.jsx` | **BLOCKED -> `/automation`** | `companyLeads` | `/leads` redirected to `/company-leads` |
| **Wallet & Transactions** | `/wallet` | `Wallet.jsx` (wrapped in `PasswordGate`) | **BLOCKED -> `/automation`** | `wallet` | Financial ledger UI; no standalone `/transactions` route exists |
| **Service Costs** | `/costs` | `Costs.jsx` | **BLOCKED -> `/automation`** | `costs` | Per-reel/post/shoot cost configurator |
| **Sales Tracking** | `/tracking` | `SalesTracking.jsx` | **BLOCKED -> `/automation`** | `salesTracking` | Live GPS sales tracking map |
| **Sales Photos** | `/tracking/photos` | `SalesPhotos.jsx` | **BLOCKED -> `/automation`** | `salesPhotos` | Field visit photos |
| **Visiting Cards** | `/tracking/cards` | `VisitingCards.jsx` | **BLOCKED -> `/automation`** | `visitingCards` | Scanned visiting card records |
| **Salary Sheet** | `/salary-sheet` | `SalarySheet.jsx` (inline `PasswordGate`) | **BLOCKED -> `/automation`** | `salarySheet` | Payroll summary, advance deductions, and payouts |
| **Admin Accounts** | `/admin-users` | `AdminUsers.jsx` | **BLOCKED -> `/automation`** | `adminUsers` / Superadmin | Superadmin sub-admin account creation & permissions |
| **Settings** | `/settings` | Inline placeholder `<div>` | **BLOCKED -> `/automation`** | None (`hasAccess` not checked) | Static "Coming soon" placeholder; no backend settings page |
| **Catch-All** | `*` | `<Navigate to="/automation" replace />` | **REDIRECT -> `/automation`** | Authenticated | Replaced legacy `<Navigate to="/" replace />` |

**Non-Routed Page Components Found in `adminside/src/pages/`:**
- `StaffPerformance.jsx` (embedded sub-view with inline `PerformancePasswordGate`, not a top-level `<Route>`).
- `StudentAdmissions.jsx` (present on disk; had `handleNavClick` entry in `App.jsx.bak` to `/staff/admissions` but no matching `<Route>`).

**Requested Concept Check (Non-Existent Separate Routes):**
- **Projects:** No `/projects` route — handled at `/clients/:id`.
- **Transactions:** No `/transactions` route — handled at `/wallet`.
- **Attendance:** No `/attendance` route — handled inside modals in `StaffDetails.jsx` & `SalarySheet.jsx`.
- **Reports:** No `/reports` route — handled via `/today-work` & embedded `StaffPerformance.jsx`.

---

## 2. Backend API Route Mounts (`backend/index.js` & `backend/src/routes/`)

| Mount Path | Router File | Auth & RBAC Middleware Verified |
| :--- | :--- | :--- |
| `/api/ai` | `aiRoutes.js` | `protect`, `requireAdmin`, `requirePermission(['ai', 'dashboard', 'wallet', 'clients'])`, `aiChatLimiter` |
| `/api` (auth/admin users) | `adminValidation.js` | Login/OTP public with rate limiters; `admin/change-password` uses `protect + requireAdmin`; `/admin-users*` uses `protect + requireSuperAdmin` |
| `/api/clients` | `clientRoutes.js` | `protect`; GET/tasks allow `allowAnyStaff: true` (`['clients', 'dashboard', 'costs']`); POST/PUT/renew/delete cycle require `requirePermission('clients', { allowStaffRoles: ['admin', 'data analyst'] })` |
| `/api/old-clients` | `oldClientRoutes.js` | `protect`, `requirePermission('clients', { allowStaffRoles: ['admin', 'data analyst'] })` |
| `/api` (`/clientPayment/:clientId`) | `ClientAmountPaid.js` | `protect`, `requirePermission('clients', { allowStaffRoles: ['admin', 'data analyst'] })` |
| `/api/dashboard` | `dashboardRoutes.js` | `protect`, `requirePermission('dashboard')` |
| `/api/transactions` | `transactionRoutes.js` | `protect`, `requirePermission('wallet')` |
| `/api/company-leads` | `companyLeadRoutes.js` | `protect`, `requirePermission('companyLeads')` |
| `/api/staff` | `staffRoutes.js` | Login/biometric login public; `protect` on router; granular `requirePermission(...)` on most admin routes; **gap** on `/counselors`, `/my-reportees`, `/:id` GET, and self/staff actions lacking module-specific permission guards |
| `/api/delay-work` | `delayWorkRoutes.js` | `protect` only at router level (admin/role checks partially inside controller; missing route-level `requirePermission`) |
| `/api/service-costs` | `serviceCostRoutes.js` | `protect`; GET unrestricted to any staff/admin; PUT uses `restrictTo('admin')` (does not check `'costs'` sub-admin key) |
| `/api/location` | `locationRoutes.js` | `protect` only (no `requirePermission('salesTracking')` / `'salesPhotos'` on `/live`, `/history`, `/photos`) |
| `/api/visiting-card` | `visitingCardRoutes.js` | `protect` only (no `requirePermission('visitingCards')` on `/all`) |
| `/api/notifications` | `notificationRoutes.js` | `protect` only (no `requirePermission` on `GET /`, `DELETE /:id`, `POST /`, `POST /test`) |
| `/api/masterpool` | `masterPoolRoutes.js` | `protect` only (no ownership or permission middleware) |
| `/api/blogs` | `blogRoutes.js` | Public GET; write routes use `protect` only (no admin/marketing permission middleware) |
| `/api` (hiring) | `HR_hearing.js` | `getHearing` & `apply` public; mutations use `protect + requirePermission('hiring', { allowStaffRoles: ['hr'] })` |
| `/public-file`, `/uploads` | Inline in `backend/index.js` | Directory traversal guard; sensitive docs/non-images invoke `protect` |
