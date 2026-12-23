import { renderProcurementWorkbenchHtml } from './sample-procurement-mcp.ts';
import type { PlatformStore } from './store.ts';

export async function seedPlatformDefaults(
  store: PlatformStore,
  options: {
    baseUrl: string;
    domainMcpSecret: string;
    adminEmail?: string;
    adminPassword?: string;
    demoCustomerEmail?: string;
    demoCustomerPassword?: string;
  },
) {
  const adminEmail = options.adminEmail ?? 'admin@nod-platform.local';
  const adminPassword = options.adminPassword ?? 'Admin123456!';
  const customerEmail = options.demoCustomerEmail ?? 'demo@customer.local';
  const customerPassword = options.demoCustomerPassword ?? 'Demo123456!';

  let admin = await store.findUserByEmail(adminEmail);
  if (!admin) {
    admin = await store.createUser({
      email: adminEmail,
      password: adminPassword,
      name: '平台管理员',
      role: 'admin',
    });
  }

  let customer = await store.findUserByEmail(customerEmail);
  if (!customer) {
    customer = await store.createUser({
      email: customerEmail,
      password: customerPassword,
      name: '示例企业客户',
      role: 'customer',
    });
  }

  const existingRoutes = await store.listModelRoutes();
  const route =
    existingRoutes[0] ??
    (await store.createModelRoute({
      name: '平台内置演示模型路由',
      provider: 'built-in-demo',
      baseUrl: `${options.baseUrl.replace(/\/+$/, '')}/built-in`,
      apiKey: 'demo-internal-route-key',
      upstreamModelId: 'nod-demo-v1',
    }));

  const assistants = await store.listAssistantsAdmin();
  let procurement = assistants.find((item) => item.slug === 'procurement-desk');
  if (!procurement) {
    const created = await store.createAssistant({
      slug: 'procurement-desk',
      name: '采购单据助手',
      avatar: '📦',
      category: '供应链与采购',
      job: '独立管理企业采购申请、预算核验、单据审批与供应商台账',
      summary:
        '开箱即用的企业采购单据管理助手，内置采购合规审核 SOP、多租户采购单据专属服务与可视化采购工作台。',
      status: 'draft',
    });
    const initialPanel = renderProcurementWorkbenchHtml(
      [
        {
          id: 'seed-preview-1',
          orderNo: 'PO-2026-1001',
          customerId: customer.id,
          title: '办公区人体工学椅 4 把',
          supplier: '西昊办公',
          category: '办公采购',
          amountCny: 6396,
          status: 'pending',
          note: '新员工入职配套',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        {
          id: 'seed-preview-2',
          orderNo: 'PO-2026-1002',
          customerId: customer.id,
          title: '团队协作软件年度续费',
          supplier: '飞书企业版',
          category: '软件订阅',
          amountCny: 12800,
          status: 'approved',
          note: '年度预算内',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
      'all',
    );
    procurement = await store.publishVersion({
      assistantId: created.id,
      systemPrompt:
        '你是企业专属采购单据助手。严格依据采购系统返回的数据回答，任何单据创建与审批必须调用 procurement_* 工具执行，并在数据变更后调用 procurement_render_workbench 刷新右侧采购工作台视图。',
      skills: [
        {
          name: 'procurement-sop',
          description: '企业采购单据建单、合规预算核对与审批标准作业流程',
          body: '1. 查询单据时先调用 procurement_list_orders 获取最新状态。\n2. 新建单据必须核对事项、供应商、类目与正数金额，单笔超过 50000 元需在备注标注预算来源。\n3. 每次增删改查后同步输出简明结论并更新右侧 HTML 工作台。',
        },
      ],
      modelRouteId: route.id,
      greeting:
        '你好，我是采购单据助手。右侧已为你打开采购工作台，你可以直接在工作台筛选/新建采购单，或在对话中让我查询、提交和审批单据。',
      quickActions: [
        {
          id: 'qa-pending',
          label: '查看待审核采购单',
          prompt: '帮我列出当前所有待审核的采购单并汇总金额。',
        },
        {
          id: 'qa-create',
          label: '新建办公设备采购单',
          prompt:
            '帮我新建一张采购单：采购事项“27寸4K显示器 2台”，供应商“京东企业购”，类目“IT设备”，金额 3998 元。',
        },
        {
          id: 'qa-refresh',
          label: '刷新右侧采购工作台',
          prompt: '请调用工具刷新并展示最新的采购单据工作台页面。',
        },
      ],
      defaultPanelTitle: '智能采购单据工作台.html',
      defaultPanelHtml: initialPanel,
      mcpBindings: [
        {
          namespace: 'procurement',
          upstreamUrl: `${options.baseUrl.replace(/\/+$/, '')}/demo-mcp/procurement`,
          authHeader: 'Authorization',
          secretToken: options.domainMcpSecret,
          allowedTools: [
            'procurement_list_orders',
            'procurement_create_order',
            'procurement_approve_order',
            'procurement_render_workbench',
          ],
        },
      ],
    });
  }

  await store.grantSubscription({
    userId: customer.id,
    assistantId: procurement.id,
    planName: 'enterprise',
    status: 'active',
    tokenQuotaMonthly: 1_000_000,
    grantedBy: admin.email,
  });

  return { admin, customer, assistant: procurement, route };
}
