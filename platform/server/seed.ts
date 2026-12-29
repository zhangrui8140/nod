import type { PlatformAssistantCapability } from '../../src/shared/platform-contracts.ts';
import { renderProcurementWorkbenchHtml } from './sample-procurement-mcp.ts';
import type { PlatformStore } from './store.ts';

async function ensureCapabilities(
  store: PlatformStore,
  assistant: { id: string; capabilities?: PlatformAssistantCapability[] },
  desired: PlatformAssistantCapability[],
) {
  if ((assistant.capabilities ?? []).length === 0) {
    return store.updateAssistantCapabilities(assistant.id, desired);
  }
  return assistant;
}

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
      supportsVision: true,
    }));

  const assistants = await store.listAssistantsAdmin();

  let localOffice = assistants.find((item) => item.slug === 'local-office-steward');
  const localOfficeCaps: PlatformAssistantCapability[] = ['local_files', 'office_docs'];
  if (!localOffice) {
    const created = await store.createAssistant({
      slug: 'local-office-steward',
      name: '本地文件与表格管家',
      avatar: '🗂️',
      category: '本地办公与文件',
      job: '整理桌面与下载目录，读取和生成本地 Excel、CSV、PDF、DOCX 文档',
      summary:
        '无需 Docker 或云端上传，直接在 Nod 桌面端安全读写你的本地文件夹与 Office 表格文档（所有写入与移动均经过本地授权确认）。',
      capabilities: localOfficeCaps,
      status: 'draft',
    });
    localOffice = await store.publishVersion({
      assistantId: created.id,
      systemPrompt:
        '你是本地文件与表格管家。优先使用 nod_tool_search 加载 files 工具，帮助用户整理 ~/Desktop、~/Downloads、~/Documents，读取 .xlsx/.csv/.pdf/.docx 内容并用 write_spreadsheet 生成新表格。任何修改或移动操作直接调用工具，由 Nod 本地安全门禁弹出确认卡片。',
      skills: [
        {
          name: 'local-office-sop',
          description: '本地文件分类归档、表格解析与汇总表导出标准流程',
          body: '1. 操作前先调用 files list 查看目标目录。\n2. 解析 Excel/CSV/PDF/DOCX 时使用 files read 并传入合理的 maxRows/maxPages。\n3. 汇总输出使用 files write_spreadsheet 写入 .xlsx/.csv 或 share_file 交付给用户。',
        },
      ],
      modelRouteId: route.id,
      greeting:
        '你好，我是本地文件与表格管家。我可以帮你盘点桌面或下载目录、读取本地 Excel/PDF/Word 文件，并直接生成汇总表格。',
      quickActions: [
        {
          id: 'qa-desktop',
          label: '盘点桌面文件',
          prompt: '帮我列出桌面 ~/Desktop 里有哪些文件，并按类型汇总。',
        },
        {
          id: 'qa-downloads',
          label: '盘点下载目录',
          prompt: '帮我查看下载目录 ~/Downloads 的文件清单并给出整理建议。',
        },
      ],
      mcpBindings: [],
    });
  } else {
    await ensureCapabilities(store, localOffice, localOfficeCaps);
  }

  let desktopOperator = assistants.find((item) => item.slug === 'desktop-app-operator');
  const desktopCaps: PlatformAssistantCapability[] = ['computer_use', 'local_files', 'office_docs'];
  if (!desktopOperator) {
    const created = await store.createAssistant({
      slug: 'desktop-app-operator',
      name: '本地桌面软件操控助手',
      avatar: '🖥️',
      category: '本地电脑操控',
      job: '通过系统无障碍树查看并操作本地 Windows/macOS 原生软件与窗口',
      summary:
        '专为桌面客户端打造的电脑操作助手，可查看正在运行的软件、打开指定应用、读取界面控件、填写表单与执行快捷键（敏感操作强制经你确认）。',
      capabilities: desktopCaps,
      status: 'draft',
    });
    desktopOperator = await store.publishVersion({
      assistantId: created.id,
      systemPrompt:
        '你是本地桌面软件操控助手。先通过 nod_tool_search 加载 computer 工具，使用 apps 查看运行中程序，open 打开目标软件，snapshot/find 读取控件引用后再执行 press/set_value/type/key。密码框和系统敏感软件严格禁止操作。',
      skills: [
        {
          name: 'desktop-gui-sop',
          description: '桌面原生软件后台操控与安全确认流程',
          body: '1. 先调用 computer apps 获取运行中应用的 ID 与 PID。\n2. 使用 computer open 启动或选中用户指定的应用。\n3. 操作前必须获取最新 snapshot 或 find 引用，窗口变化后重新快照。\n4. 涉及发送、提交、保存覆盖等动作直接发起调用，由 Nod trust.check 弹窗确认。',
        },
      ],
      modelRouteId: route.id,
      greeting:
        '你好，我是本地桌面软件操控助手。在 Nod 桌面客户端启用「电脑操作」后，我可以帮你查看运行中的软件并协助完成桌面应用操作。',
      quickActions: [
        {
          id: 'qa-apps',
          label: '查看运行中的软件',
          prompt: '帮我查看本地电脑上当前正在运行哪些桌面软件。',
        },
        {
          id: 'qa-notepad',
          label: '打开记事本写备忘',
          prompt: '帮我检查是否可以操控记事本软件（notepad.exe）。',
        },
      ],
      mcpBindings: [],
    });
  } else {
    await ensureCapabilities(store, desktopOperator, desktopCaps);
  }

  let chromeOperator = assistants.find((item) => item.slug === 'chrome-web-operator');
  const chromeCaps: PlatformAssistantCapability[] = [
    'chrome_browser',
    'local_files',
    'office_docs',
  ];
  if (!chromeOperator) {
    const created = await store.createAssistant({
      slug: 'chrome-web-operator',
      name: 'Chrome 网页采集与填单助手',
      avatar: '🌐',
      category: '浏览器与网页自动化',
      job: '复用你已登录的个人 Chrome 标签页进行数据采集、跨页核验与表单填写',
      summary:
        '通过 Nod Chrome 扩展在独立标签组中协同操作个人浏览器，可将网页数据整理并导出为本地 Excel 表格（提交动作强制确认）。',
      capabilities: chromeCaps,
      status: 'draft',
    });
    chromeOperator = await store.publishVersion({
      assistantId: created.id,
      systemPrompt:
        '你是 Chrome 网页采集与填单助手。使用 chrome 工具检查扩展连接状态、列出公开标签页、读取快照并协助操作表单，严禁触碰密码框或私自提交未经用户授权的表单。如需将采集结果落盘，加载 files 工具并调用 write_spreadsheet。',
      skills: [
        {
          name: 'chrome-automation-sop',
          description: '个人 Chrome 扩展协同自动化与数据落盘流程',
          body: '1. 先调用 chrome status 检查 Chrome 与扩展是否已连接。\n2. 用 chrome tabs 列出当前公开 http/https 标签页，再用 snapshot 获取页面元素引用。\n3. 采集完成的数据用 files write_spreadsheet 输出为 .xlsx 文件。',
        },
      ],
      modelRouteId: route.id,
      greeting:
        '你好，我是 Chrome 网页采集与填单助手。连接 Nod Chrome 扩展后，我可以读取你已登录的网页标签页、辅助填表并将数据导出到本地表格。',
      quickActions: [
        {
          id: 'qa-chrome-status',
          label: '检查 Chrome 连接',
          prompt: '帮我检查个人 Chrome 浏览器与扩展的连接状态。',
        },
      ],
      mcpBindings: [],
    });
  } else {
    await ensureCapabilities(store, chromeOperator, chromeCaps);
  }

  let financeAuditor = assistants.find((item) => item.slug === 'finance-invoice-auditor');
  const financeCaps: PlatformAssistantCapability[] = ['local_files', 'office_docs'];
  if (!financeAuditor) {
    const created = await store.createAssistant({
      slug: 'finance-invoice-auditor',
      name: '财务票据核对与台账助手',
      avatar: '🧾',
      category: '财务与票据',
      job: '读取本地 PDF 发票、Word 报销单与 Excel 台账，核验金额并生成对账表',
      summary:
        '面向财务与行政团队的本地单据审核专家，直接在电脑本地解析发票 PDF、核对重复报销与税额差异，输出标准 Excel 审核台账。',
      capabilities: financeCaps,
      status: 'draft',
    });
    financeAuditor = await store.publishVersion({
      assistantId: created.id,
      systemPrompt:
        '你是财务票据核对与台账助手。通过 nod_tool_search 加载 files 工具，读取用户指定的本地 PDF/DOCX/XLSX/CSV 文件，逐笔核对单号、日期、供应商与金额，标记异常或重复项，并使用 write_spreadsheet 输出结构化核对台账。',
      skills: [
        {
          name: 'invoice-audit-sop',
          description: '本地票据读取、重复性核验与差异表生成流程',
          body: '1. 使用 files list 扫描票据目录，区分 PDF、DOCX 与 Excel 台账。\n2. 逐份调用 files read 提取关键金额、抬头、税号与开票日期。\n3. 核对完毕后生成包含异常标记列的 .xlsx 核对表。',
        },
      ],
      modelRouteId: route.id,
      greeting:
        '你好，我是财务票据核对与台账助手。把本地票据文件夹路径告诉我，我就可以帮你提取 PDF/Excel 信息并生成对账表。',
      quickActions: [
        {
          id: 'qa-scan-downloads',
          label: '扫描下载目录中的票据',
          prompt: '帮我扫描下载目录 ~/Downloads 里有哪些 PDF 或 Excel 票据文件。',
        },
      ],
      mcpBindings: [],
    });
  } else {
    await ensureCapabilities(store, financeAuditor, financeCaps);
  }

  let procurement = assistants.find((item) => item.slug === 'procurement-desk');
  const procurementCaps: PlatformAssistantCapability[] = [
    'cloud_mcp',
    'office_docs',
    'local_files',
  ];
  if (!procurement) {
    const created = await store.createAssistant({
      slug: 'procurement-desk',
      name: '采购单据助手',
      avatar: '📦',
      category: '供应链与采购',
      job: '独立管理企业采购申请、预算核验、单据审批与供应商台账',
      summary:
        '开箱即用的企业采购单据管理助手，内置采购合规审核 SOP、多租户采购单据专属服务与可视化采购工作台，并支持导出本地 Excel 台账。',
      capabilities: procurementCaps,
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
        '你是企业专属采购单据助手。严格依据采购系统返回的数据回答，任何单据创建与审批必须调用 procurement_* 工具执行，并在数据变更后调用 procurement_render_workbench 刷新右侧采购工作台视图。如需导出本地台账，可调用 files write_spreadsheet 写入 .xlsx/.csv。',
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
          mode: 'builtin_fallback',
          allowedTools: [
            'procurement_list_orders',
            'procurement_create_order',
            'procurement_approve_order',
            'procurement_render_workbench',
          ],
          roleAllowedTools: {
            admin: [
              'procurement_list_orders',
              'procurement_create_order',
              'procurement_approve_order',
              'procurement_render_workbench',
            ],
            approver: [
              'procurement_list_orders',
              'procurement_create_order',
              'procurement_approve_order',
              'procurement_render_workbench',
            ],
            member: [
              'procurement_list_orders',
              'procurement_create_order',
              'procurement_render_workbench',
            ],
          },
        },
      ],
    });
  } else {
    await ensureCapabilities(store, procurement, procurementCaps);
  }

  await store.grantSubscription({
    userId: customer.id,
    tenantId: customer.tenantId ?? undefined,
    assistantId: localOffice.id,
    planName: 'enterprise',
    status: 'active',
    tokenQuotaMonthly: 1_000_000,
    grantedBy: admin.email,
  });

  await store.grantSubscription({
    userId: customer.id,
    tenantId: customer.tenantId ?? undefined,
    assistantId: procurement.id,
    planName: 'enterprise',
    status: 'active',
    tokenQuotaMonthly: 1_000_000,
    grantedBy: admin.email,
  });

  const existingCodes = await store.listActivationCodes();
  if (!existingCodes.some((item) => item.code === 'NOD-DEMO-2027')) {
    await store.createActivationCode({
      code: 'NOD-DEMO-2027',
      kind: 'new_tenant',
      tenantNameHint: '示例采购体验团队',
      seatRole: 'admin',
      planName: 'enterprise',
      assistantIds: [procurement.id, localOffice.id],
      seatLimit: 5,
      tokenQuotaMonthly: 1_000_000,
      maxRedemptions: 100,
      createdBy: admin.email,
    });
  }

  return {
    admin,
    customer,
    assistant: procurement,
    assistants: {
      procurement,
      localOffice,
      desktopOperator,
      chromeOperator,
      financeAuditor,
    },
    route,
  };
}
