# RizeWorld — Phase 1.2 Changed Files Inventory

**Phase:** 1.2 — Service Extraction and Ledger Consistency  
**Date:** 2026-12-14  
**Note:** Working tree also contains uncommitted Phase 1.1 security hardening changes (preserved untouched outside Phase 1.2 scope, except where Phase 1.2 refactored financial controllers).

---

## 1. Files Created in Phase 1.2

| File Path | Type | Purpose |
| :--- | :--- | :--- |
| `backend/src/utils/money.js` | Code | Integer-paise money arithmetic, Online UTR & payment mode normalization, MongoDB replica-set topology check & optional transaction/compensation runner |
| `backend/src/services/clientAccountService.js` | Code | Canonical client account balances, department amount normalization, `Client`/`OldClient` lookup, cycle target resolution |
| `backend/src/services/paymentService.js` | Code | Canonical client payment validation, duplicate UTR/idempotency checks, payment recording & balance updates |
| `backend/src/services/transactionService.js` | Code | Canonical `Transaction` CRUD, synthetic `cp_*` payment lookup/update/delete, unified deduplicated ledger |
| `backend/src/services/revenueService.js` | Code | Unified income, salary expense, other expense, net revenue, and period chart aggregation |
| `backend/src/services/dashboardService.js` | Code | Dashboard stats & revenue analytics composition using `revenueService` |
| `backend/src/services/salaryService.js` | Code | Canonical salary policy calculations + advance & clear/revert salary persistence |
| `backend/tests/phase1_2.services.test.js` | Test | Automated unit, ledger reconciliation, and HTTP RBAC regression test suite |
| `docs/phase-1.2/PHASE_1_2_BASELINE_REPORT.md` | Docs | Pre-change baseline builds, tests, discrepancy audit, and consumer matrix |
| `docs/phase-1.2/PHASE_1_2_SERVICE_EXTRACTION_MAP.md` | Docs | Target service architecture, formulas, deduplication, and transaction strategy |
| `docs/phase-1.2/PHASE_1_2_IMPLEMENTATION_REPORT.md` | Docs | Services, moved logic, compatibility choices, migration proposal, limitations |
| `docs/phase-1.2/PHASE_1_2_TEST_REPORT.md` | Docs | Executed commands, exact pass/fail counts, coverage, and offline limits |
| `docs/phase-1.2/PHASE_1_2_CHANGED_FILES.md` | Docs | This inventory |
| `docs/phase-1.2/PHASE_1_2_REMAINING_RISKS.md` | Docs | Open security register carried forward (`SEC-01`..`SEC-08`) + operational notes |

---

## 2. Existing Files Modified in Phase 1.2

| File Path | Modification Summary |
| :--- | :--- |
| `backend/src/services/ClientAmountPaid.js` | Refactored to delegate to `paymentService.recordClientPayment`; returns `{ success, statusCode, message, data }` instead of sending duplicate HTTP responses |
| `backend/src/controllers/ClientAmountPaid.js` | Fixed controller response handling to emit status & JSON cleanly from `services/ClientAmountPaid.js` result |
| `backend/src/controllers/transactionController.js` | Converted into thin HTTP adapter delegating all CRUD/ledger actions to `transactionService` |
| `backend/src/controllers/dashboardController.js` | Converted into thin HTTP adapter delegating `getDashboardStats` and `getRevenueAnalytics` to `dashboardService` |
| `backend/src/controllers/clientController.js` | Delegated `normalizeDepartmentAmounts` and client initial/update/renewal balance calculations to `clientAccountService` |
| `backend/src/controllers/oldClientController.js` | Delegated initial and update `totalAmount`/`paidAmount`/`pendingAmount` computation to `clientAccountService` |
| `backend/src/controllers/staffController.js` | Delegated `getSalarySheet`, `addAdvance`, `deleteAdvance`, `updateAdvance`, `clearSalary`, and `revertSalary` to `salaryService` |

---

## 3. Files Explicitly Left Untouched / Unchanged

- `backend/.env` and credentials — not viewed or modified
- `backend/src/models/*` schemas — no schema rewrites or database migrations executed
- `adminside/*` & `stafSide/*` source code (Phase 1.1 edits in `adminside/src/api.ts` and `AdminLogin.jsx` preserved as-is)
- All Gemini / AI integrations — none added or modified (strictly out of scope for Phase 1.2)
- Git history — zero commits or pushes created
