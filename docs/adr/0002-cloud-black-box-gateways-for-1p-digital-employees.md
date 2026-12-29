# Keep Digital Employee Prompts, Skills, and Connector Secrets Behind Cloud Gateways

Upstream Nod expects each user to bring their own model keys and store tool credentials locally, which creates severe setup friction for business buyers and exposes commercial domain IP if prompts or SOPs sync to the client. For platform-subscribed **Digital Employee** instances, we keep confidential system prompts, SOP skills, upstream model keys, and **Tenant Connector** credentials exclusively on the platform server, injecting them server-side through the platform LLM and MCP black-box gateways.

## Considered Options

- **Sync encrypted prompts and credentials to the local client**: Rejected because any secret decrypted inside a user-controlled desktop process can be extracted, and subscription expiry or SOP hotfixes could not be enforced reliably.
- **Expose a self-serve bot builder on the platform**: Rejected because SMB buyers pay for accountable role outcomes rather than authoring prompts and workflows themselves.

## Consequences

- Clients store only public assistant metadata, **Workbench** templates, and a revocable **Seat** session token; expired **Subscription** states immediately return `403` at both gateways while keeping local history readable.
- All **Coordinator** routing, classification, and multimodal requests for platform-only clients must also route through the platform LLM gateway and draw from the **Tenant** **Quota Pool**.
