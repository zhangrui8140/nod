# Default Platform Sign-Ins to Containerless Platform Lite Mode on Desktop

Upstream Nod's local desktop setup provisions a Linux VM / WSL 2 environment (~20 GB disk and administrator reboot on Windows) to run containerized bash and browser workloads, even though PostgreSQL and the Node runtime already run natively on the host. When an **Owner** signs in via a platform **Seat**, we default the desktop client to **Platform Lite Mode**: skipping mandatory WSL 2 / Docker setup and providing bounded native host parsing and export for office documents (`XLSX`, `CSV`, `PDF`, `DOCX`).

## Consequences

- First-launch time for Windows business users drops from a multi-gigabyte VM installation with reboot to immediate startup.
- Arbitrary Linux shell execution and containerized headless browsing remain disabled in **Platform Lite Mode** unless the **Owner** explicitly opts into full local computer setup; structured document workflows must run through audited native host tools and cloud MCP tools.
