# Client Runtime

归属单个自然人主理人的本地与随身执行上下文，负责协调对话、呈现交互式业务工作台、读写本地办公文件、连接个人随身消息渠道并执行动作安全确认。

## Identity & Runtime Modes

**Owner**:
单个客户端实例的唯一自然人主理人，与平台侧单个 **Seat** 一一对应，独占本地会话历史、个人记忆、密码库与 **Owner Remote Channel**。
_Avoid_: User, customer, tenant, 登录用户

**Platform Lite Mode**:
**Owner** 使用平台 **Seat** 登录桌面端时默认启用的免虚拟化运行形态，无需部署本地容器即可运行受管对话、云端业务工具、**Workbench** 与受控本地办公文档读写。
_Avoid_: Thin client, web wrapper, 极简版

## Assistants & Channels

**Coordinator**:
客户端主会话中的默认总控助手，负责接待通用指令、执行安全意图分类，并将专业岗位任务委派给对应的 **Managed Assistant**。
_Avoid_: Main bot, router, 默认机器人

**Managed Assistant**:
由平台 **Subscription** 同步至 **Owner** 客户端的受管岗位助手实例，其作业指令、模型与工具由平台锁定，订阅失效后自动转为只读历史归档。
_Avoid_: Platform bot, synced bot, 订阅机器人

**Owner Remote Channel**:
仅供 **Owner** 本人通过移动聊天应用（如个人微信）私聊遥控自身客户端、发起审批与接收主动提醒的专属随身通道，不接待群聊或外部联系人。
_Avoid_: WeChat customer bot, private-domain bot, 私域客服机器人

**Workbench**:
随 **Managed Assistant** 呈现在桌面或网页会话侧栏的交互式业务操作面板，供 **Owner** 可视化检视业务单据并触发受控查询或提交。
_Avoid_: HTML attachment, iframe plugin, 网页附件

## Governance

**Action Confirmation**:
客户端在助手执行超出 **Owner** 当轮明确授权的外部变更动作前，向 **Owner** 本人发起的单次技术执行确认；严格区别于同一 **Tenant** 内跨 **Seat** 流转的业务单据审批。
_Avoid_: Business approval, workflow sign-off, 业务单据审批
