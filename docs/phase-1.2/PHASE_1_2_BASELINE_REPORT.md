# RizeWorld — Phase 1.2 Baseline Report

**Phase:** 1.2 — Service Extraction and Ledger Consistency  
**Date:** 2026-12-14  
**Scope:** Read-only baseline verification prior to extracting domain services in `backend/` and updating controller consumers.

---

## 1. Repository & Working Tree Baseline

Before starting Phase 1.2 edits, the workspace already contained uncommitted **Phase 1.1 security hardening** modifications (explicitly preserved, not committed, and not reverted):

- **Modified tracked files:**
  - `adminside/src/api.ts`
  - `adminside/src/pages/AdminLogin.jsx`
  - `backend/index.js`
  - `backend/src/controllers/adminValidation.js`
  - `backend/src/controllers/delayWorkController.js`
  - `backend/src/controllers/staffController.js`
  - `backend/src/middleware/authMiddleware.js`
  - `backend/src/routes/ClientAmountPaid.js`
  - `backend/src/routes/HR_hearing.js`
  - `backend/src/routes/adminValidation.js`
  - `backend/src/routes/clientRoutes.js`
  - `backend/src/routes/companyLeadRoutes.js`
  - `backend/src/routes/dashboardRoutes.js`
  - `backend/src/routes/oldClientRoutes.js`
  - `backend/src/routes/staffRoutes.js`
  - `backend/src/routes/transactionRoutes.js`
  - `backend/src/services/adminValidation.js`
- **Untracked files/directories:**
  - `ADMIN_PANEL_WORKFLOW_REPORT.md`
  - `backend/src/middleware/rateLimiter.js`
  - `backend/src/utils/jwtConfig.js`
  - `backend/tests/`
  - `docs/`

---

## 2. Baseline Test & Build Verification

| Target | Command | Result | Details |
| :--- | :--- | :--- | :--- |
| Backend Phase 1.1 Security Tests | `cd backend; node --test tests/phase1_1.security.test.js` | **PASSED (9/9)** | 0 failed, 0 skipped (1938.29 ms) |
| Admin Frontend (`adminside/`) | `cd adminside; npx vite build` | **PASSED** | 3112 modules transformed, built in 1.71 s |
| Staff Frontend (`stafSide/`) | `cd stafSide; npx vite build` | **UNAVAILABLE** | `stafSide/node_modules` is not installed locally; offline sandbox cannot fetch Vite dependencies |
| Staff Mobile (`stafSideMobile/`) | — | **UNAVAILABLE** | `stafSideMobile/package.json` exists; build/runtime harness not executed in this offline environment |

**Pre-existing Failures:** 0 failures in executable baseline suites (`backend` Phase 1.1 security tests and `adminside` Vite production build). Note: `backend/package.json` has `"test": "echo \"Error: no test specified\" && exit 1"`; tests run directly via `node --test`.

---

## 3. Verified Ledger, Payment & Financial Discrepancies

### 3.1 Dual Payment Paths & Ledger Double-Counting
1. **`POST /api/clientPayment/:clientId`** (`backend/src/controllers/ClientAmountPaid.js` -> `backend/src/services/ClientAmountPaid.js`):
   - Updates `Client` or `OldClient` (either active cycle or `history[historyIndex]`), increments `paidAmount`, recomputes `pendingAmount`, pushes to `payments[]`, and validates 12–16 character UTR for `Online`.
   - Does **not** create a `Transaction` document.
   - **Pre-existing controller bug:** `services/ClientAmountPaid.js` sends the HTTP response directly via `res.status(...).json(...)`, returning the Express `ServerResponse` object, after which `controllers/ClientAmountPaid.js` reads `data.success` (`undefined`) and attempts a duplicate `res.status(403).json(data)`.
2. **`POST /api/transactions`** (`backend/src/controllers/transactionController.js`):
   - When `referenceId` and `referenceModel === 'Client'` are supplied, it saves a `Transaction` (`type: 'client_payment'`) **and** pushes a matching entry into `Client.payments[]` while updating `Client.paidAmount` / `Client.pendingAmount`.
   - Meanwhile, both `transactionController.getAllTransactions()` and `dashboardController.getRevenueAnalytics()` merge **all** `Transaction` documents with `extractClientPayments(Client)` and `extractClientPayments(OldClient)`.
   - **Impact:** Any client payment recorded via `POST /api/transactions` with `referenceId` and `referenceModel: 'Client'` appears **twice** in merged transaction and revenue-analytics totals (once as the `Transaction` document and once via `Client.payments[]`).
   - Additionally, `createTransaction` only checks `Client` (ignoring `OldClient`), does not support `historyIndex`, and `deleteTransaction` deletes the `Transaction` document without reverting `Client.payments[]` / `paidAmount` / `pendingAmount`.

### 3.2 Divergent Dashboard Stats vs. Revenue Analytics vs. Wallet UI
- `dashboardController.getDashboardStats()` (`GET /api/dashboard/stats`) aggregates **only** the `Transaction` collection (`Transaction.aggregate`), completely excluding payments recorded via `POST /api/clientPayment/:clientId` (which only live in `Client.payments[]` / `OldClient.payments[]`).
- `dashboardController.getRevenueAnalytics()` (`GET /api/dashboard/revenue-analytics`) uses a local `getUnifiedTransactions()` helper combining `Transaction` + `Client.payments[]` + `OldClient.payments[]`.
- `adminside/src/pages/Wallet.jsx` fetches `/transactions` (`getAllTransactions()`), `/clients`, and `/old-clients`, then recalculates `totalIncome`, `monthlyIncome`, `totalExpense`, `totalSalaryExpense`, `totalOtherExpense`, `monthlyNetRevenue`, and `pendingClientsList` in React `useMemo` hooks using standard floating-point addition.
- **Impact:** `Overview.jsx` KPI cards (`totalRevenue`, `totalPaidSalary` from `/api/dashboard/stats`) disagree with `RevenueChart` (`/api/dashboard/revenue-analytics`) and `Wallet.jsx` whenever direct `Client` / `OldClient` payments exist or when linked `Transaction` + `Client.payments[]` entries double-count.

### 3.3 Floating-Point Arithmetic
- `Client`, `OldClient`, `Transaction`, and `Staff` store monetary amounts as JavaScript `Number` (INR). Current additions/subtractions (`pendingAmount - payingAmount`, `.reduce((s, a) => s + Number(a.amount), 0)`) use raw IEEE-754 floating-point math.

### 3.4 Duplicated Business Logic & Controllers Owning Domain Logic
- `clientController.js` owns `parseWorkDetailToTasks`, `checkAndTransferCompletedClients`, `normalizeDepartmentAmounts`, balance recalculations, cycle archival (`renewClientPackage`), and cycle deletion (`deleteClientCycle`).
- `staffController.js` owns `clearSalary` (which trusts client-submitted `earnedSalary`, `advanceDeduction`, `payoutSalary` while running FIFO advance settlement and creating `Transaction`), `revertSalary`, `addAdvance`, `updateAdvance`, and `deleteAdvance`, while the core 30-day cycle / hourly / daily salary rules live only in frontend `adminside/src/utils/salaryCalculator.js` (and duplicated in `stafSide/src/pages/StaffProgressReport.jsx`).

### 3.5 Database Transaction Capability
- `backend/db/dbconnection.js` connects to `process.env.MONGO_URI` via `mongoose.connect` (`maxPoolSize: 50`, `minPoolSize: 10`).
- Multi-document MongoDB ACID transactions (`session.withTransaction`) require a **replica set** (e.g., MongoDB Atlas) or sharded cluster (`mongos`). Single-node standalone `mongod` instances reject multi-document transactions. Because `MONGO_URI` may point to either standalone or Atlas across dev/test/staging/prod, backend services cannot assume replica-set transactions are always available.

---

## 4. Consumer Inventory (Compatibility Matrix)

| Consumer | File(s) | Backend Endpoints Consumed | Response Contract Dependencies |
| :--- | :--- | :--- | :--- |
| Overview Dashboard | `adminside/src/pages/Overview.jsx`, `RevenueChart.jsx` | `GET /api/dashboard/stats`, `GET /api/dashboard/revenue-analytics`, `GET /api/staff/salary-sheet`, `GET /api/staff/salary-lock` | `stats.data.{totalRevenue, todayAssignedWork, totalProjects, totalPaidSalary}`, `analytics.{week, month, total}`, `salarySheet.{data, totalPayroll}` |
| Wallet & Ledger | `adminside/src/pages/Wallet.jsx` | `GET/POST /api/transactions`, `PUT/DELETE /api/transactions/:id`, `GET /api/clients`, `GET /api/old-clients` | `transactions[]` with synthetic `cp_*` IDs, `source` (`transaction`, `client_payment`, `salary`, `other_expenses`), `utrNumber`, `projectPeriod` |
| Clients & Old Clients | `adminside/src/pages/Clients.jsx`, `ClientProjects.jsx` | `GET/POST/PUT/DELETE /api/clients`, `/api/old-clients`, `POST /api/clientPayment/:clientId`, `/renew`, `/cycles/:historyIndex` | `{ success, count, data }` with `totalPrice`/`totalAmount`, `paidAmount`, `pendingAmount`, `payments[]`, `history[]` |
| Salary Sheet | `adminside/src/pages/SalarySheet.jsx` | `GET /api/staff/salary-sheet`, `POST /api/staff/salary/clear`, `POST /api/staff/salary/revert`, `/advances/*` | `{ success, count, totalPayroll, data: Staff[] }` |
| Staff App | `stafSide/src/pages/StaffProgressReport.jsx` | Staff self-profile & lock endpoints | Ordinary staff must **not** receive `salary-sheet` or client financial fields |
