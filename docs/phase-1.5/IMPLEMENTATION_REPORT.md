# RizeWorld AI Automation — Phase 1.5 Implementation Report

**Phase:** 1.5 — Controlled Multi-Module AI Navigation (`COMPANY_LEADS`)  
**Date:** 2026-12-14  
**Goal Achieved:** Admin Login → Automation Center (`/automation`) → Admin types `"Leads"` / `"Open Company Leads"` / `"Mujhe leads dikhao"` → Existing Company Leads CRM (`/company-leads`) opens automatically, while preserving existing `CLIENTS` navigation without regression.

---

## 1. Backend Changes (`backend/`)

### 1.1 Allowlisted Navigation Intent (`src/services/ai/aiNavigationIntent.js`)
- Extended `ALLOWED_NAVIGATION_TARGETS` to strictly allow ONLY:
  - `CLIENTS` -> requires `'clients'` permission (`superadmin` / `'all'` also allowed)
  - `COMPANY_LEADS` -> requires `'companyLeads'` permission (`superadmin` / `'all'` also allowed)
- Added English, Hindi, and Hinglish `COMPANY_LEADS` patterns matching:
  - `Leads`, `Lead`, `Open Leads`, `Show Leads`, `Company Leads`, `Open Company Leads`, `Show Company Leads`, `CRM`, `Open CRM`
  - `Mujhe leads dikhao`, `Leads page kholo`, `Company Leads open karo`, `Company Leads kholo`, `CRM kholo`
  - Devanagari Hindi (`लीड्स दिखाओ`, `कंपनी लीड्स खोलो`, `सीआरएम खोलो`)
- Preserved strict negative filters (`WRITE_VERB_RE`, `BI_ANALYTICAL_RE`) so lead mutations (`Create lead`, `Delete lead`, `Edit lead`) and metric queries never trigger navigation.
- Updated `resolveSafeNavigationAction(actionOrTarget, actor)` to check target allowlist first (`400` on unknown target/arbitrary URL) and server-side target permission second (`403` when missing `'companyLeads'` or `'clients'`).

### 1.2 Global AI Endpoint Gate & Controller (`src/routes/aiRoutes.js`, `src/controllers/aiController.js`)
- Updated `aiRoutes.js` global route gate from `requirePermission(['ai', 'dashboard', 'wallet', 'clients'])` to `requirePermission(['ai', 'dashboard', 'wallet', 'clients', 'companyLeads'])` so a sub-admin holding **only** `'companyLeads'` permission can reach `POST /api/ai/chat`.
- Updated `aiController.js`:
  - Computes both `allowedDeclarations` (6 BI tools) and `allowedNavTargets` (`getAllowedNavigationTargets(actor)`).
  - Evaluates `detectNavigationIntent` + `resolveSafeNavigationAction` first (separate from Phase 1.3 BI tools).
  - If a `companyLeads`-only sub-admin sends a non-navigation BI metric question (`allowedDeclarations.length === 0`), returns `403` cleanly without granting BI permissions or invoking Gemini BI tools.
  - Kept all 6 Phase 1.3 BI tools in `aiToolRegistry.js` untouched and individually permission-checked.

---

## 2. Frontend Changes (`adminside/`)

- **Fixed Allowlist & Route Guards (`src/components/ai/automationNavigation.js`):**
  - Extended `AUTOMATION_ROUTE_ALLOWLIST` to `{ CLIENTS: '/clients', COMPANY_LEADS: '/company-leads' }`.
  - Added `checkHasCompanyLeadsPermission(role, permissions)`.
  - Updated `isPathAllowedInAutomationMode` and `resolveNavigationTargetRoute` to verify authentication (`isLoggedIn && adminToken`), permission (`clients` or `companyLeads`), and exact route allowlist before navigating.
- **Automation Center (`src/components/ai/AutomationCenter.jsx`):**
  - Added `'Open Company Leads'` & `'Mujhe leads dikhao'` starter commands and localized `COMPANY_LEADS` navigation badge/status handling. Preserved existing clean layout, read-only badge, and BI query support.
- **API Client Typing (`src/api.ts`):**
  - Extended `sendAiChatMessage` action target union to `'CLIENTS' | 'COMPANY_LEADS'`.
- **Restricted Routing Shell (`src/App.jsx`):**
  - Mounted existing `adminside/src/pages/CompanyLeads.jsx` at `/company-leads` inside the minimal restricted shell (`Automation Center` back button + `Logout`, no Sidebar, no Header), guarded strictly by `canAccessCompanyLeads`.
  - Direct URL access, refresh, or back navigation to `/company-leads` without `'companyLeads'` permission immediately redirects to `/automation`.
  - Legacy modules (`Overview` `/`, `Wallet` `/wallet`, `SalarySheet` `/salary-sheet`, `Staff*` `/staff*`, `Costs` `/costs`, `Tracking` `/tracking*`, `AdminUsers` `/admin-users`, `Settings` `/settings`) remain blocked and redirect to `/automation`.

---

## 3. Existing CRM Preservation (`CompanyLeads.jsx` & `companyLeadRoutes.js`)

- `adminside/src/pages/CompanyLeads.jsx` was **not modified** (search, filters, lead ID generation, CRUD modals, and `api.ts` requests preserved verbatim).
- `backend/src/routes/companyLeadRoutes.js` continues enforcing `protect, requirePermission('companyLeads')` on all `/api/company-leads*` endpoints, and `GET /api/staff` already permits `'companyLeads'` for staff assignee dropdowns.
- No AI-driven lead write/create/edit/delete operations were added.
