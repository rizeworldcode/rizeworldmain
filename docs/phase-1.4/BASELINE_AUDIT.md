# RizeWorld AI Automation — Phase 1.4 Baseline Audit

**Phase:** 1.4 — AI-First Automation Center & Client Navigation Intent  
**Date:** 2026-12-14  
**Scope:** Mandatory pre-change audit of `adminside/` routing/auth/Client Management and `backend/` Phase 1.3 AI gateway/services.

---

## 1. Audited Application Structure (`adminside/`)

### 1.1 Exact Client Management Routes & Components
- Inspected complete `adminside/src/App.jsx` (411 lines) and `adminside/src/pages/Clients.jsx`:
  - **Primary Client Management Route:** `/clients` -> renders `<Clients onClientClick={(client) => navigate(\`/clients/${client._id || client.id}\`)} theme={theme} />`, guarded by `hasAccess('clients')`.
  - **Client Detail / Cycle Route:** `/clients/:id` -> renders `<ClientProjects onBack={() => navigate('/clients')} />`, guarded by `hasAccess('clients')`.
  - Clicking any client card in `Clients.jsx` triggers `onClientClick`, navigating cleanly to `/clients/:id`. Preserving both `/clients` and `/clients/:id` under `hasAccess('clients')` keeps existing Client Management workflows intact without duplicating components or API calls.

### 1.2 Authentication State, Login Flow & Redirects
- **`adminside/src/pages/AdminLogin.jsx`:**
  - `handleLoginSubmit` calls `adminLoginNew(formData.email, formData.password)`.
  - Stores `adminToken`, `adminUser`, `adminRole` (`'superadmin'` | `'subadmin'`), and `adminPermissions` (JSON array) in `localStorage`.
  - Invokes `onLogin(formData.email)`.
- **`adminside/src/App.jsx`:**
  - `isLoggedIn` currently checks `localStorage.getItem('isLoggedIn') === 'true'`. Phase 1.4 will also require `Boolean(localStorage.getItem('adminToken'))` for stronger frontend session consistency.
  - `handleLogin(email)` currently navigates to `'/'` (the legacy Overview Dashboard), and renders `<Sidebar />` and `<Header />` across all authenticated views.
  - `hasAccess(permissionKey)` reads `adminRole` and `adminPermissions` from `localStorage`: returns `true` for `'superadmin'` or `'all'` permission, otherwise checks `perms.includes(permissionKey)`.

### 1.3 API Client (`adminside/src/api.ts`)
- Defines `BASE_URL` and shared `apiRequest()`, automatically attaching `Authorization: Bearer <adminToken>`, handling `401` session clearing/redirect, and providing `sendAiChatMessage(message, history)` targeting `POST /api/ai/chat`.

---

## 2. Audited Backend Phase 1.1–1.3 Implementation

- **`backend/src/routes/aiRoutes.js` & `backend/src/controllers/aiController.js`:**
  - `POST /api/ai/chat` is protected by `protect`, `requireAdmin`, `requirePermission(['ai', 'dashboard', 'wallet', 'clients'])`, and `aiChatLimiter` (20 req/min per user).
  - `aiController.js` strictly validates `{ message, history }`, builds trusted server-side `actor` (`userId`, `role`, `adminRole`, `permissions`), and delegates to `geminiProvider` + `aiToolRegistry`.
- **`backend/src/services/ai/aiToolRegistry.js`:**
  - Enforces strict 6-tool read-only allowlist: `getDashboardSummary`, `getRevenueSummary`, `getRevenueByPeriod`, `getTransactionSummary`, `getClientSummary`, `getPendingPaymentsSummary`.
  - No write tools, no arbitrary MongoDB queries, strict input validation, and PII sanitization.
- **`backend/src/services/ai/geminiProvider.js`:**
  - Uses `@google/generative-ai@0.24.1` via backend `GEMINI_API_KEY`; supports English, Hindi, and Hinglish.

---

## 3. Target Architecture for Phase 1.4

1. **Backups Created:** Copied original `App.jsx`, `api.ts`, `aiController.js`, and `aiToolRegistry.js` into conversation scratch backup directory prior to editing.
2. **Backend Navigation Intent (`backend/src/services/ai/aiNavigationIntent.js` + `aiController.js`):**
   - Add strict allowlisted navigation target registry (`ALLOWED_NAVIGATION_TARGETS = { CLIENTS: 'CLIENTS' }`), completely separate from the 6 read-only BI database tools.
   - Recognize English, Hindi, and Hinglish navigation phrases (`Client`, `Open Client`, `Show Clients`, `Client Management`, `Mujhe clients dikhao`, `Client page kholo`, `Client management open karo`, etc.) without intercepting analytical BI questions or allowing write verbs.
   - Verify server-side `clients` permission before emitting `{ type: 'NAVIGATE', target: 'CLIENTS' }` (`403` for unauthorized sub-admin). Reject unknown navigation targets / arbitrary URLs cleanly.
3. **Frontend Automation Center & Restricted Route Guards (`adminside/src/components/ai/AutomationCenter.jsx` + `App.jsx`):**
   - Redirect post-login to `/automation`.
   - Hide normal `Sidebar`, `Header`, Overview Dashboard, charts, and all non-allowed admin routes (`/`, `/today-work`, `/staff`, `/hiring`, `/company-leads`, `/wallet`, `/costs`, `/tracking`, `/salary-sheet`, `/admin-users`, `/settings`).
   - Allow ONLY Login (when unauthenticated), `/automation`, and existing `/clients` + `/clients/:id` (strictly when `hasAccess('clients')` is true; any unauthorized/unknown path redirects to `/automation`).
   - Map `action.type === 'NAVIGATE' && action.target === 'CLIENTS'` via a fixed frontend route allowlist (`{ CLIENTS: '/clients' }`) after verifying `isLoggedIn && hasAccess('clients')`.
