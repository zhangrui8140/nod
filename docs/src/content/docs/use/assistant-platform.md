---
title: Assistant Platform
description: Subscribe to managed domain assistants hosted on the Nod Assistant Platform, keeping prompts, skills, and upstream credentials on the server.
sidebar:
  order: 20
---

The **Nod Assistant Platform** lets operators publish pre-configured domain assistants and grant License-based subscriptions to customer accounts. Customers sign in from the Nod client and interact with their subscribed assistants right away without bringing their own model API keys.

## How it works

1. **Platform cloud (`platform/`)** stores encrypted assistant definitions:
   - Confidential `system_prompt` and `SKILL.md` domain SOP bundles.
   - Managed upstream LLM routes and API keys.
   - Bound business MCP servers, credentials, and allowed-tool whitelists.
   - Public metadata: name, avatar, job summary, greeting, quick actions, and an optional default interactive HTML workbench panel.
2. **Client sync** registers subscribed assistants as managed bots in Nod's sidebar (`source: platform`).
   - Managed bots support `@BotName` delegation from the main `Nod` chat.
   - Local editing of instructions, model selection, and removal are disabled.
   - When a subscription is suspended or expired, the bot stays visible in the sidebar so historical messages and artifacts remain readable, while new messages and gateway calls return HTTP `403`.
3. **Physical cloud black-box gateways**:
   - The LLM gateway (`/api/v1/gateway/openai/v1/chat/completions`) validates the subscription and monthly token quota, dynamically injects confidential prompts and `SKILL.md` procedures server-side, and forwards using the platform-held API key.
   - The MCP gateway (`/api/v1/mcp/:subscriptionId`) enforces subscription status and tool whitelists, injects upstream credentials and tenant headers (`X-Nod-Customer-Id`), and scrubs upstream secrets from responses.
4. **Interactive workbench panels (`nod:panel-action`)**:
   - Right-side HTML workbench panels continue to render inside Nod's double-sandboxed `srcdoc` iframe without `allow-same-origin` and behind `default-src 'none'`.
   - When scripts are enabled, `window.nodPanel.dispatch({ action, title, mode, params })` posts a schema-validated action to the host UI.
   - `mode: "query"` sends a compact structured message to the bot's chat; `mode: "submit"` shows a host confirmation bar outside the sandbox before sending, keeping owner authority explicit.

## Run locally

```sh
pnpm run platform:build
pnpm run platform:dev
```

By default the platform listens on `http://127.0.0.1:4410` and seeds:

- Admin console: `admin@nod-platform.local` / `Admin123456!`
- Demo customer: `demo@customer.local` / `Demo123456!`
- Sample subscribed assistant: **采购单据助手** (`procurement-desk`) backed by the multi-tenant procurement MCP server at `/demo-mcp/procurement`.

In the Nod client, choose **Sign in with Assistant Platform** during onboarding or click **助手平台** in the sidebar footer, enter the platform URL and customer credentials, and your subscribed assistants sync automatically.
