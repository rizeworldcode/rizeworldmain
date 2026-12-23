# RizeWorld — Phase 1.2 Implementation Report

**Phase:** 1.2 — Service Extraction and Ledger Consistency  
**Date:** 2026-12-14  
**Status:** Complete (Stopped before Phase 1.3 / AI integration)

---

## 1. Executive Summary

Phase 1.2 extracted canonical backend domain services for money precision, client billing accounts, payment validation/recording, ledger/transaction synchronization, revenue aggregation, dashboard composition, and monthly salary/advance workflows. All affected Express controllers were refactored into thin HTTP adapters delegating to these services while preserving existing API routes, request/response contracts, business policies, and all Phase 1.1 authentication/RBAC protections.

---

## 2. Services Created or Modified

| Module | Status | Key Responsibilities & Business Logic Moved |
| :--- | :--- | :--- |
| `backend/src/utils/money.js` | **Created** | Integer-paise arithmetic (`toPaise`, `fromPaise`, `toMoney`, `addMoney`, `subMoney`, `sumMoney`, `clampNonNegative`), payment mode normalization, Online 12–16 char UTR validation, `isReplicaSetSupported`, `runWithOptionalTransaction`. |
| `backend/src/services/clientAccountService.js` | **Created** | `normalizeDepartmentAmounts`, `resolveTargetTotalAmount`, `calculateAccountSummary`, `applyBalanceDelta`, `findClientAccountById`, `resolveBillingTarget`, `computeInitialBalances` across `Client`, `OldClient`, and `history[]` cycles. |
| `backend/src/services/paymentService.js` | **Created** | Canonical `recordClientPayment` validating positive amount, pending balance cap, 12–16 char Online UTR format, duplicate Online UTR (`409` across `Transaction`, `Client`, `OldClient`), optional `idempotencyKey` (`409`), history cycle routing, balance updates, and finance cache flushing. |
| `backend/src/services/ClientAmountPaid.js` | **Modified** | Converted to clean service adapter delegating to `paymentService.recordClientPayment`; removed direct `res.status().json()` side-effect that broke `controllers/ClientAmountPaid.js`. |
| `backend/src/services/transactionService.js` | **Created** | Unified & deduplicated ledger (`deduplicateLedgerEntries`, `getUnifiedLedger`), synthetic/ObjectId payment lookup (`findClientAndPayment`), `createTransaction`, `getAllTransactions`, `getTransactionById`, `updateTransaction`, `deleteTransaction` with paired Client/`OldClient` synchronization and compensating rollback. |
| `backend/src/services/revenueService.js` | **Created** | Single canonical income/expense/salary-paid/net-revenue aggregator (`summarizeLedgerEntries`, `buildRevenueChartData`, `getCanonicalRevenueAnalytics`, `getCanonicalRevenueTotals`) consuming `transactionService.getUnifiedLedger`. |
| `backend/src/services/dashboardService.js` | **Created** | `getDashboardStatsData` and `getRevenueAnalyticsData` combining `revenueService` totals with `Client` count and active `Staff` work metrics inside single-flight `60s` TTL cache. |
| `backend/src/services/salaryService.js` | **Created** | Canonical backend port of 30-day cycle salary policy (`getCurrentSalaryCycleMonth`, `get30DaySequenceDates`, `getSalaryForDate`, `getStaffAdvanceSummary`, `isDailyRatedStaff`, `calculatePayoutForMonth`, `getAvailableSalaryMonths`, `getMonthlySalarySummary`) plus `getSalarySheetData`, `addAdvance`, `deleteAdvance`, `updateAdvance`, `clearSalary`, and `revertSalary`. |

---

## 3. Financial Formulas & Business Rules Preserved

1. **Client Balances:**
   - Active `Client`: `totalAmount = totalPrice`, `pendingAmount = max(0, totalAmount - netPaid)`
   - `OldClient`: `totalAmount = totalAmount ?? totalPrice`, `pendingAmount = max(0, totalAmount - netPaid)`
   - History cycle (`history[i]`): identical per-cycle accounting; package renewal (`renewClientPackage`) archives current/OldClient cycle with payments and initializes new cycle with `paidAmount = 0`, `pendingAmount = totalAmount`.
2. **Revenue & Ledger:**
   - `Income`: entries of type `'client_payment'` or `'income'`
   - `Salary Paid`: entries of type `'salary'`
   - `Other Expenses`: entries of type `'other_expenses'`
   - `Total Expense`: `Salary Paid + Other Expenses`
   - `Net Revenue`: `Total Income - Total Expense`
3. **Deduplication Fix:**
   - Previously, `POST /api/transactions` with `referenceModel: 'Client'` saved both a `Transaction` doc and a `Client.payments[]` item, causing both to be summed in `getAllTransactions` and `getRevenueAnalytics`, while `getDashboardStats` omitted direct `Client.payments[]` entries.
   - Now `transactionService.deduplicateLedgerEntries` pairs linked `Transaction` docs 1-for-1 against matching `Client`/`OldClient` payment entries using normalized `(referenceId, paiseAmount, utr)` or `(referenceId, paiseAmount, calendarDay)` before merging, and `dashboardService.getDashboardStatsData` reads from `revenueService.getCanonicalRevenueTotals()`. Both endpoints and `Wallet.jsx` now agree identically.
4. **Salary Rules:**
   - Preserves July 1, 2026 epoch 30-day sequence cycles, `8.5` hrs/day (`255` hrs/month), Sundays & approved/declared leaves, `1` free casual leave or `2` half-days unit bonus, overtime (>9h -> `8.5 + (h - 9)`), daily-rated roles auto-present calculation, per-day `salaryRevisions`, FIFO advance settlement on `clearSalary`, and full reversal on `revertSalary`.

---

## 4. API Endpoints & Frontend Consumers Affected

### 4.1 Backend Endpoints
- `POST /api/clientPayment/:clientId` — Fixed double HTTP response bug; enforces duplicate UTR & optional `idempotencyKey`.
- `GET/POST /api/transactions`, `GET/PUT/DELETE /api/transactions/:id` — Deduplicated unified ledger; syncs linked `Client`/`OldClient` payments on create, update, and delete.
- `GET /api/dashboard/stats` & `GET /api/dashboard/revenue-analytics` — Both backed by `dashboardService` -> `revenueService`.
- `GET/POST/PUT /api/clients`, `PUT /api/clients/:id/renew`, `POST/PUT /api/old-clients/*` — Shared balance and department amount normalization via `clientAccountService`.
- `GET /api/staff/salary-sheet`, `POST /api/staff/:id/salary/clear`, `POST /api/staff/:id/salary/revert`, `/api/staff/:id/advances/*` — Backed by `salaryService`.

### 4.2 Frontend Consumers & Compatibility Decisions
- **`adminside` (`Overview.jsx`, `RevenueChart.jsx`, `Wallet.jsx`, `Clients.jsx`, `SalarySheet.jsx`):** Zero breaking response-shape changes were needed; production build verified cleanly. `Wallet.jsx` and `Overview.jsx` automatically benefit from deduplicated `/api/transactions` and reconciled `/api/dashboard/stats`.
- **`stafSide` & `stafSideMobile`:** Ordinary staff permissions remain unchanged; staff users cannot access `/api/staff/salary-sheet`, `/api/transactions`, `/api/clientPayment/:clientId`, or `/api/dashboard/*`.
- **Arithmetic & Compatibility:** Schema monetary types stay `Number` (INR); integer-paise math runs internally in `utils/money.js` so existing MongoDB documents remain compatible without migration.

---

## 5. Database Transaction Support & Limitations

- `backend/db/dbconnection.js` uses `process.env.MONGO_URI`. Multi-document ACID transactions (`session.withTransaction`) are supported **only on MongoDB replica sets or `mongos` clusters**.
- `money.runWithOptionalTransaction()` inspects connection topology at runtime:
  - Uses native Mongoose `ClientSession` transactions when connected to a replica set or sharded topology.
  - Falls back on standalone `mongod` / unit-test mocks to ordered sequential writes with best-effort compensating rollback handlers (for example, deleting a newly saved `Transaction` if updating the linked `Client` fails, or removing a newly pushed advance if saving fails).
- Standalone execution is explicitly **non-atomic** between step 1 commit and compensating delete if the Node process crashes mid-operation.

---

## 6. Historical Ledger Migration Proposal (NOT EXECUTED)

- **Scope:** No production database writes or migrations were run. Legacy records created prior to Phase 1.2 where both a `Transaction(type: 'client_payment', referenceModel: 'Client')` and a duplicate `Client.payments[]` entry exist are automatically reconciled at read time by `transactionService.deduplicateLedgerEntries`.
- **If Permanent Cleanup Is Desired Later (Requires Explicit Approval):**
  1. **Backup:** Take a `mongodump` snapshot of `transactions`, `clients`, and `oldclients`.
  2. **Dry Run:** Execute a read-only aggregation matching `Transaction(referenceModel: 'Client', type: 'client_payment')` against `Client.payments[]` and export candidate IDs for manual finance review.
  3. **Execution:** Link explicit `transactionId` references rather than deleting historical payment timestamps/UTRs.
  4. **Rollback & Verification:** Compare pre- and post-migration outputs of `revenueService.getCanonicalRevenueTotals()` and each client's `pendingAmount` against the snapshot.

---

## 7. Known Limitations

- Duplicate-submit idempotency tracking (`idem:payment:<key>`) and query/ledger caches live in `MemoryCache` (single-instance process memory).
- Interactive frontend recalculations still exist in `adminside/src/utils/salaryCalculator.js` and `stafSide/src/pages/StaffProgressReport.jsx` for client-side month switching; `salaryService.js` mirrors `salaryCalculator.js` rules on the backend.
- Direct client/dashboard/salary mutations in DB remain contingent on replica-set topology for full ACID multi-document atomicity.
