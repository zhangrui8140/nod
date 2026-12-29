# Platform Control Plane

面向企业与个体经营者的垂类数字员工商业交付与管控上下文，负责标准化岗位能力封装、多席位租户授权、外部业务凭证托管与用量核算。

## Actors & Tenancy

**Operator**:
负责沉淀行业作业规程、编排业务工具集并发布 **Digital Employee** 的平台内部运营与研发人员。
_Avoid_: Creator, third-party developer, DIY builder, 野生开发者

**Tenant**:
签约付费并共享同一套业务数据与账单边界的客户组织；个体经营者独立订阅时亦对应单席位 **Tenant**。
_Avoid_: Customer, client, company account, 客户账号

**Seat**:
归属于某一 **Tenant** 的具名成员席位，具备组织内岗位角色，并与单个客户端 **Owner** 一一绑定。
_Avoid_: User, sub-account, login, 子账号

## Supply & Commercial

**Digital Employee**:
由 **Operator** 面向特定垂直业务岗位（如供应链采购单据协同）封装并版本化发布的标准化数字员工产品，包含保密的岗位规程、模型能力要求、业务工具集与默认 **Workbench**。
_Avoid_: Bot, prompt template, custom GPT, 智能体模板

**Subscription**:
授予某 **Tenant** 在有效期内使用指定 **Digital Employee** 并分配给旗下 **Seat** 的商业许可合约。
_Avoid_: Order, license row, plan, 购买记录

**Activation Code**:
由 **Operator** 签发的预置 **Subscription** 套餐与席位额度的商业开通凭证，供客户自助创建 **Tenant** 或激活新 **Seat**。
_Avoid_: Promo coupon, invite token, 优惠券

**Quota Pool**:
**Tenant** 在单个计费周期内可消耗的模型推理与主会话协调总额度，覆盖旗下所有 **Seat** 对 **Digital Employee** 与客户端 **Coordinator** 的调用。
_Avoid_: Credits, wallet balance, 点数余额

**Grace Buffer**:
当 **Tenant** 的 **Quota Pool** 触达上限时，允许已在执行中的当轮任务完整收尾的小额透支保护裕度。
_Avoid_: Hard cutoff, unlimited overdraft, 硬熔断

**Connector Contract**:
**Digital Employee** 声明的外部业务数据源接入规范；未配置 **Tenant Connector** 时默认回退至平台内置的标准多租户业务台账。
_Avoid_: Hardcoded endpoint, plugin template, 硬编码接口

**Tenant Connector**:
**Tenant** 依照 **Connector Contract** 授权托管于平台的自有外部业务系统身份凭证，使 **Digital Employee** 在履约时访问该 **Tenant** 专属的业务数据源。
_Avoid_: MCP secret, plugin key, API config, 插件密钥

**Tenant Policy Profile**:
**Tenant** 管理员针对已订阅的 **Digital Employee** 配置的结构化业务规则参数（如审批金额阈值与合格供应商名录），在不暴露底层指令的前提下定制企业履约标准。
_Avoid_: Custom prompt, tenant RAG, 自定义提示词

**Outcome Ledger**:
按 **Tenant** 归集的业务价值成果账本，记录 **Digital Employee** 实际完成的单据流转、合规拦截与协同次数，用于商业价值证明与续费归因。
_Avoid_: Token log, raw API usage, 接口调用日志

## Collaboration & Governance

**Business Approval**:
同一 **Tenant** 内具备审批角色的 **Seat** 对其他成员提交的业务单据作出的正式准驳决定；严格区别于客户端侧单人技术动作层面的 **Action Confirmation**。
_Avoid_: Tool confirmation, trust prompt, 工具执行确认

**Tenant Inbox**:
平台为 **Tenant** 旗下指定 **Seat** 归集的跨席位业务待办与审批提醒队列，供对应客户端获取并触达主理人。
_Avoid_: P2P webhook, direct client push, 客户端点对点推送
