# Separate Cross-Seat Business Approval from Client Action Confirmation

Nod's local runtime includes a built-in `approvals` table (`src/server/trust.ts`) that pauses an uncommitted tool call until the local **Owner** confirms it. Enterprise workflows such as procurement order sign-off look superficially similar, but cross different people (**Seat** instances) running isolated local databases on separate computers and personal WeChat accounts. We keep client **Action Confirmation** strictly for single-owner technical execution safety, and implement cross-seat **Business Approval** on the platform via role-filtered MCP tools, optimistic business-state checks, and the **Tenant Inbox**.

## Considered Options

- **Reuse Nod's local `approvals` table for enterprise order sign-off**: Rejected because a paused turn on a clerk's desktop database cannot be resumed by a manager's separate desktop or WeChat client, and holding a turn lock across hours or days blocks the session.
- **Direct peer-to-peer notifications between employee clients**: Rejected because employee desktops sit behind NATs and go offline independently.

## Consequences

- Submitting an order completes immediately as a committed turn on the creator's client and records a pending item in the platform's **Tenant Inbox** for eligible `approver` **Seat** members.
- The MCP gateway enforces **Seat** role boundaries (hiding and rejecting `*_approve_*` tools for `member` seats) and returns idempotent conflict notices when another approver has already settled the item.
