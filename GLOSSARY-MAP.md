# Glossary Map

## Contexts

- [Platform Control Plane](./platform/GLOSSARY.md): 管理 **Operator** 发布的 **Digital Employee**、**Tenant** 与 **Seat** 订阅授权、**Tenant Connector** 凭证托管及 **Quota Pool** 额度账本。
- [Client Runtime](./GLOSSARY.md): 承载单个 **Owner** 的桌面与随身渠道会话、**Managed Assistant** 受管实例、**Workbench** 交互面板及 **Action Confirmation** 安全门禁。

## Relationships

- **Platform Control Plane → Client Runtime**: 依据 **Seat** 获配的 **Subscription**，将已发布的 **Digital Employee** 同步为客户端内的 **Managed Assistant** 与配套 **Workbench**。
- **Client Runtime → Platform Control Plane**: 以 **Seat** 身份发起推理与业务工具请求，由平台侧黑盒注入岗位作业规程与 **Tenant Connector** 凭证，并扣减所属 **Tenant** 的 **Quota Pool**。
- **Platform Control Plane ↔ Client Runtime**: 通过 `1 Seat = 1 Owner` 映射连接两端，使同一 **Tenant** 下的多名成员共享企业业务台账，同时各自隔离本地记忆、密码库与 **Owner Remote Channel**。
