# RizeWorld Admin Panel — Frontend & Backend Workflow Report

**Project Root:** `rizeworldmain`  
**Frontend App:** `adminside/` (React + Vite)  
**Backend API:** `backend/` (Node.js + Express + MongoDB)

---

## 1. System Overview & Architecture

```text
[ Admin Browser (adminside) ]
         │
         ├── HTTP/REST (Bearer JWT + 15s GET Cache) ──► [ Express API (backend/index.js) ]
         │                                                      │
         └── WebSocket (Socket.IO: 'admin' room) ───────────────┼──► [ MongoDB (Mongoose Pool) ]
                                                                ├──► [ Cloudinary / Local /uploads ]
                                                                ├──► [ Nodemailer (OTP Emails) ]
                                                                └──► [ node-cron (Reminders & Auto-Jobs) ]
```

### Environment & Routing
- **Frontend API Base (`adminside/src/api.ts`):**
  - Local (`localhost`, `127.0.0.1`, `192.168.*`, `10.*`, `.local`): `http://localhost:45000/api`
  - Production: `https://backend.rizeworld.in/api`
- **Backend Server (`backend/index.js`):**
  - Runs on `process.env.PORT || 45000`
  - Starts HTTP listener immediately (to satisfy LiteSpeed/Hostinger startup timeouts), then connects MongoDB and initializes cron jobs.
  - Allowed CORS origins include `admin.rizeworld.in`, `employee.rizeworld.in`, `staff.rizeworld.in`, `rizeworld.in`, `localhost:*`, `*.rizeworld.in`, `*.onrender.com`, and `*.vercel.app`.

---

## 2. Tech Stack & Packages Used

### Frontend (`adminside/package.json`)
| Category | Package / Library | Purpose |
| :--- | :--- | :--- |
| **Core** | `react` (`19.2.6`), `react-dom`, `react-router-dom` (`7.18.0`) | SPA routing, lazy-loaded route pages |
| **Build Tool** | `vite` (`8.0.12`), `tailwindcss` (`3.4.19`), `postcss`, `autoprefixer` | Fast bundling and utility styling + Dark/Light mode |
| **UI & Animation** | `framer-motion` (`12.40.0`), `lucide-react` (`1.17.0`) | Transitions, sidebar collapse, modals, icons |
| **Charts & Maps** | `recharts` (`3.8.1`), `mapbox-gl` (`3.25.0`) | Revenue analytics charts and field sales location map |
| **Document Export** | `jspdf`, `pdf-lib`, `html2canvas`, `docx`, `file-saver` | PDF/Word exports, reports, and document generation |

### Backend (`backend/package.json`)
| Category | Package / Library | Purpose |
| :--- | :--- | :--- |
| **Server & Realtime** | `express` (`4.19.2`), `socket.io` (`4.7.5`), `cors`, `compression`, `cookie-parser` | REST APIs, real-time Socket.IO rooms, gzip compression |
| **Database** | `mongoose` (`8.4.0`), `mongodb` (`6.7.0`) | MongoDB ODM with connection pooling (`minPoolSize: 10`, `maxPoolSize: 50`) |
| **Auth & Security** | `jsonwebtoken`, `bcryptjs`, `@simplewebauthn/server`, `express-session` | JWT authentication, password hashing, biometric/WebAuthn support |
| **Media & Files** | `cloudinary`, `multer`, `exceljs` | Photo/document uploads and Excel processing |
| **Notifications & Email** | `nodemailer`, `firebase-admin`, `otp-generation` | Admin OTP password reset emails & push notifications |
| **Automation & Dates** | `node-cron`, `node-schedule`, `moment`, `moment-timezone` | Scheduled IST cron jobs for payment & lead follow-up reminders |

---

## 3. Authentication, Security & Permission Workflow

### A. Login & OTP Password Reset
- **Frontend:** `adminside/src/pages/AdminLogin.jsx`
  - Plays `RIZEWORLD` letter intro animation → Email & Password login form (`Remember Me` saves `adminEmail`).
  - Includes **Forgot Password** flow: `Send OTP` → `Verify OTP` → `Reset Password`.
- **Backend:** `backend/src/routes/adminValidation.js` & `backend/src/controllers/adminValidation.js`
  - `POST /api/admin_login`
  - `POST /api/admin_logout` (protected)
  - `POST /api/sendOtpTOadmin`
  - `POST /api/verifyOtp`
  - `POST /api/admin_forgatePassword`
  - `POST /api/admin/change-password` (protected; invalidates older sessions via `passwordChangedAt`)

### B. Request Authentication & Caching
- **Frontend (`adminside/src/api.ts`):**
  - Attaches `Authorization: Bearer <adminToken>` from `localStorage`.
  - Caches `GET` responses in memory for **15 seconds** (`CACHE_TTL_MS = 15000`) and deduplicates concurrent `GET` requests.
  - Automatically invalidates matching cache entries on any `POST`, `PUT`, `PATCH`, or `DELETE` call.
  - Clears session & redirects to `/` on `401` responses.
- **Backend (`backend/src/middleware/authMiddleware.js`):**
  - `protect` verifies JWT from `Authorization` header or cookies (`jwt` / `token`).
  - Loads `Admin` or `Staff` record via **30-second in-memory cache** (`backend/src/utils/cache.js`).
  - Blocks removed accounts (`isRemoved`) and stale tokens issued before `passwordChangedAt`.

### C. Role-Based Access Control (RBAC)
- **Model (`backend/src/models/adminModel.js`):** `role: 'superadmin' | 'subadmin'`, `permissions: [String]`, `isActive: Boolean`.
- **Frontend Enforcement (`adminside/src/App.jsx`, `adminside/src/components/layout/Sidebar.jsx`):**
  - `superadmin` (or `permissions.includes('all')`) gets full access to every sidebar item and route.
  - `subadmin` only sees permitted sidebar tabs; direct access to unauthorized routes renders an `AccessDenied` screen.
- **Super Admin Management (`/admin-users`):** `GET/POST/PUT/DELETE /api/admin-users` managed from `AdminUsers.jsx`.

### D. Secondary Confidential Password Gate
- **Component:** `adminside/src/components/auth/PasswordGate.jsx` (and inline gate in `SalarySheet.jsx` / `StaffPerformance.jsx`).
- **Protected Pages:** `Clients`, `ClientProjects`, `Wallet`, `SalarySheet`, and `StaffPerformance`.
- **Verification Endpoint:** `POST /api/staff/salary-sheet/verify`.

### E. Office Wi-Fi Restriction (Attendance Safety)
- **Middleware (`backend/src/middleware/officeWifi.js`):** Validates IPv4 & IPv6 addresses and CIDR ranges (`OFFICE_WIFI_IPS`, `OFFICE_WIFI_IP`, `OFFICE_WIFI_IPV4`, `OFFICE_WIFI_IPV6`) on clock-in / clock-out endpoints (bypassed when `NODE_ENV === 'development'`).

---

## 4. Complete Module Workflow (Frontend ↔ Backend)

| Module | Frontend Route & File | Backend Endpoints & Models | Workflow Summary |
| :--- | :--- | :--- | :--- |
| **Dashboard Overview** | `/` (`Overview.jsx`) | `GET /api/dashboard/stats`, `GET /api/dashboard/revenue-analytics`, `GET /api/staff`, `GET /api/staff/salary-sheet` | Displays Revenue, Today Assigned Work, Total Projects, Monthly Paid Salary (`salaryCalculator.js`), RevenueChart, RecentClients, StaffList, Bulk Leave modal, and Salary Lock toggle. Uses `localStorage` preview cache for instant render. |
| **Header & Global Controls** | Top Bar (`Header.jsx`) | `GET /api/company-leads/reminders`, `POST /api/admin/change-password`, `GET /api/staff/salary-lock-status`, `PATCH/POST /api/staff/toggle-salary-lock` | Lead Reminders notification bell (Today / Overdue / Upcoming tabs), 1-click Global Salary Lock/Unlock (`GlobalSetting`), Change Password modal, Light/Dark theme toggle, and Logout. |
| **Today Assigned Work** | `/today-work` (`TodayAssignedWork.jsx`) | `PATCH /api/staff/:id/toggle-task`, `POST /api/staff/:id/add-extra-task`, `DELETE /api/staff/:id/task/:taskId`, `POST /api/staff/:id/submit-report`, `POST /api/staff/submit-all-reports`, `PATCH /api/staff/:id/approve-all-tasks`, `POST /api/staff/approve-all-tasks`, `GET /api/staff/reports` (`AssignedWorkReport`, `Staff`) | Manage daily employee tasks, add/delete extra tasks, approve individual or all tasks, and submit/review daily work reports. |
| **Employee Management** | `/staff`, `/staff/add`, `/staff/removed` (`StaffDetails.jsx`, `AddStaff.jsx`, `RemovedEmployees.jsx`, `StaffPerformance.jsx`) | `GET/POST /api/staff`, `GET /api/staff/removed`, `GET/PUT/DELETE /api/staff/:id`, `PATCH /api/staff/:id/rejoin`, `PATCH /api/staff/:id/access`, `POST /api/staff/:id/attendance`, `POST /api/staff/mark-leave`, `POST/PATCH/DELETE /api/staff/:id/advance*`, `POST/DELETE /api/staff/:id/upload-document` (`Staff`) | Full employee directory, onboarding, attendance editing (`ManageAttendanceModal`), advances CRUD, staff access/password control, document uploads, removed staff restoration, and password-gated `StaffPerformance`. |
| **Hiring Posts** | `/hiring` (`HearingManagement.jsx`) | `GET /api/getHearing`, `POST /api/addHearing`, `PUT /api/updateHearing/:id`, `DELETE /api/deleteHearing/:id`, `PATCH /api/hearing/:id/applications/:appId/status`, `DELETE /api/hearing/:id/applications/:appId` (`HR_hearingModel`) | Create/update/delete job openings and review/update/delete job applications submitted via public `POST /api/hearing/:id/apply`. |
| **Clients & Projects** | `/clients`, `/clients/:id` (`Clients.jsx`, `ClientProjects.jsx`) | `GET/POST /api/clients`, `GET/PUT/DELETE /api/clients/:id`, `PUT /api/clients/:id/tasks`, `PUT /api/clients/:id/renew`, `DELETE /api/clients/:id/cycles/:cycleIndex`, `GET/PUT /api/old-clients*`, `POST /api/clientPayment/:clientId` (`Client`, `OldClient`) | Password-gated active & old client management, project tracking, package renewals, cycle management, and payment recording. |
| **Company Leads (CRM)** | `/company-leads` (redirect `/leads`) (`CompanyLeads.jsx`) | `GET /api/company-leads/next-id`, `GET /api/company-leads/reminders`, `GET/POST /api/company-leads`, `GET/PUT/DELETE /api/company-leads/:id` (`CompanyLead`) | Auto-generates Lead ID, tracks leads & statuses, and powers follow-up reminders in the header bell. |
| **Wallet (Finance)** | `/wallet` (`Wallet.jsx`) | `GET/POST /api/transactions`, `GET/PUT/DELETE /api/transactions/:id` (`Transaction`) | Password-gated company income/expense transaction ledger with full CRUD. |
| **Service Costs** | `/costs` (`Costs.jsx`) | `GET /api/service-costs`, `PUT /api/service-costs` (`restrictTo('admin')`) | Configures global service rates (`perReelCost`, `perPostCost`, `perShootCost`). |
| **Salary Sheet** | `/salary-sheet` (`SalarySheet.jsx`) | `POST /api/staff/salary-sheet/verify`, `GET /api/staff/salary-sheet`, `GET /api/staff/salary-lock-status`, `PATCH /api/staff/toggle-salary-lock`, `PATCH /api/staff/:id/clear-salary`, `PATCH /api/staff/:id/revert-salary` (`Staff`, `GlobalSetting`) | Password-gated monthly salary sheet calculation, payout clear/revert, and global salary lock control. |
| **Field Sales Tracking** | `/tracking`, `/tracking/photos`, `/tracking/cards` (`SalesTracking.jsx`, `SalesPhotos.jsx`, `VisitingCards.jsx`) | `GET /api/location/live`, `GET /api/location/history/:employeeId`, `GET /api/location/photos`, `GET /api/visiting-card/all` (`EmployeeLiveLocation`, `EmployeeLocationHistory`, `VisitingCard`, `Sale`) | Mapbox live & historical route tracking of field employees, geo-tagged field photos, and uploaded visiting cards. |
| **Admin Accounts** | `/admin-users` (`AdminUsers.jsx`) | `GET/POST /api/admin-users`, `PUT/DELETE /api/admin-users/:id` (`adminModel`) | Super Admin panel to create sub-admins, toggle active status, and assign granular permissions. |

---

## 5. Backend Automation, File Proxy & Shared Endpoints

- **Scheduled Cron Jobs (`backend/src/utils/cronJobs.js`):**
  1. **Client Payment Reminders (`7 15 * * *` IST):** Checks active `Client` and `OldClient` pending balances near or past deadlines and creates `Notification` alerts for HR/Support.
  2. **CRM Lead Follow-up Reminders (`30 9 * * *` IST):** Checks active `CompanyLead` entries (`leadStatus` not `Converted`/`Lost`) with `nextFollowUpDate <= endOfToday` and notifies assigned staff.
  3. **Completed Client Auto-Transfer (`0 * * * *`):** Hourly check (`checkAndTransferCompletedClients`) moving completed clients to `OldClient`.
  4. **Startup Warm Check:** Runs initial completed-client & lead-follow-up checks 10 seconds after startup.
- **Secure File Streaming (`GET /public-file?path=uploads/...` in `backend/index.js`):**
  - Validates path stays strictly within `backend/uploads/`.
  - On `localhost` / `127.0.0.1`, falls back to downloading missing files from `https://backend.rizeworld.in/uploads/...`.
- **Shared Endpoints in Backend (used by Public Site / Staff App):**
  - `/api/blogs`, `/api/notifications`, `/api/delay-work`, `/api/masterpool`, `/sitemap.xml`, `/sitemap-blogs.xml`, `/health`, `/health/db`.

---

## 6. Observed Pending / Unwired Items

1. **Settings Route (`/settings` in `adminside/src/App.jsx`):** Currently displays a *"Coming soon in the next update"* placeholder.
2. **Student Admissions (`adminside/src/pages/StudentAdmissions.jsx`):** Frontend page exists and `handleNavClick` has a `/staff/admissions` branch, plus backend `/api/staff/admissions` endpoints and `StudentAdmission` model exist, but the route and sidebar item are not currently wired in `App.jsx` / `Sidebar.jsx`.
3. **Prefetch Helper (`prefetchAdminData` in `adminside/src/api.ts`):** Currently a no-op (`() => {}`).
4. **Admin-Only Backend Guards:** While `serviceCostRoutes.js` enforces `restrictTo('admin')` on `PUT /api/service-costs`, several other admin routes rely on `protect` (JWT authentication) plus frontend role/permission checks and `PasswordGate`.
