# RizeWorld AI Automation — Phase 1.5 Changed Files Inventory

**Phase:** 1.5 Implementation (`COMPANY_LEADS` Navigation)  
**Date:** 2026-12-14  
**Backups Taken Before Modification:** Pre-Phase-1.5 copies of every modified source/test file saved in conversation scratch backups (`scratch/phase-1.5-backups/`). Uncommitted Phase 1.1–1.4 work remains intact.

---

## 1. Existing Files Modified in Phase 1.5

| File Path | Summary of Modification |
| :--- | :--- |
| `backend/src/services/ai/aiNavigationIntent.js` | Extended allowlist (`CLIENTS`, `COMPANY_LEADS`), added English/Hindi/Hinglish `COMPANY_LEADS` patterns, added per-target RBAC mapping (`companyLeads`) and `getAllowedNavigationTargets` |
| `backend/src/routes/aiRoutes.js` | Included `'companyLeads'` in `requirePermission(['ai', 'dashboard', 'wallet', 'clients', 'companyLeads'])` global route gate |
| `backend/src/controllers/aiController.js` | Permitted actors with valid navigation targets (`getAllowedNavigationTargets`) while blocking non-navigation BI queries (`403`) if actor lacks BI tool permissions |
| `backend/tests/phase1_4.automation.test.js` | Updated 2 strict single-key allowlist assertions to validate `CLIENTS` key/path without rejecting Phase 1.5's `COMPANY_LEADS` addition |
| `adminside/src/components/ai/automationNavigation.js` | Added `COMPANY_LEADS: '/company-leads'` to `AUTOMATION_ROUTE_ALLOWLIST`, `checkHasCompanyLeadsPermission`, and `/company-leads` route/action guards |
| `adminside/src/components/ai/AutomationCenter.jsx` | Passed `canAccessCompanyLeads` into navigation resolution and added `COMPANY_LEADS` status/quick-command support |
| `adminside/src/api.ts` | Updated `sendAiChatMessage` action target TypeScript union with `'COMPANY_LEADS'` |
| `adminside/src/App.jsx` | Added lazy `CompanyLeads` page route at `/company-leads` guarded by `canAccessCompanyLeads` inside the minimal restricted shell |

---

## 2. Files Created in Phase 1.5 Implementation

| File Path | Layer | Purpose |
| :--- | :--- | :--- |
| `backend/tests/phase1_5.company_leads.test.js` | Backend Tests | Automated unit, server RBAC, HTTP `/api/ai/chat`, and frontend guard tests covering `COMPANY_LEADS` and `CLIENTS` regression |
| `docs/phase-1.5/IMPLEMENTATION_REPORT.md` | Docs | Implementation & permission enforcement summary |
| `docs/phase-1.5/CHANGED_FILES.md` | Docs | This inventory |
| `docs/phase-1.5/TEST_REPORT.md` | Docs | Test commands, results (`28/28`), and build output (`1.57 s`) |
| `docs/phase-1.5/REMAINING_RISKS.md` | Docs | Security register & operational notes |

---

## 3. Preserved Untouched Modules

- `adminside/src/pages/CompanyLeads.jsx`, `Clients.jsx`, `ClientProjects.jsx`
- `backend/src/services/ai/aiToolRegistry.js` (6 Phase 1.3 BI tools unchanged)
- `backend/src/services/ai/geminiProvider.js`
- `backend/src/routes/companyLeadRoutes.js`, `backend/src/models/*`, `.env`, `stafSide/`, `stafSideMobile/`
