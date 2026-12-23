# RizeWorld AI Automation — Phase 1.4 Remaining Risks

**Phase:** 1.4 — AI-First Automation Center & Client Navigation Workflow  
**Date:** 2026-12-14

---

## 1. Phase 1.4 Operational & Security Notes

| ID | Description | Status | Notes / Recommendation |
| :--- | :--- | :--- | :--- |
| **AUTO-01** | **Frontend Permission Cache in `localStorage` (`adminRole`, `adminPermissions`)** | Expected Frontend UX Boundary | Frontend route guards read `adminRole`/`adminPermissions` from `localStorage` for instant UI gating, while every actual API/data request (`/api/clients`, `/api/old-clients`, `/api/ai/chat`) re-verifies fresh DB-backed permissions via `protect` + `requirePermission` on the server. |
| **AUTO-02** | **Only `CLIENTS` Navigation Target Active** | Intentional (Phase 1.4 Scope) | All other navigation targets and admin routes (`/dashboard`, `/wallet`, `/salary-sheet`, `/staff`, etc.) are blocked cleanly and redirect to `/automation` until future phases selectively enable them. |
| **AUTO-03** | **Manual Live Browser Smoke Check Not Executed** | Environment Boundary | Backend API (`25/25`), Vite production build (`1.59 s`), and ESM route/guard unit checks ran successfully; interactive manual login -> `"Client"` -> `/clients` DOM smoke test should be checked once running dev/staging servers. |

---

## 2. Carried-Forward Security & Operations Register

All prior open risks from Phases 1.1–1.3 remain tracked cleanly:

| ID | Summary | Status |
| :--- | :--- | :--- |
| **SEC-01** | Socket.IO room registration lacks verified JWT handshake authentication. | **OPEN** |
| **SEC-02** | Secondary `requireSalaryVerification` enforcement across all salary-sheet consumers. | **OPEN** |
| **SEC-03** | Strip client financial fields for ordinary staff on `GET /api/clients`. | **OPEN** |
| **SEC-04** | Self-only target ID enforcement on staff clock-in / clock-out endpoints. | **OPEN** |
| **SEC-05** | RBAC route audit for notifications, blogs, masterpool, counselors, and reportees. | **OPEN** |
| **SEC-06** | Single-instance in-memory rate limits and caches (no Redis yet). | **OPEN** |
| **SEC-07** | Staff-side & mobile runtime E2E verification incomplete (`stafSide/node_modules` absent). | **OPEN** |
| **SEC-08** | Some legacy `adminside` pages (including `Clients.jsx`) still use `fetch` wrapped by `main.jsx` interceptor rather than `api.ts`. | **OPEN** |
| **FIN-01** | Standalone MongoDB topology relies on compensating rollback instead of ACID multi-doc sessions. | **OPEN** |
| **AI-01..05** | Untrusted DB text hygiene, in-memory AI limiter, `@google/generative-ai@0.24.1`, live Gemini key smoke test, no writes/voice. | **OPEN / BY DESIGN** |
