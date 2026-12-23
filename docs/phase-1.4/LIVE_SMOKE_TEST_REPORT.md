# RizeWorld Phase 1.4 — Live Browser Smoke Test Report

**Phase:** 1.4 — AI-First Automation Center & Client Management Navigation  
**Date:** 2026-12-14  
**Application Code Changes Made:** None (`0` source files modified)

---

## 1. Environment & Server Startup Observed

- **Smoke Backend Harness (Isolated, Zero Production DB Writes):**
  - Started `scratch/smoke-server.js` on `http://127.0.0.1:45000` mounting the real Express routes, JWT/RBAC middleware, `aiNavigationIntent`, `aiController`, `aiToolRegistry`, and `adminValidation` against in-memory fixtures.
  - Observed log: `[Smoke Backend] Listening on http://127.0.0.1:45000 (isolated fixtures, zero prod DB writes)`
  - *Note on real `backend/index.js`:* Live startup against `.env` `MONGO_URI` was intentionally avoided because `backend/src/utils/cronJobs.js` schedules `checkAndTransferCompletedClients()` and `checkAndSendLeadFollowUpNotifications()` 10 seconds after DB connection, and no test admin/subadmin credentials were available for production data.
- **Admin Frontend Dev Server (`adminside/`):**
  - Observed port `5173` already occupied on host; started Vite dev server cleanly on `http://localhost:5179/` (`VITE v8.0.16 ready in 168 ms`).
- **Browser Automation Blocker (`chrome_devtools` MCP):**
  - The browser subagent attempted to attach to Google Chrome via `list_pages` and failed immediately with:
    `Could not connect to Chrome. Check if Chrome is running and remote debugging is enabled by going to chrome://inspect/#remote-debugging.`
    `Cause: Could not find DevToolsActivePort for chrome at C:\Users\Admin\AppData\Local\Google\Chrome\User Data\DevToolsActivePort`
  - Chrome remote debugging was not enabled on the host browser, and user chose to record Tests 1–6 as `BLOCKED` and shut down the local test servers (`task-850`, `task-851`).

---

## 2. Live Browser Smoke Test Results (Tests 1–6)

| Test | Scenario | Status | Actual Result | Screenshot | Error / Blocker Details | Required Fix / Unblock Action |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Test 1 — Authentication** | Start backend & frontend, open admin login, login as authorized test admin, verify redirect to `/automation` | **BLOCKED** | Backend & Vite dev servers started cleanly, but browser could not open `http://localhost:5179/` | None | `DevToolsActivePort` missing at `C:\Users\Admin\AppData\Local\Google\Chrome\User Data\DevToolsActivePort` | Enable Chrome remote debugging at `chrome://inspect/#remote-debugging` (or run an interactive browser session manually against local/staging servers) |
| **Test 2 — Automation Center** | Verify AI Automation Center renders, Sidebar/Header/Dashboard hidden, chat input & send work | **BLOCKED** | Could not execute in browser DOM | None | Blocked by Chrome DevTools connection failure above | Re-run after enabling Chrome remote debugging |
| **Test 3 — AI Navigation** | Send `Client`, verify `NAVIGATE / CLIENTS`, verify `/clients` opens automatically | **BLOCKED** | Backend contract passed in Phase 1.4 offline suite (`tests/phase1_4.automation.test.js`), live Chrome UI check not executed | None | Blocked by Chrome DevTools connection failure above | Re-run after enabling Chrome remote debugging |
| **Test 4 — Existing Client Workflow** | Verify client list loads, test search/filters, open `/clients/:id`, return to `/clients` | **BLOCKED** | Not executed in live browser (`Clients.jsx` also gates list view behind `PasswordGate` requiring `SALARY_SHEET_PASSWORD`) | None | Blocked by Chrome DevTools connection failure above | Re-run with Chrome remote debugging + `PasswordGate` password (`SmokeGatePassword#2026` in isolated harness or staging gate password) |
| **Test 5 — Security** | Restricted subadmin blocked from `/clients`, direct unauthorized routes redirect, refresh & browser back safe, logout blocks protected routes | **BLOCKED** | Route guards and server `403` passed in Phase 1.4 offline suite; live Chrome reload/back-button verification not executed | None | Blocked by Chrome DevTools connection failure above | Re-run live browser reload/back/history verification once Chrome remote debugging is active |
| **Test 6 — Regression** | Verify Phase 1.3 read-only AI tools work live, client workflow unchanged, zero production writes | **BLOCKED** | `25/25` offline unit/HTTP tests & Vite build passed prior to this run; live Chrome verification not executed | None | Blocked by Chrome DevTools connection failure above | Re-run live browser regression once Chrome remote debugging is active |

---

## 3. Recommended Unblock Checklist for Live Browser Verification

1. Open Google Chrome on the host machine and enable remote debugging at `chrome://inspect/#remote-debugging` (confirm `DevToolsActivePort` exists in the Chrome profile directory).
2. Ensure an isolated non-production test database or smoke-test backend harness is used (so startup `initCronJobs()` in `backend/index.js` cannot modify production client/notification records), and confirm port `5173` / chosen Vite port matches CORS origins.
3. Re-run Tests 1–6 in Chrome for interactive DOM verification, `PasswordGate` unlock on `/clients`, search/filter behavior, `/clients/:id` navigation, F5 refresh, and browser Back button checks.
