# RizeWorld AI Automation — Phase 1.3 Baseline Audit

**Phase:** 1.3 — Gemini Integration & Read-Only Business Intelligence  
**Date:** 2026-12-14  
**Scope:** Pre-change audit of Phase 1.1/1.2 code, installed SDKs, authentication/RBAC, domain services, environment conventions, and admin frontend layout.

---

## 1. Installed Dependencies & Google AI SDK Check

- Inspected `backend/package.json` and `backend/node_modules`:
  - **`@google/generative-ai`** is already installed (`"^0.24.1"` in `backend/package.json`, exact installed version `0.24.1` verified in `backend/node_modules/@google/generative-ai/package.json`).
  - `@google/genai` is **not** installed. Because the execution environment is offline and `@google/generative-ai` (`v0.24.1`) already supports official `GoogleGenerativeAI`, `getGenerativeModel`, `systemInstruction`, `tools: [{ functionDeclarations }]`, `SchemaType`, `startChat`, and `response.functionCalls()`, Phase 1.3 integrates using `@google/generative-ai` cleanly without unnecessary dependency churn.
- Other relevant backend packages verified in `backend/package.json`: `express` (`^4.19.2`), `mongoose` (`^8.4.0`), `jsonwebtoken` (`^9.0.2`), `cors` (`^2.8.5`), `dotenv` (`^16.4.5`).

---

## 2. Phase 1.1 & Phase 1.2 Baseline Status

- **Phase 1.1 Auth & RBAC (`backend/src/middleware/authMiddleware.js`, `rateLimiter.js`, `jwtConfig.js`):**
  - `protect` verifies auth JWT signature, expiration, `purpose`, DB-backed active/removed status (`Admin` `isActive !== false`, `Staff` `isRemoved !== true`), and `passwordChangedAt`, populating `req.user`, `req.role` (`'admin'` | `'student'`), `req.adminRole` (`'superadmin'` | `'subadmin'` | `null`), and `req.permissions` (string array).
  - `requireAdmin` strictly enforces `req.role === 'admin' && req.user.isActive !== false`.
  - `requirePermission(requiredPermissions, options)` checks `superadmin`, `'all'` permission, or intersection with `req.permissions`.
  - `createRateLimiter({ windowMs, max, message, keyGenerator })` provides in-memory sliding-window rate limiting and `resetRateLimiters()` for tests.
- **Phase 1.2 Extracted Domain Services (`backend/src/services/` & `utils/`):**
  - `money.js`: integer-paise arithmetic (`toMoney`, `addMoney`, `subMoney`, `sumMoney`, `clampNonNegative`).
  - `dashboardService.js`: `getDashboardStatsData()`, `getRevenueAnalyticsData(period)`.
  - `revenueService.js`: `getCanonicalRevenueTotals()`, `getCanonicalRevenueAnalytics(period)`, `summarizeLedgerEntries(entries)`.
  - `transactionService.js`: `getAllTransactions({ type, startDate, endDate })`, `getUnifiedLedger(...)`.
  - `clientAccountService.js`: `calculateAccountSummary(doc, { modelName })`, `resolveTargetTotalAmount`, `findClientAccountById`.
  - `salaryService.js`: `calculatePayoutForMonth`, `getSalarySheetData`, advances & salary clear/revert lifecycle. (**Note:** Salary sheet data is intentionally **excluded** from the initial 6 Phase 1.3 read-only BI tools to preserve the secondary salary verification boundary tracked in `SEC-02`.)
- **Existing Uncommitted Changes:** All Phase 1.1 and Phase 1.2 changes remain cleanly present in the workspace and must be preserved untouched.

---

## 3. Environment Variable Conventions

- `backend/.env` is loaded by `dotenv.config()` in `backend/index.js`, and validated at startup via `validateSecurityConfig()` in `backend/src/utils/jwtConfig.js`.
- Verified existing env variable names in codebase: `PORT`, `MONGO_URI`, `NODE_ENV`, `SECRET_KEY`, `SALARY_SHEET_PASSWORD`, `DB_MAX_POOL_SIZE`, `DB_MIN_POOL_SIZE`, `BREVO_API_KEY`, `CLOUDINARY_*`, `EMAIL_*`, `OFFICE_WIFI_*`, `SLOW_API_THRESHOLD_MS`.
- Neither `.env.example` nor `backend/.env.example` existed prior to Phase 1.3. We will add `backend/.env.example` documenting existing variable names (no real values) plus new Gemini configuration keys:
  - `GEMINI_API_KEY`
  - `GEMINI_MODEL` (default e.g. `gemini-2.5-flash`)
  - `AI_REQUEST_TIMEOUT_MS`
  - `AI_MAX_OUTPUT_TOKENS`

---

## 4. Permission Mapping for Phase 1.3 AI Gateway & Tools

| Component / Tool | Gateway / Tool Permission Requirement | Underlying Service / Data Source | PII / Field Minimization |
| :--- | :--- | :--- | :--- |
| `POST /api/ai/chat` (Gateway) | `protect` + `requireAdmin` + `requirePermission(['ai', 'dashboard', 'wallet', 'clients'])` | Gemini provider + `aiToolRegistry` | Staff roles (`student`) and unauthenticated callers blocked (`401`/`403`) |
| `getDashboardSummary` | `dashboard` | `dashboardService.getDashboardStatsData()` | Aggregates & counts only |
| `getRevenueSummary` | `dashboard` OR `wallet` | `revenueService.getCanonicalRevenueTotals()` | Totals only (`totalIncome`, `totalExpense`, `totalPaidSalary`, `totalOtherExpenses`, `totalRevenue`) |
| `getRevenueByPeriod` | `dashboard` OR `wallet` | `revenueService.getCanonicalRevenueAnalytics(period)` | Chart buckets (`label`, `income`, `expense`, `revenue`) + totals |
| `getTransactionSummary` | `wallet` | `transactionService.getAllTransactions({ type, startDate, endDate })` | Summary totals + max `20` items with `{ type, name, amount, date, mode, description }` only (no UTR, no Mongo IDs, no emails/phones) |
| `getClientSummary` | `clients` | `Client` / `OldClient` lean projection + `clientAccountService.calculateAccountSummary` | Aggregate totals + max `20` clients with `{ name, clientType, status, package, department, totalAmount, netPaid, pendingAmount }` (no `email`, `phone`, `utr`, notes) |
| `getPendingPaymentsSummary` | `clients` OR `wallet` | `Client` / `OldClient` + `history[]` via `clientAccountService` | Total pending dues, counts, and max `25` entries with `{ name, cycleType, totalAmount, paidAmount, pendingAmount }` (no `phone`, `email`, `utr`) |

---

## 5. Admin Frontend Layout Assessment

- Inspected `adminside/src/App.jsx`, `adminside/src/api.ts`, and `adminside/src/components/layout/{Sidebar,Header}.jsx`:
  - Authenticated admin views render inside a unified layout shell in `adminside/src/App.jsx` (`Sidebar` + `Header` + `main`), gated by `isLoggedIn` and `hasAccess(permissionKey)`.
  - API calls use `apiRequest()` in `adminside/src/api.ts`, which automatically attaches `Authorization: Bearer <adminToken>` and handles `401` logout redirects.
  - **Minimal Integration Choice:** Add an optional floating AI Assistant toggle/panel component (`adminside/src/components/ai/AdminAiChat.jsx`) rendered only when `isLoggedIn` is true AND the admin has `superadmin`, `'all'`, `'ai'`, `'dashboard'`, `'wallet'`, or `'clients'` access in `App.jsx`, calling a new `sendAiChatMessage` helper in `adminside/src/api.ts`. This leaves Sidebar navigation, routes, and every existing page completely untouched.
