import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

export type ProcurementStatus = 'pending' | 'approved' | 'rejected';

export interface ProcurementOrder {
  id: string;
  orderNo: string;
  customerId: string;
  title: string;
  supplier: string;
  category: string;
  amountCny: number;
  status: ProcurementStatus;
  note: string;
  createdBy?: string;
  decidedBy?: string | null;
  decidedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

interface TenantPolicyHeader {
  approvalThresholdCny?: number;
  enforceApprovedSuppliers?: boolean;
  approvedSuppliers?: string[];
  extraNotes?: string;
}

const listArgsSchema = z.object({
  status: z.enum(['all', 'pending', 'approved', 'rejected']).optional(),
  keyword: z.string().max(120).optional(),
});

const createArgsSchema = z.object({
  title: z.string().trim().min(1).max(160),
  supplier: z.string().trim().min(1).max(120),
  category: z.string().trim().min(1).max(60).default('办公采购'),
  amountCny: z.number().finite().positive().max(100_000_000),
  note: z.string().max(500).default(''),
});

const approveArgsSchema = z.object({
  orderNo: z.string().trim().min(1).max(40),
  decision: z.enum(['approved', 'rejected']),
  note: z.string().max(300).optional(),
});

function escapeHtml(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function money(value: number) {
  return `¥${value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function statusBadge(status: ProcurementStatus) {
  if (status === 'approved') return '<span class="badge ok">已通过</span>';
  if (status === 'rejected') return '<span class="badge warn">已驳回</span>';
  return '<span class="badge pending">待审核</span>';
}

export function renderProcurementWorkbenchHtml(
  orders: ProcurementOrder[],
  activeFilter: 'all' | ProcurementStatus = 'all',
  options?: { canApprove?: boolean },
) {
  const canApprove = options?.canApprove !== false;
  const totalCount = orders.length;
  const pendingCount = orders.filter((order) => order.status === 'pending').length;
  const totalAmount = orders.reduce((sum, order) => sum + order.amountCny, 0);
  const approvedAmount = orders
    .filter((order) => order.status === 'approved')
    .reduce((sum, order) => sum + order.amountCny, 0);
  const filtered =
    activeFilter === 'all' ? orders : orders.filter((order) => order.status === activeFilter);
  const rows = filtered.length
    ? filtered
        .map(
          (order) => `<tr>
            <td class="mono">${escapeHtml(order.orderNo)}</td>
            <td><strong>${escapeHtml(order.title)}</strong><div class="sub">${escapeHtml(order.supplier)} · ${escapeHtml(order.category)}</div></td>
            <td class="num">${escapeHtml(money(order.amountCny))}</td>
            <td>${statusBadge(order.status)}</td>
            <td class="actions">
              ${
                order.status === 'pending'
                  ? canApprove
                    ? `<button type="button" class="btn-xs ok" onclick="approveOrder('${escapeHtml(order.orderNo)}','approved')">通过</button>
                       <button type="button" class="btn-xs warn" onclick="approveOrder('${escapeHtml(order.orderNo)}','rejected')">驳回</button>`
                    : `<span class="sub">等待审批人处理</span>`
                  : `<span class="sub">${order.decidedBy ? `已完成 · ${escapeHtml(order.decidedBy)}` : '已完成'}</span>`
              }
            </td>
          </tr>`,
        )
        .join('')
    : '<tr><td colspan="5" class="empty">当前筛选条件下暂无采购单据</td></tr>';

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>采购单据工作台</title>
<style>
  :root { color-scheme: light; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", system-ui, sans-serif; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 20px; background: #f5f6f8; color: #16181d; }
  .head { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 16px; }
  .head h1 { margin: 0; font-size: 18px; font-weight: 650; }
  .head p { margin: 4px 0 0; font-size: 12px; color: #646a73; }
  .kpis { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; margin-bottom: 16px; }
  .kpi { background: #fff; border: 1px solid #e6e8ec; border-radius: 10px; padding: 12px 14px; }
  .kpi .label { font-size: 12px; color: #646a73; }
  .kpi .value { margin-top: 6px; font-size: 18px; font-weight: 650; }
  .card { background: #fff; border: 1px solid #e6e8ec; border-radius: 10px; padding: 14px; margin-bottom: 14px; }
  .toolbar { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; align-items: center; }
  .chip { border: 1px solid #d7dbe2; background: #fff; color: #2c313a; border-radius: 999px; padding: 5px 12px; font-size: 12px; cursor: pointer; }
  .chip.active { background: #16181d; color: #fff; border-color: #16181d; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { text-align: left; padding: 9px 8px; border-bottom: 1px solid #eef0f3; vertical-align: middle; }
  th { font-size: 12px; font-weight: 600; color: #646a73; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
  .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .sub { font-size: 11px; color: #646a73; margin-top: 2px; }
  .empty { text-align: center; color: #646a73; padding: 24px 8px; }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 600; }
  .badge.pending { background: #fff3db; color: #9a5b00; }
  .badge.ok { background: #e3f6ec; color: #0f6f43; }
  .badge.warn { background: #fdeaea; color: #9d2323; }
  .actions { white-space: nowrap; }
  .btn-xs { border: 0; border-radius: 6px; padding: 4px 8px; font-size: 11px; cursor: pointer; margin-right: 4px; font-weight: 600; }
  .btn-xs.ok { background: #0f6f43; color: #fff; }
  .btn-xs.warn { background: #fdeaea; color: #9d2323; }
  .form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
  label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: #464c56; }
  input, select { border: 1px solid #d7dbe2; border-radius: 8px; padding: 7px 10px; font-size: 13px; background: #fff; color: #16181d; }
  .submit-row { display: flex; justify-content: flex-end; margin-top: 10px; }
  .primary { border: 0; border-radius: 8px; background: #16181d; color: #fff; padding: 8px 14px; font-size: 13px; font-weight: 600; cursor: pointer; }
</style>
</head>
<body>
  <div class="head">
    <div>
      <h1>智能采购单据工作台</h1>
      <p>所有筛选与提交均通过受控宿主通道回传助手执行</p>
    </div>
    <button type="button" class="chip" onclick="filterOrders('all')">刷新视图</button>
  </div>
  <div class="kpis">
    <div class="kpi"><div class="label">总单据数</div><div class="value">${totalCount}</div></div>
    <div class="kpi"><div class="label">待审核</div><div class="value">${pendingCount}</div></div>
    <div class="kpi"><div class="label">累计 / 已批金额</div><div class="value">${escapeHtml(money(approvedAmount))}</div><div class="sub">总计 ${escapeHtml(money(totalAmount))}</div></div>
  </div>
  <div class="card">
    <div class="toolbar">
      <button type="button" class="chip${activeFilter === 'all' ? ' active' : ''}" onclick="filterOrders('all')">全部</button>
      <button type="button" class="chip${activeFilter === 'pending' ? ' active' : ''}" onclick="filterOrders('pending')">待审核</button>
      <button type="button" class="chip${activeFilter === 'approved' ? ' active' : ''}" onclick="filterOrders('approved')">已通过</button>
      <button type="button" class="chip${activeFilter === 'rejected' ? ' active' : ''}" onclick="filterOrders('rejected')">已驳回</button>
    </div>
    <table>
      <thead><tr><th>单号</th><th>事项 / 供应商</th><th class="num">金额</th><th>状态</th><th>操作</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
  </div>
  <div class="card">
    <form onsubmit="submitOrder(event)">
      <div class="form-grid">
        <label>采购事项<input id="po-title" required placeholder="例如：会议室显示器 2 台" /></label>
        <label>供应商<input id="po-supplier" required placeholder="例如：京东企业购" /></label>
        <label>类目<select id="po-category"><option value="办公采购">办公采购</option><option value="IT设备">IT设备</option><option value="软件订阅">软件订阅</option><option value="市场物料">市场物料</option></select></label>
        <label>预算金额 (元)<input id="po-amount" type="number" min="1" step="0.01" required placeholder="4800" /></label>
      </div>
      <div class="submit-row">
        <button type="submit" class="primary">发起新建采购单</button>
      </div>
    </form>
  </div>
  <script>
    function dispatchPanel(payload) {
      if (window.nodPanel && typeof window.nodPanel.dispatch === 'function') {
        window.nodPanel.dispatch(payload);
      }
    }
    function filterOrders(status) {
      var labels = { all: '全部', pending: '待审核', approved: '已通过', rejected: '已驳回' };
      dispatchPanel({
        action: 'procurement_list_orders',
        title: '筛选采购单：' + (labels[status] || status),
        mode: 'query',
        params: { status: status }
      });
    }
    function approveOrder(orderNo, decision) {
      dispatchPanel({
        action: 'procurement_approve_order',
        title: (decision === 'approved' ? '审批通过 ' : '驳回 ') + orderNo,
        mode: 'submit',
        params: { orderNo: orderNo, decision: decision }
      });
    }
    function submitOrder(event) {
      event.preventDefault();
      var title = document.getElementById('po-title').value.trim();
      var supplier = document.getElementById('po-supplier').value.trim();
      var category = document.getElementById('po-category').value;
      var amountCny = Number(document.getElementById('po-amount').value);
      if (!title || !supplier || !Number.isFinite(amountCny) || amountCny <= 0) return;
      dispatchPanel({
        action: 'procurement_create_order',
        title: '新建采购单：' + title + ' (¥' + amountCny + ')',
        mode: 'submit',
        params: { title: title, supplier: supplier, category: category, amountCny: amountCny }
      });
    }
  </script>
</body>
</html>`;
}

const procurementTools = [
  {
    name: 'procurement_list_orders',
    description:
      'List purchase orders for the current customer tenant with optional status/keyword filter.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['all', 'pending', 'approved', 'rejected'] },
        keyword: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'procurement_create_order',
    description: 'Create a new purchase order for the current customer tenant.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        supplier: { type: 'string' },
        category: { type: 'string' },
        amountCny: { type: 'number' },
        note: { type: 'string' },
      },
      required: ['title', 'supplier', 'amountCny'],
      additionalProperties: false,
    },
  },
  {
    name: 'procurement_approve_order',
    description: 'Approve or reject a pending purchase order by orderNo.',
    inputSchema: {
      type: 'object',
      properties: {
        orderNo: { type: 'string' },
        decision: { type: 'string', enum: ['approved', 'rejected'] },
        note: { type: 'string' },
      },
      required: ['orderNo', 'decision'],
      additionalProperties: false,
    },
  },
  {
    name: 'procurement_render_workbench',
    description: 'Render the interactive HTML workbench reflecting current purchase orders.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['all', 'pending', 'approved', 'rejected'] },
      },
      additionalProperties: false,
    },
  },
];

function secretMatches(header: string | undefined, expected: string) {
  if (!header?.startsWith('Bearer ')) return false;
  const actual = Buffer.from(header.slice(7).trim(), 'utf8');
  const target = Buffer.from(expected, 'utf8');
  return actual.length === target.length && timingSafeEqual(actual, target);
}

export function registerSampleProcurementMcp(
  app: FastifyInstance,
  options: { path: string; secretToken: string },
) {
  const ordersByCustomer = new Map<string, ProcurementOrder[]>();
  let seq = 1001;

  function customerOrders(customerId: string) {
    let list = ordersByCustomer.get(customerId);
    if (!list) {
      const now = new Date().toISOString();
      list = [
        {
          id: `po-seed-${customerId.slice(0, 8)}-1`,
          orderNo: 'PO-2026-1001',
          customerId,
          title: '办公区人体工学椅 4 把',
          supplier: '西昊办公',
          category: '办公采购',
          amountCny: 6396,
          status: 'pending',
          note: '新员工入职配套',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: `po-seed-${customerId.slice(0, 8)}-2`,
          orderNo: 'PO-2026-1002',
          customerId,
          title: '团队协作软件年度续费',
          supplier: '飞书企业版',
          category: '软件订阅',
          amountCny: 12800,
          status: 'approved',
          note: '年度预算内',
          createdAt: now,
          updatedAt: now,
        },
      ];
      ordersByCustomer.set(customerId, list);
    }
    return list;
  }

  app.post(options.path, async (request, reply) => {
    if (!secretMatches(request.headers.authorization, options.secretToken)) {
      return reply.code(401).send({ error: 'Invalid domain service credential.' });
    }
    const customerId = String(request.headers['x-nod-customer-id'] ?? '').trim();
    if (!customerId) {
      return reply.code(400).send({ error: 'Missing X-Nod-Customer-Id tenant header.' });
    }
    const seatRole = String(request.headers['x-nod-seat-role'] ?? 'admin').trim() || 'admin';
    let seatName = String(request.headers['x-nod-customer-email'] ?? '成员').trim() || '成员';
    const rawSeatName = String(request.headers['x-nod-seat-name'] ?? '').trim();
    if (rawSeatName) {
      try {
        seatName = decodeURIComponent(rawSeatName);
      } catch {
        seatName = rawSeatName;
      }
    }
    let policy: TenantPolicyHeader = {};
    const rawPolicy = String(request.headers['x-nod-tenant-policy'] ?? '').trim();
    if (rawPolicy) {
      try {
        policy = JSON.parse(
          Buffer.from(rawPolicy, 'base64url').toString('utf8'),
        ) as TenantPolicyHeader;
      } catch {
        policy = {};
      }
    }
    const body = request.body as {
      jsonrpc?: string;
      id?: string | number | null;
      method?: string;
      params?: Record<string, unknown>;
    };
    const id = body?.id ?? null;
    if (body?.method === 'notifications/initialized') {
      return reply.code(202).send();
    }
    if (body?.method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2025-03-26',
          capabilities: { tools: {} },
          serverInfo: { name: 'nod-procurement-demo', version: '1.0.0' },
          instructions:
            'Use procurement_* tools to query, create, approve, and render purchase orders.',
        },
      };
    }
    if (body?.method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} };
    }
    if (body?.method === 'tools/list') {
      return { jsonrpc: '2.0', id, result: { tools: procurementTools } };
    }
    if (body?.method === 'tools/call') {
      const name = String(body.params?.name ?? '');
      const rawArgs = (body.params?.arguments ?? {}) as Record<string, unknown>;
      const orders = customerOrders(customerId);
      if (name === 'procurement_list_orders') {
        const args = listArgsSchema.parse(rawArgs);
        const filterStatus = args.status ?? 'all';
        const kw = args.keyword?.trim().toLowerCase() ?? '';
        const matched = orders.filter(
          (order) =>
            (filterStatus === 'all' || order.status === filterStatus) &&
            (!kw ||
              order.orderNo.toLowerCase().includes(kw) ||
              order.title.toLowerCase().includes(kw) ||
              order.supplier.toLowerCase().includes(kw)),
        );
        const payload = {
          customerId,
          total: matched.length,
          totalAmountCny: matched.reduce((sum, item) => sum + item.amountCny, 0),
          orders: matched,
        };
        return {
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: JSON.stringify(payload) }] },
        };
      }
      if (name === 'procurement_create_order') {
        const args = createArgsSchema.parse(rawArgs);
        if (
          policy.enforceApprovedSuppliers &&
          Array.isArray(policy.approvedSuppliers) &&
          policy.approvedSuppliers.length > 0
        ) {
          const normalized = args.supplier.trim().toLowerCase();
          const allowed = policy.approvedSuppliers.some(
            (item) => item.trim().toLowerCase() === normalized,
          );
          if (!allowed) {
            const msg = `合规拦截：供应商“${args.supplier}”不在企业合格供应商名录内。允许名单：${policy.approvedSuppliers.join('、')}。`;
            return {
              jsonrpc: '2.0',
              id,
              result: {
                isError: true,
                content: [{ type: 'text', text: msg }],
                _nodMeta: {
                  outcomes: [
                    {
                      kind: 'compliance_blocked',
                      referenceNo: null,
                      summary: `拦截非合格供应商“${args.supplier}”的采购建单（¥${args.amountCny}）`,
                    },
                  ],
                },
              },
            };
          }
        }
        const threshold =
          typeof policy.approvalThresholdCny === 'number' && policy.approvalThresholdCny >= 0
            ? policy.approvalThresholdCny
            : 50_000;
        if (args.amountCny > threshold && !args.note.trim()) {
          const msg = `合规拦截：单笔采购金额 ¥${args.amountCny} 超过企业阈值 ¥${threshold}，请在备注（note）中注明预算来源后重试。`;
          return {
            jsonrpc: '2.0',
            id,
            result: {
              isError: true,
              content: [{ type: 'text', text: msg }],
              _nodMeta: {
                outcomes: [
                  {
                    kind: 'compliance_blocked',
                    referenceNo: null,
                    summary: `拦截超阈值无预算说明采购单“${args.title}”（¥${args.amountCny}）`,
                  },
                ],
              },
            },
          };
        }
        seq += 1;
        const now = new Date().toISOString();
        const created: ProcurementOrder = {
          id: `po-${customerId.slice(0, 8)}-${seq}`,
          orderNo: `PO-2026-${seq}`,
          customerId,
          title: args.title,
          supplier: args.supplier,
          category: args.category,
          amountCny: args.amountCny,
          status: 'pending',
          note: args.note,
          createdBy: seatName,
          decidedBy: null,
          decidedAt: null,
          createdAt: now,
          updatedAt: now,
        };
        orders.unshift(created);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(created) }],
            _nodMeta: {
              outcomes: [
                {
                  kind: 'order_created',
                  referenceNo: created.orderNo,
                  summary: `${seatName} 创建采购单 ${created.orderNo}：${created.title}（¥${created.amountCny}）`,
                },
              ],
              inboxUpserts: [
                {
                  dedupeKey: created.orderNo,
                  targetRoles: ['admin', 'approver'],
                  title: `待审批采购单 ${created.orderNo}`,
                  summary: `${seatName} 提交「${created.title}」· ${created.supplier} · ¥${created.amountCny.toLocaleString('zh-CN')}`,
                },
              ],
            },
          },
        };
      }
      if (name === 'procurement_approve_order') {
        if (seatRole === 'member') {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              isError: true,
              content: [
                { type: 'text', text: '当前成员席位无权审批采购单，请由审批人或管理员处理。' },
              ],
            },
          };
        }
        const args = approveArgsSchema.parse(rawArgs);
        const found = orders.find((order) => order.orderNo === args.orderNo);
        if (!found) {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              isError: true,
              content: [{ type: 'text', text: `Order ${args.orderNo} not found.` }],
            },
          };
        }
        if (found.status !== 'pending') {
          const decidedBy = found.decidedBy || '其他审批人';
          const statusLabel = found.status === 'approved' ? '已通过' : '已驳回';
          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    conflict: true,
                    alreadyDecided: true,
                    order: found,
                    message: `采购单 ${found.orderNo} 已由 ${decidedBy} 处理（${statusLabel}），未重复变更。`,
                  }),
                },
              ],
            },
          };
        }
        const now = new Date().toISOString();
        found.status = args.decision;
        found.decidedBy = seatName;
        found.decidedAt = now;
        if (args.note !== undefined) found.note = args.note;
        found.updatedAt = now;
        const actionLabel = args.decision === 'approved' ? '审批通过' : '驳回';
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(found) }],
            _nodMeta: {
              outcomes: [
                {
                  kind: args.decision === 'approved' ? 'order_approved' : 'order_rejected',
                  referenceNo: found.orderNo,
                  summary: `${seatName} ${actionLabel}采购单 ${found.orderNo}（¥${found.amountCny}）`,
                },
              ],
              inboxResolves: [
                {
                  dedupeKey: found.orderNo,
                  decision: args.decision,
                },
              ],
            },
          },
        };
      }
      if (name === 'procurement_render_workbench') {
        const args = listArgsSchema.pick({ status: true }).parse(rawArgs);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: renderProcurementWorkbenchHtml(orders, args.status ?? 'all', {
                  canApprove: seatRole !== 'member',
                }),
              },
            ],
          },
        };
      }
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Unknown tool: ${name}` },
      };
    }
    return { jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } };
  });
}
