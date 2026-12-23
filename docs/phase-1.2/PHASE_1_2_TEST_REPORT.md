# RizeWorld — Phase 1.2 Test Report

**Phase:** 1.2 — Service Extraction and Ledger Consistency  
**Date:** 2026-12-14  
**Runtime:** Node.js (`node --test`), Express app HTTP integration via `http` against isolated Mongoose model stubs (zero production DB writes)

---

## 1. Executed Commands & Results

### 1.1 Backend Automated Security, Unit, Integration & Reconciliation Suite
- **Command:**
  `cd d:\new\rize\rizeworldmain\backend; node --test tests/phase1_1.security.test.js tests/phase1_2.services.test.js`
- **Summary:**
  - **Total tests:** 15
  - **Passed:** 15
  - **Failed:** 0
  - **Skipped:** 0
  - **Cancelled / Todo:** 0
  - **Duration:** `1992.4393 ms`

### 1.2 Admin Frontend Production Build
- **Command:**
  `cd d:\new\rize\rizeworldmain\adminside; npx vite build`
- **Summary:**
  - **Result:** PASSED (exit code `0`)
  - **Modules transformed:** `3112`
  - **Build time:** `1.68 s`

### 1.3 Unavailable Environments
| Target | Reason Unavailable |
| :--- | :--- |
| `stafSide` Vite build | `stafSide/node_modules` is not installed locally; offline sandbox blocks installing Vite packages |
| `stafSideMobile` build / runtime | Mobile toolchain / simulator not available in offline CLI sandbox |
| Live MongoDB integration test | No live MongoDB replica-set URI was used to avoid touching any real database (`MONGO_URI` untouched) |

---

## 2. Phase 1.2 Test Coverage Breakdown (`tests/phase1_2.services.test.js`)

| Test Case | Scenarios Verified | Outcome |
| :--- | :--- | :--- |
| Money utilities & non-atomic compensation | `0.1 + 0.2 === 0.3`, `19999.99 - 9999.99 === 10000`, `sumMoney`, `clampNonNegative`, Online UTR 12–16 char validation, Cash UTR stripping, compensating rollback invocation when write step throws | **PASS** |
| Client account service | Canonical `totalAmount`, `grossPaid`, `netPaid`, `pendingAmount` on `Client` and `OldClient`, `applyBalanceDelta`, `normalizeDepartmentAmounts` (JSON string, decimals, negative clamping) | **PASS** |
| Payment service & `idempotencyKey` | Partial payments (`7500.25` then `5000`), duplicate `idempotencyKey` -> `409`, duplicate Online UTR -> `409`, non-positive amount -> `400`, short Online UTR -> `400`, overpayment -> `400`, isolated `history[0]` cycle payment | **PASS** |
| Transaction service & ledger deduplication | 1-to-1 deduplication suppressing duplicate `(Transaction + Client.payments)` row while keeping direct `Client.payments` and other expenses; updating linked `Transaction` updates Client `paidAmount`/`pendingAmount`; deleting linked `Transaction` reverts Client payment & balance; failed Client save triggers compensating `Transaction.findByIdAndDelete` | **PASS** |
| Salary service parity & lifecycle | 30-day cycle helper (`July 2026`, `August 2026`), hourly clock-in + overtime (>9h) + Sundays + casual leave exact parity with `salaryCalculator.js`, daily-rated auto-present with Absent & Half-Day deductions, `clearSalary` FIFO partial + full advance settlement + `salary` `Transaction` creation, `revertSalary` restoring `Pending` advances & removing `salaryHistory`/`Transaction` | **PASS** |
| HTTP API reconciliation & RBAC | Reconciles `GET /api/dashboard/stats`, `GET /api/dashboard/revenue-analytics` (`day`, `week`, `month`), and `GET /api/transactions`; verifies `POST /api/clientPayment/:clientId` single clean `200` response + immediate cache flush updating revenue totals; verifies ordinary staff receives `403` on salary-sheet, transactions, clientPayment, dashboard; verifies permitted sub-admin reads stats (`200`) but gets `403` on salary-sheet | **PASS** |

---

## 3. Phase 1.1 Security Regression Verification (`tests/phase1_1.security.test.js`)

All **9/9** Phase 1.1 security tests continued to pass cleanly after all Phase 1.2 changes (`0` failed, `0` skipped):
- JWT secret enforcement (no fallback secret)
- Auth token / account status checks
- Password reset OTP / account binding hardening
- Admin user management RBAC
- Route permission middleware enforcement
- Salary verification rate limiting & purpose-bound JWT
- Body-spoofed `isAdmin`/`role` rejection on Today Work & Delay Work
- `/public-file` traversal & sensitive document protection
- Login, attendance, leave, and salary-lock regressions
