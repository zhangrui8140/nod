# Map Multi-Seat Platform Tenants to Single-Owner Clients One-to-One

Enterprise customers need multiple employees (such as a procurement clerk and an approving manager) to collaborate on shared business ledgers, whereas Nod's client runtime enforces a strict single-owner model (`One thread per Owner`) for local memory, Vault secrets, and personal WeChat pairing. We model tenancy on the platform as **Tenant** → **Seat**, bind each **Seat** 1:1 to a single client **Owner**, and inject both tenant and seat identity (plus role) at the platform gateways.

## Considered Options

- **Single shared account across multiple client machines**: Rejected because sharing one login across employees collides on personal WeChat QR sessions, mixes private local memories, and prevents separating order creators from approvers.
- **Turn Nod client into a multi-user shared server**: Rejected because rewriting every owner-scoped local table, Vault grant, and desktop capability violates core safety invariants for little gain.

## Consequences

- Business ledgers and **Quota Pool** accounting aggregate at the **Tenant** boundary, while local chat transcripts, files, and **Owner Remote Channel** stay isolated per **Owner** device.
- Cross-person workflows (such as **Business Approval**) coordinate through the platform's **Tenant Inbox** rather than client-to-client connections.
