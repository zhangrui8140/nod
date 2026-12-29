---
title: Assistant Platform
description: Subscribe to managed domain assistants hosted on the Nod Assistant Platform, keeping prompts, skills, and upstream credentials on the server.
sidebar:
  order: 20
---

The **Nod Assistant Platform** lets operators publish pre-configured domain assistants and grant License-based subscriptions to customer accounts. Customers sign in from the Nod client and interact with their subscribed assistants right away without bringing their own model API keys.

## How it works

```mermaid
flowchart LR
  you["Nod app & WeChat"]:::accent --> llm["Platform LLM gateway"]:::go
  llm --> mcp["Platform MCP gateway"]:::go
  mcp --> policy["Tenant policy & connector"]:::go
  mcp --> ledger["Outcome ledger & inbox"]:::muted
  llm --> panel["Sandbox workbench"]:::muted
```

1. **Multi-seat tenancy (`Tenant` → `Seat`) and `Activation Code` onboarding**:
   - Customers redeem an `Activation Code` (seeded demo code: `NOD-DEMO-2027`) to create a `Tenant` workspace and become its `admin` `Seat`, or redeem a tenant invite code to join as `admin`, `approver`, or `member`.
   - Every `Seat` binds 1:1 to a single client `Owner` so local memory, Vault, and personal WeChat sessions stay isolated while all active `Seat`s in the same `Tenant` share the subscribed assistants and business ledger.
   - Revoking a `Seat` or switching accounts on the same machine clears platform credentials and forcibly archives the previous `Seat`'s managed assistant sessions and cached workbench artifacts.
2. **Platform cloud (`platform/`)** stores encrypted assistant definitions:
   - Confidential `system_prompt` and `SKILL.md` domain SOP bundles.
   - Managed upstream LLM routes, API keys, and multimodal capability flags (`supportsVision`).
   - Bound business MCP servers, credentials, and allowed-tool whitelists.
   - Public metadata: name, avatar, job summary, greeting, quick actions, and an optional default interactive HTML workbench panel.
3. **Client sync** registers subscribed assistants as managed bots in Nod's sidebar (`source: platform`).
   - Managed bots support `@BotName` delegation from the main `Nod` chat.
   - WeChat can bind directly to an active subscribed assistant in **Manage WeChat** (or with `/switch` in WeChat), sharing the same conversation history as that assistant's desktop tab.
   - A lightweight heartbeat (`/api/v1/me/heartbeat`) detects new assistant versions, subscription status changes, and revoked seats, syncing updates silently in the background.
   - Local editing of instructions, model selection, and removal are disabled.
   - When a subscription is suspended or expired for the same `Seat`, the bot stays visible in the sidebar so historical messages and artifacts remain readable, while new messages and gateway calls return HTTP `403`.
4. **Physical cloud black-box gateways**:
   - The LLM gateway (`/api/v1/gateway/openai/v1/chat/completions`) enforces active subscriptions and the `Tenant` monthly `Quota Pool` for **both** managed assistants and the `Coordinator` model, injects confidential server-side `Tenant Policy Profile` rules, emits `X-Nod-Quota-Status` (`ok`, `warning_80`, `grace_buffer`) and `X-Nod-Assistant-Version` headers, parses exact SSE streaming token usage, and allows a **5% `Grace Buffer`** so in-flight tool-call turns can finish cleanly.
   - The MCP gateway (`/api/v1/mcp/:subscriptionId`) enforces seat status, tenant status, subscription status, tool whitelists, and **per-role tool permissions** (`roleAllowedTools`, hiding and blocking `procurement_approve_order` for `member` seats), injects upstream credentials and tenant/seat identity headers (`X-Nod-Tenant-Id`, `X-Nod-Seat-Id`, `X-Nod-Seat-Role`, URL-encoded `X-Nod-Seat-Name`, base64url `X-Nod-Tenant-Policy`), and scrubs upstream secrets from responses.
5. **Cross-seat `Business Approval`, `Tenant Connector`, `Tenant Policy Profile`, `Tenant Inbox`, and `Outcome Ledger`**:
   - **Role-isolated `Business Approval`**: `member` seats can create and inspect purchase orders and render read-only workbenches, while `approver` and `admin` seats can approve or reject them. Double approvals return an optimistic conflict notice naming the prior approver instead of mutating or double-counting.
   - **`Tenant Policy Profile`**: Tenant admins configure structured governance rules (budget-source approval threshold, approved supplier whitelist enforcement, and extra compliance notes) via `/api/v1/tenant/policies`. Both the LLM gateway and the procurement MCP enforce these rules without exposing raw prompts.
   - **`Connector Contract` & `Tenant Connector`**: Assistants declare a `Connector Contract` (`builtin_fallback` or `tenant_required`). Tenant admins can bind encrypted external ERP/SCM credentials via `/api/v1/tenant/connectors`; upstream `401`/`403` errors mark the connector `auth_required` and return a scrubbed JSON-RPC error, while deleting a connector falls back to the platform's built-in multi-tenant ledger.
   - **`Tenant Inbox` & offline WeChat coalescing**: Creating an order emits a pending `Tenant Inbox` item for `approver`/`admin` seats (and approving/rejecting resolves it). Clients pull new items via `/api/v1/me/inbox` during heartbeat checks and acknowledge them via `/api/v1/me/inbox/ack`. When an earlier `Tenant Inbox` nudge is still `pending` in `channel_outbox` (for example while a WeChat thread awaits a reply context token), newer nudges supersede it into one combined digest message (`coalesced_digest`).
   - **`Outcome Ledger`**: Business MCP responses emit structured `_nodMeta` events that the MCP gateway strips before returning to clients and records in `platform_outcome_ledger` (orders created, approved, rejected, compliance blocks, active collaborating seats), surfaced in `/api/v1/me/outcomes` and `/api/v1/admin/outcomes` ahead of raw token counts.
6. **Assistant Store & local-computer capabilities**:
   - The platform catalog declares structured capabilities (`local_files`, `office_docs`, `computer_use`, `chrome_browser`, `cloud_mcp`) on every published agent assistant.
   - `seedPlatformDefaults` ships five ready-to-use agents: **本地文件与表格管家** (`local-office-steward`), **本地桌面软件操控助手** (`desktop-app-operator`), **Chrome 网页采集与填单助手** (`chrome-web-operator`), **财务票据核对与台账助手** (`finance-invoice-auditor`), and **采购单据助手** (`procurement-desk`).
   - Authenticated clients browse `GET /api/v1/me/store` inside the **Assistant Platform → Assistant Store** dialog and self-serve subscribe or pause via `POST /api/v1/me/subscriptions` and `POST /api/v1/me/subscriptions/:subscriptionId/unsubscribe`.
   - Pure local-computer assistants (`mcpToolsCount === 0`) sync into the sidebar without registering an empty cloud MCP endpoint. All local file, desktop app (`computer`), and personal Chrome actions execute exclusively in the **Nod Desktop app** under Nod's native `trust.check` confirmation gate.
7. **Interactive workbench panels (`nod:panel-action`)**:
   - Right-side HTML workbench panels continue to render inside Nod's double-sandboxed `srcdoc` iframe without `allow-same-origin` and behind `default-src 'none'`.
   - When scripts are enabled, `window.nodPanel.dispatch({ action, title, mode, params })` posts a schema-validated action to the host UI.
   - `mode: "query"` sends a compact structured message to the bot's chat; `mode: "submit"` shows a host confirmation bar outside the sandbox before sending, keeping owner authority explicit.
   - Messaging channels automatically skip HTML workbench artifacts during outbound delivery so mobile chats receive clean text summaries rather than raw `.html` files.

## Desktop `Platform Lite Mode` and native office documents

When signed in to the Assistant Platform on desktop, Nod defaults to **Platform Lite Mode** so business users can start immediately without installing WSL 2 or Docker:

- **Primary platform onboarding**: Onboarding prioritizes **Sign in with Assistant Platform** and **Redeem Activation or Invite Code** at the top of the model step, folding BYOK providers under **Use your own AI provider or API key**.
- **Containerless desktop startup**: On Windows, active platform sessions (`/api/platform` returning `connected: true`) skip automatic WSL 2 installation and modal WSL setup reminders, and the web shell hides the missing-container notice banner. Owners can still opt into full local computer/browser setup manually via Settings or the WSL installer action.
- **Native host office document tools** (bounded, containerless, no Docker required):
  - `files` `read` parses local `.xlsx`/`.xls`/`.ods`, `.csv`/`.tsv` (when `sheet` or `maxRows` is passed), `.pdf`, and `.docx` files up to 16 MB using pure-JS libraries (`@e965/xlsx`, `pdfjs-dist`, `mammoth`) while enforcing `Owner` directory boundaries, `local_keep_out`, secret-file blocking, and TOCTOU version checks.
  - `files` `write_spreadsheet` generates `.xlsx` or `.csv` files up to 10 MB natively (refusing overwrites unless requested, moving replaced versions to Trash, and rejecting non-spreadsheet extensions).
  - `share_file` accepts `name` plus structured `sheets` (`.xlsx`/`.csv`) or `content` (`.html`/`.md`/`.json`/`.txt`) to deliver generated files directly to Artifacts and channels without a container workspace.
  - Incoming Chat and WeChat office attachments (up to 4 per message, 16 MB each) are parsed natively on the host and passed to the assistant as untrusted attachment data.

## Run locally

```sh
pnpm run platform:build
pnpm run platform:dev
```

By default the platform listens on `http://127.0.0.1:4410` and seeds:

- Admin console: `admin@nod-platform.local` / `Admin123456!`
- Demo customer: `demo@customer.local` / `Demo123456!`
- Sample subscribed assistant: **采购单据助手** (`procurement-desk`) backed by the multi-tenant procurement MCP server at `/demo-mcp/procurement`.

In the Nod client, choose **Sign in with Assistant Platform** during onboarding or select **Assistant Platform** (**助手平台**) in the sidebar footer, enter the platform URL and customer credentials, and your subscribed assistants sync automatically.

## Related resources

- [Bots](/use/bots/)
- [Telegram, WhatsApp and WeChat](/use/channels/)
- [Local files](/connect/local-files/)
- [Approvals](/trust/approvals/)
