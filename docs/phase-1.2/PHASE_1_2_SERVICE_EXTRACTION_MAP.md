# RizeWorld — Phase 1.2 Service Extraction Map

**Phase:** 1.2 — Service Extraction and Ledger Consistency  
**Date:** 2026-12-14  
**Goal:** Establish canonical, testable backend domain services and ledger consistency rules while preserving existing API routes, contracts, business policies, and Phase 1.1 security protections.

---

## 1. Canonical Financial Model & Formulas

### 1.1 Money Representation & Precision
- Underlying Mongoose schema fields remain `Number` (INR) to preserve schema compatibility and avoid migrations.
- A shared utility `backend/src/utils/money.js` normalizes all monetary operands to integer paise (`Math.round(Number(val) * 100)`) before addition, subtraction, summation, or comparison, converting back to 2-decimal INR values (`/ 100`).

### 1.2 Client Account Financials
- **Total Amount (`totalAmount`):**
  - `Client`: `toMoney(client.totalPrice)`
  - `OldClient`: `toMoney(oldClient.totalAmount !== undefined ? oldClient.totalAmount : oldClient.totalPrice)`
  - Archived cycle (`history[i]`): `toMoney(h.totalPrice !== undefined ? h.totalPrice : h.totalAmount)`
- **Gross Paid (`grossPaid`):**
  - Sum of positive payment entries in `payments[]` when present; falls back to stored `paidAmount` for legacy records with an empty `payments[]` array and positive `paidAmount` (matching existing `paymentExtractor.js` semantics).
- **Refunds / Reversals:**
  - No separate refund ledger collection exists in the current schemas; payment corrections/reversals happen via editing/deleting synthetic `cp_*` or `Transaction` records, or reverting cleared salary (`revertSalary`).
- **Net Paid (`netPaid`):** `grossPaid` minus any explicit reversal (presently `grossPaid`; stored in `paidAmount`).
- **Pending Amount (`pendingAmount`):** `max(0, totalAmount - netPaid)`.
- **Renewal / Cycle Archival:** Preserves existing rule in `renewClientPackage` — moves current active cycle + payments into `history[]` (carrying remaining balance in archived cycle) and initializes the new cycle with `paidAmount: 0`, `pendingAmount: newTotal`, `payments: []`.

### 1.3 Ledger & Revenue Consistency
- **Transaction Types:**
  - Income (`client_payment`, `income`)
  - Expense (`salary`, `other_expenses`)
  - Advance (`advance_payment` — tracked separately on `Transaction` unless categorized as income/expense; salary settlement transactions created by `clearSalary` are `type: 'salary'`)
- **Canonical Deduplication Rule (Ledger + Revenue):**
  - Whenever `POST /api/transactions` records a payment against a `Client` / `OldClient`, it either links the client payment via `transactionId` or `transactionService` deduplicates matching `(referenceId, amount, paymentDateDay, utrNumber)` entries during merged ledger generation (`getUnifiedTransactions`) so a single payment is **never counted twice** in `/api/transactions`, `/api/dashboard/stats`, or `/api/dashboard/revenue-analytics`.
  - Direct payments via `POST /api/clientPayment/:clientId` continue updating `Client`/`OldClient` `payments[]`, `paidAmount`, `pendingAmount` without breaking callers, and are included in `getUnifiedTransactions` and `revenueService` so `/api/dashboard/stats` and `/api/dashboard/revenue-analytics` reconcile cleanly with `Wallet.jsx`.
- **Canonical Revenue Formulas:**
  - `totalIncome = sum(entry.amount)` for all deduplicated ledger entries with `type in ['client_payment', 'income']`
  - `totalSalaryPaid = sum(entry.amount)` for all deduplicated ledger entries with `type === 'salary'`
  - `totalOtherExpenses = sum(entry.amount)` for all deduplicated ledger entries with `type === 'other_expenses'`
  - `totalExpense = totalSalaryPaid + totalOtherExpenses`
  - `netRevenue = totalIncome - totalExpense`

---

## 2. Duplicate Payment Protection Strategy

Compatible with existing API clients (no mandatory new headers required):
1. **Optional Idempotency Key:** If `idempotencyKey` (body or header `X-Idempotency-Key`) is provided and matches a previously recorded payment on the target client/transaction, return/reject cleanly with `409` without creating a second payment.
2. **Duplicate Online UTR Guard:** When recording an `Online` payment with a UTR (`utr` / `utrNumber`), reject `409 Conflict` if the normalized UTR already exists in the target account's `payments[]` (current or `history[]`) or in `Transaction.utrNumber` (excluding the record being updated in `PUT`).
3. **UTR Format Validation:** Preserve existing rule requiring 12–16 alphanumeric characters when mode is `Online` (case-insensitive).

---

## 3. MongoDB Transaction & Failure Consistency Strategy

- `runWithOptionalTransaction(workFn, { mongooseConnection })` checks whether the active MongoDB topology supports replica-set / `mongos` sessions (`hello` / `isMaster` / `topology.description.type` check + runtime catch for `Transaction numbers are only allowed on a replica set member or mongos`).
- **Replica Set / Atlas:** Executes multi-document writes (`Client` + `Transaction`, or `Staff` + `Transaction`) atomically inside a Mongoose `ClientSession`.
- **Standalone / Mock Test DB:** Falls back cleanly to ordered sequential writes with best-effort compensating rollback if step 2 fails after step 1 succeeds (for example, reverting `Client.payments[]`/`paidAmount` or deleting the newly inserted `Transaction` if the paired write throws). Both the capability limitation and recovery behavior are explicitly documented.

---

## 4. Target Module Architecture

| Module Path | Responsibility | Replaces / Extracts From |
| :--- | :--- | :--- |
| `backend/src/utils/money.js` | Paise-safe arithmetic (`toMoney`, `addMoney`, `subMoney`, `sumMoney`, `clampNonNegative`), date/UTR helpers, `runWithOptionalTransaction` | Inline float math across controllers |
| `backend/src/services/clientAccountService.js` | Canonical client financial calculations, `parseWorkDetailToTasks`, `normalizeDepartmentAmounts`, `checkAndTransferCompletedClients`, client/old-client CRUD, task update, package renewal, cycle deletion | Business logic in `clientController.js`, `oldClientController.js` |
| `backend/src/services/paymentService.js` | Canonical payment validation, UTR & duplicate guard, `recordClientPayment` (`Client` / `OldClient`, current / `historyIndex`), balance updates, cache invalidation | `services/ClientAmountPaid.js` + client payment mutation inside `transactionController.js` |
| `backend/src/services/ClientAmountPaid.js` | Thin backward-compatible wrapper delegating to `paymentService.js` | Direct HTTP responder bug in existing wrapper |
| `backend/src/services/transactionService.js` | `Transaction` CRUD, synthetic `cp_*` lookup/update/delete, unified merged & deduplicated ledger (`getUnifiedLedger`), atomic/compensating client-linked payment sync | Logic in `transactionController.js` & `dashboardController.getUnifiedTransactions` |
| `backend/src/services/revenueService.js` | Canonical income, salary expense, other expense, and net revenue aggregation across `all`, `day` (7-day), `week` (4-week), and `month` (12-month) buckets | Divergent queries in `dashboardController.js` |
| `backend/src/services/salaryService.js` | Exact backend port of `adminside/src/utils/salaryCalculator.js` (30-day cycle from July 1, 2026; 8.5h/day; 255h/month; daily-rated roles; casual leave / half-day / overtime; revisions; FIFO advances) + `addAdvance`, `updateAdvance`, `deleteAdvance`, `clearSalary`, `revertSalary`, `getSalarySheetData` | `staffController.js` salary/advance mutations + frontend-only calculations |
| `backend/src/services/dashboardService.js` | Composes `getDashboardStats` & `getRevenueAnalytics` using `revenueService` + `Client` + `Staff` | `dashboardController.js` |

---

## 5. Security & Compatibility Guarantees

- All existing routes and Phase 1.1 middleware (`protect`, `requirePermission`, `requireAdmin`, `requireSuperAdmin`, `verifyOtp` / salary rate limiter) remain intact at the route/controller layer.
- Controllers extract `actor = { userId: req.user?._id, role: req.role, staffRole: req.staffRole }` from verified auth middleware and pass it into services; no request-body role flags are trusted.
- Ordinary staff endpoints (`getAllStaff`, attendance, progress report) never expose client financials or admin salary-sheet data.
- **No production data migration is executed.** Any historical ledger duplicates (legacy pairs created before Phase 1.2 where a `Transaction` and `Client.payments[]` both exist without explicit `paymentId` link) are handled read-side by deterministic deduplication in `transactionService.getUnifiedLedger`, and any optional cleanup is documented purely as an unexecuted migration proposal.
