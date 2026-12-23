# RizeWorld AI Automation — Phase 1.6 Changed Files Inventory

**Date:** 2026-12-14  
**Backups Created Before Editing:** Original pre-edit snapshots saved under conversation scratch directories (`scratch/phase-1.6-backups/` and `scratch/phase-1.6-crm-backups/`).

---

## 1. Created Files

| File Path | Track | Purpose |
| :--- | :--- | :--- |
| `backend/src/services/companyLeadService.js` | CRM AI | Shared canonical Company Leads service (validation, search, exact lead resolution, duplicate checks, create/update/delete + history & notifications) |
| `backend/src/services/ai/aiConfirmationService.js` | CRM AI | Single-use, short-lived, actor-bound confirmation token store and `[CRM-AI-AUDIT]` logger |
| `backend/tests/phase1_6.crm_ai.test.js` | CRM AI | Automated Phase 1.6 CRM AI, confirmation lifecycle, RBAC, rate-limit, and manual CRUD regression suite |
| `backend/tests/phase1_6.salary_security.test.js` | Salary Hardening | Automated Phase 1.6 Salary Sheet, `/verify`, `getAllStaff` field filtering, and frontend token hygiene tests |
| `docs/phase-1.6/IMPLEMENTATION_REPORT.md` | Combined Docs | Implementation summary covering both Phase 1.6A Salary Hardening and Phase 1.6B CRM AI Operations |
| `docs/phase-1.6/CHANGED_FILES.md` | Combined Docs | Complete inventory of Phase 1.6 created and modified files |
| `docs/phase-1.6/TEST_REPORT.md` | Combined Docs | Executed commands, exact pass/fail results, and environment limitations |
| `docs/phase-1.6/REMAINING_RISKS.md` | Combined Docs | Open security risks and residual Phase 1.6 limitations |

---

## 2. Modified Files

| File Path | Track | Summary of Change |
| :--- | :--- | :--- |
| `backend/src/controllers/companyLeadController.js` | CRM AI | Delegated `generateNextLeadId`, `createLead`, `updateLead`, and `deleteLead` to `companyLeadService` while preserving manual HTTP API contracts |
| `backend/src/services/ai/aiToolRegistry.js` | CRM AI | Added `searchCompanyLeads`, `getCompanyLeadDetails`, `proposeCreateCompanyLead`, `proposeUpdateCompanyLead` (with upfront allowlisted `updates` key validation), and `proposeDeleteCompanyLead` alongside existing 6 BI tools |
| `backend/src/services/ai/geminiProvider.js` | CRM AI | Updated system instruction for CRM proposals; stripped internal `__pendingConfirmation` from model history and returned it cleanly to controller |
| `backend/src/controllers/aiController.js` | CRM AI | Added `pendingConfirmation` forwarding in `createAiChatHandler`; added `createConfirmCrmHandler` and `createCancelCrmHandler` enforcing payload integrity & single-use confirmation |
| `backend/src/routes/aiRoutes.js` | CRM AI | Mounted `POST /api/ai/crm/confirm` (with `requirePermission('companyLeads')` & `aiWriteLimiter`) and `POST /api/ai/crm/cancel`, plus handler fallbacks for partial unit test controller mocks |
| `adminside/src/api.ts` | Combined | Added `confirmAiCrmAction` & `cancelAiCrmAction` (CRM AI); enabled `credentials: 'include'`, in-memory `x-salary-token` storage, `verifySalarySheetPassword`, updated `getSalarySheet`, `clearStaffSalary`, `revertStaffSalary` (Salary Hardening) |
| `adminside/src/components/ai/AutomationCenter.jsx` | CRM AI | Added interactive CRM confirmation preview card (`Confirm Create` / `Confirm Update` / `Confirm Delete` / `Cancel`), change diff table, double-submit guard, and backend status feedback |
| `backend/tests/phase1_3.ai.test.js` | Regression | Updated `TOOL_DEFINITIONS` allowlist test assertion to reflect all 6 Phase 1.3 BI tools plus the 5 Phase 1.6 CRM tools (zero direct write tools) |
| `backend/tests/phase1_5.company_leads.test.js` | Regression | Updated BI tool assertions to verify all 6 Phase 1.3 BI tools remain intact and `companyLeads`-only subadmins still get zero BI tool declarations & `403` on BI tool execution |
| `backend/index.js` | Salary Hardening | Added `'x-salary-token'` and `'X-Salary-Token'` to CORS `allowedHeaders` |
| `backend/src/routes/staffRoutes.js` | Salary Hardening | Applied `requireSalaryVerification` to `GET /salary-sheet`; preserved `salaryVerifyLimiter` & `requirePermission` on `/salary-sheet/verify` |
| `backend/src/controllers/staffController.js` | Salary Hardening | Set `HttpOnly` `salaryVerifyToken` cookie in `verifySalaryPassword`; stripped salary & bank fields in `getAllStaff` and `getStaffById` for non-payroll callers |
| `backend/tests/phase1_1.security.test.js` | Salary Hardening | Updated superadmin `/api/staff/salary-sheet` test to expect `403` without `x-salary-token` and `200` with valid `x-salary-token` |
| `adminside/src/pages/SalarySheet.jsx` | Salary Hardening | Migrated raw `fetch` calls to `verifySalarySheetPassword` & `getSalarySheet`; locks gracefully on expired/missing verification |
| `adminside/src/pages/StaffPerformance.jsx` | Salary Hardening | Migrated `PerformancePasswordGate` raw `fetch` to `verifySalarySheetPassword` |
| `adminside/src/pages/StaffDetails.jsx` | Salary Hardening | Migrated `/clear-salary` and `/revert-salary` raw `fetch` calls to `clearStaffSalary` and `revertStaffSalary` |
| `adminside/src/pages/RemovedEmployees.jsx` | Salary Hardening | Migrated `/clear-salary` and `/revert-salary` raw `fetch` calls to `clearStaffSalary` and `revertStaffSalary` |
