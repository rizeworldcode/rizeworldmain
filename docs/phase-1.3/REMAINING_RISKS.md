# RizeWorld AI Automation — Phase 1.3 Remaining Risks

**Phase:** 1.3 — Gemini Integration & Read-Only Business Intelligence  
**Date:** 2026-12-14

---

## 1. Phase 1.3 Specific Operational & AI Risks

| ID | Risk / Limitation | Status | Impact & Mitigation |
| :--- | :--- | :--- | :--- |
| **AI-01** | **Prompt Injection via Untrusted DB Strings** | Mitigated / Residual | Client names and transaction descriptions are cleaned of control characters and bounded in length (`<= 60`–`100` chars), and the system prompt treats DB content as untrusted data. Because zero write tools exist and PII is stripped, injected text cannot trigger mutations or expose secrets, though it could still influence summary phrasing. |
| **AI-02** | **In-Memory AI Rate Limiter (`createRateLimiter`)** | Open (Single-Instance) | `aiChatLimiter` stores per-user counts in Node process memory. Acceptable for single-instance deployment; multi-instance scaling will require a Redis-backed limiter (`SEC-06`). |
| **AI-03** | **Legacy `@google/generative-ai` SDK Branch** | Tracked | Currently installed SDK is `@google/generative-ai@0.24.1` (functioning cleanly). When upgrading dependencies in an online environment in a future maintenance window, consider evaluating migration to `@google/genai`. |
| **AI-04** | **Live Gemini Quota / Network Latency Not Exercised Automated** | Environment Note | Per Phase 1.3 rules, all automated tests run offline with a mocked provider. Production verification with a real `GEMINI_API_KEY` (and selected `GEMINI_MODEL`) should be smoke-tested manually once configured in `.env`. |
| **AI-05** | **Write Actions, Salary Queries & Voice Excluded** | Intentional (By Design) | No write operations, no staff salary sheet queries, and no voice input/output are active in Phase 1.3. Introducing confirmation-gated writes or salary BI requires fixing `SEC-02` and explicit approval for Phase 1.4+. |

---

## 2. Carried-Forward Phase 1.1 / 1.2 Open Register

All open items from Phases 1.1 and 1.2 remain `OPEN` and unchanged in status:

| ID | Summary | Status |
| :--- | :--- | :--- |
| **SEC-01** | Socket.IO room registration lacks verified JWT handshake authentication. | **OPEN** |
| **SEC-02** | `GET /api/staff/salary-sheet` secondary salary verification enforcement across consumers. | **OPEN** |
| **SEC-03** | Ordinary staff may receive client financial fields on `GET /api/clients`. (AI tools do not expose this to staff, and `Client` financial PII is stripped.) | **OPEN** |
| **SEC-04** | Clock-in / clock-out lacks strict self-only target ID enforcement. | **OPEN** |
| **SEC-05** | Route RBAC audit needed for notifications, blogs, masterpool, counselors, and reportees. | **OPEN** |
| **SEC-06** | In-memory rate limiting and caches are single-instance only (no Redis yet). | **OPEN** |
| **SEC-07** | `stafSide` / `stafSideMobile` runtime E2E verification incomplete (`stafSide/node_modules` absent locally). | **OPEN** |
| **SEC-08** | Some `adminside` pages still use raw `fetch` instead of `api.ts`. (New Phase 1.3 `AdminAiChat` uses `api.ts` cleanly.) | **OPEN** |
| **FIN-01** | Standalone MongoDB fallback relies on compensating rollback rather than multi-document ACID sessions. | **OPEN** |
