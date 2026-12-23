# RizeWorld AI Automation — Phase 1.6 Implementation Report

**Tracks Covered in `docs/phase-1.6/`:**
1. **Phase 1.6A — Salary API Security Hardening (`SEC-02` & `SEC-08`)**
2. **Phase 1.6B — Controlled AI-Powered CRM Operations (Create / Edit / Delete Company Leads)**

**Date:** 2026-12-14  

---

## Part 1 — Phase 1.6B: Controlled AI-Powered CRM Operations

### 1.1 Domain Service Extraction (`backend/src/services/companyLeadService.js`)
Created a shared domain service encapsulating Company Leads business rules and reused by both manual CRM controllers (`companyLeadController.js`) and AI CRM tools (`aiToolRegistry.js`):
- Canonical constants: `LEAD_STATUSES`, `LEAD_TYPES`, `LEAD_SOURCES`, `NEXT_ACTIONS`, `escapeRegex`, and `formatLeadSummary`.
- Unique Lead ID generation (`generateNextLeadId`, `CL-1001+`).
- Strict input validation & duplicate phone checking:
  - `validateAiLeadCreateInput`: identifies missing required fields (`name`, `phoneNumber`) so the AI asks follow-up questions; validates lengths, phone digit bounds (`7`–`15`), email format, enum fields, optional staff assignment, and duplicate phone detection before preview creation.
  - `validateAiLeadUpdateInput`: allowlisted field validation so unspecified fields remain untouched.
- Safe search & resolution:
  - `searchCompanyLeads`: filtered by `query`, `status`, `leadType`, `followUpFilter`, capped at `15` items, using escaped regex and projected lead summary fields.
  - `resolveExactLead`: resolves one exact lead by Mongo `leadId`, `unicId`, or search string, explicitly returning `{ status: 'AMBIGUOUS', matches }` when multiple leads match so edits/deletes never target an ambiguous lead.
- Persistent mutation helpers (`createLeadRecord`, `updateLeadRecord`, `deleteLeadRecord`) recording `history` entries, staff assignment notifications, and cleanup matching existing CRM behavior (`findByIdAndDelete` + `Notification.deleteMany` since `CompanyLead` schema has no soft-delete flag).

Refactored `backend/src/controllers/companyLeadController.js` (`generateNextLeadId`, `createLead`, `updateLead`, `deleteLead`) to delegate to `companyLeadService` while preserving manual HTTP API contracts and routes in `companyLeadRoutes.js`.

### 1.2 Single-Use Server Confirmation Store (`backend/src/services/ai/aiConfirmationService.js`)
Implemented cryptographic pending-confirmation tokens (`CONFIRMABLE_CRM_OPERATIONS`: `CRM_CREATE_LEAD`, `CRM_UPDATE_LEAD`, `CRM_DELETE_LEAD`):
- `createPendingConfirmation`: generates a `32`-char CSPRNG hex ID (`crypto.randomBytes(16).toString('hex')`) bound to authenticated `actor.userId`, exact `operation`, `leadId`/`unicId`, server-validated `validatedPayload`, `preview`, and `5`-minute expiry (`ttlMs`).
- `claimPendingConfirmation`: validates token existence, ownership (`pending.userId !== actorUserId` rejected with `403 CONFIRMATION_FORBIDDEN` before mutating/burning the token), expiry (`400 CONFIRMATION_EXPIRED`), and single-use atomic consumption (`409 CONFIRMATION_REPLAYED`).
- `cancelPendingConfirmation`: validates ownership and consumes the pending operation cleanly with zero database writes.
- Audit logging via `[CRM-AI-AUDIT]` capturing timestamp, actor ID, role, operation, lead ID / unic ID, short confirmation ID prefix, and outcome without logging credentials or unnecessary PII.

### 1.3 Allowlisted AI CRM Tools (`backend/src/services/ai/aiToolRegistry.js`) & Provider (`geminiProvider.js`)
Preserved all 6 Phase 1.3 BI tools (`getDashboardSummary`, `getRevenueSummary`, `getRevenueByPeriod`, `getTransactionSummary`, `getClientSummary`, `getPendingPaymentsSummary`) and added 5 `companyLeads`-scoped tools:
1. `searchCompanyLeads` (read-only)
2. `getCompanyLeadDetails` (read-only)
3. `proposeCreateCompanyLead` (validates fields, asks for missing `name`/`phoneNumber`, returns `__pendingConfirmation` without saving)
4. `proposeUpdateCompanyLead` (rejects invalid/unknown/operator keys in `updates` upfront in `validateArgs`, checks ambiguity via `resolveExactLead`, returns change diff preview + `__pendingConfirmation` without saving)
5. `proposeDeleteCompanyLead` (checks ambiguity via `resolveExactLead`, returns deletion warning preview + `__pendingConfirmation` without saving)

Updated `backend/src/services/ai/geminiProvider.js` so `__pendingConfirmation` metadata emitted by proposal tools is captured internally and stripped before feeding tool output back to Gemini (keeping `confirmationId` and write confirmation outside LLM prompt control), while instructing Gemini not to fabricate confirmations or claim mutations succeeded prior to user button confirmation.

### 1.4 AI CRM Confirmation Routes & Controller (`backend/src/controllers/aiController.js`, `aiRoutes.js`)
- `POST /api/ai/chat`: returns structured `pendingConfirmation` object when a proposal tool triggers (with `readOnly: false` on the turn response; still executes zero DB writes). Plain conversational `"yes"` without clicking the bound confirmation endpoint cannot execute a mutation.
- `POST /api/ai/crm/confirm` (`requirePermission('companyLeads')`, `aiWriteLimiter`): accepts `{ confirmationId }` only (rejecting tampered body fields like `payload`, `updates`, `operation`, or `leadId` with `400`), claims the server-stored pending record, and executes `createLeadRecord` / `updateLeadRecord` / `deleteLeadRecord`.
- `POST /api/ai/crm/cancel` (`requirePermission('companyLeads')`): accepts `{ confirmationId }` only and discards the pending record without DB mutation.
- Fixed fallback controller resolution in `createAiRouter` (`controller.chat || aiController.chat`, etc.) so router tests instantiating `createAiRouter({ controller: { chat } })` remain compatible.

### 1.5 Automation Center UI (`adminside/src/api.ts`, `adminside/src/components/ai/AutomationCenter.jsx`)
- Added `confirmAiCrmAction` and `cancelAiCrmAction` in `adminside/src/api.ts`.
- Extended `AutomationCenter.jsx` to render interactive confirmation preview cards showing operation title, lead summary, field-level current -> proposed changes table, delete caution warning, and explicit `Confirm Create` / `Confirm Update` / `Confirm Delete` and `Cancel` buttons with duplicate-submit locking (`isConfirming`) and expired/error state feedback.
- Existing `adminside/src/pages/CompanyLeads.jsx`, `Clients.jsx`, restricted Automation route allowlist (`CLIENTS`, `COMPANY_LEADS`), and all other admin modules were preserved untouched.

---

## Part 2 — Phase 1.6A: Salary API Security Hardening (`SEC-02` & `SEC-08`)

### 2.1 Backend Route & Data Hardening
1. **`GET /api/staff/salary-sheet` (`backend/src/routes/staffRoutes.js`):**
   - Added `requireSalaryVerification` middleware directly at the route level after `protect` and `requirePermission('salarySheet')`.
   - Unauthenticated requests return `401`; missing `salarySheet` returns `403`; missing/expired/invalid `x-salary-token` or `salaryVerifyToken` cookie returns `403` even for `superadmin`.
2. **`POST /api/staff/salary-sheet/verify` (`backend/src/routes/staffRoutes.js` & `staffController.js`):**
   - Retains `salaryVerifyLimiter` (`5` attempts / `15` min) and `requirePermission(['salarySheet', 'clients', 'wallet', 'staffDetail', 'removedEmployees'])`.
   - Sets an `HttpOnly`, `SameSite=Lax` cookie (`salaryVerifyToken`, `maxAge: 15m`, `secure` in production) in addition to `{ success: true, verificationToken }`.
3. **CORS Allowlist Update (`backend/index.js`):**
   - Added `'x-salary-token'` and `'X-Salary-Token'` to `corsOptions.allowedHeaders`.
4. **Alternative Endpoint Protection (`backend/src/controllers/staffController.js`):**
   - **`GET /api/staff` (`getAllStaff`):** Strips `monthlySalary`, `salaryStatus`, `salaryHistory`, `salaryRevisions`, `advances`, `salaryCalculationType`, `accountHolder`, `accountNumber`, `ifscCode`, and `bankName` whenever callers lack `'salarySheet'`, `'staffDetail'`, `'removedEmployees'`, `'all'`, or `'superadmin'`.
   - **`GET /api/staff/:id` (`getStaffById`):** Preserves self-profile (`isSelfProfile`) and payroll access, omitting salary/bank fields otherwise.

### 2.2 Frontend API Client & Salary Page Remediation
- **`adminside/src/api.ts`:** Enabled `credentials: 'include'`, added in-memory salary token store (`setSalaryVerifyToken`, `clearSalaryVerifyToken`), `verifySalarySheetPassword`, updated `getSalarySheet` to attach `x-salary-token`, and added `clearStaffSalary` / `revertStaffSalary`.
- Migrated raw `fetch()` salary calls in `SalarySheet.jsx`, `StaffPerformance.jsx`, `StaffDetails.jsx`, and `RemovedEmployees.jsx` to `api.ts`.
