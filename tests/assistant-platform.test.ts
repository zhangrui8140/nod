import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { strToU8, zipSync } from 'fflate';
import pg from 'pg';
import { createOfficeDocuments } from '../src/providers/office/documents.ts';
import { createLocalFiles } from '../src/server/local-files.ts';
import { createPlatformApp } from '../platform/server/app.ts';
import { seedPlatformDefaults } from '../platform/server/seed.ts';
import {
  createMemoryPlatformStore,
  createPostgresPlatformStore,
} from '../platform/server/store.ts';
import {
  formatPanelActionMessage,
  panelActionSchema,
  platformSyncResponseSchema,
} from '../src/shared/platform-contracts.ts';
import { createPlatformDirectoryClient } from '../src/providers/platform/client.ts';
import { createPlatformSync } from '../src/server/platform-sync.ts';
import {
  formatSwitchCommandReply,
  isChannelDeliverableAttachment,
} from '../src/server/channels.ts';
import { createChannelSettings } from '../src/server/channel-settings.ts';
import { ChannelSetupFailure } from '../src/ports/channel-settings.ts';

const CANARY_PROMPT = 'CANARY_PROMPT_771_CONFIDENTIAL';
const CANARY_SKILL = 'CANARY_SKILL_772_CONFIDENTIAL';
const CANARY_LLM_KEY = 'CANARY_LLM_KEY_773_SECRET';
const CANARY_MCP_KEY = 'CANARY_MCP_KEY_774_SECRET';

test('platform enforces black-box isolation, dynamic LLM injection, quota limits, multi-tenant MCP, version upgrades, and expiration', async () => {
  const store = createMemoryPlatformStore('test-platform-secret-key-32-bytes!!');
  const upstreamCalls: Array<{
    url: string;
    authorization: string | null;
    body: { model?: string; messages?: Array<{ role: string; content: string }> };
  }> = [];

  const mockUpstreamFetch: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const headers = new Headers(init?.headers);
    const body = JSON.parse(String(init?.body ?? '{}')) as {
      model?: string;
      messages?: Array<{ role: string; content: string }>;
      stream?: boolean;
    };
    upstreamCalls.push({ url, authorization: headers.get('authorization'), body });
    if (body.stream) {
      const sse =
        `data: ${JSON.stringify({
          id: 'chatcmpl-stream-1',
          object: 'chat.completion.chunk',
          created: 1700000000,
          model: body.model,
          choices: [
            {
              index: 0,
              delta: { role: 'assistant', content: '流式响应正常' },
              finish_reason: null,
            },
          ],
        })}\n\n` +
        `data: ${JSON.stringify({
          id: 'chatcmpl-stream-1',
          object: 'chat.completion.chunk',
          created: 1700000000,
          model: body.model,
          choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
        })}\n\n` +
        'data: [DONE]\n\n';
      return new Response(sse, {
        status: 200,
        headers: { 'content-type': 'text/event-stream; charset=utf-8' },
      });
    }
    return new Response(
      JSON.stringify({
        id: 'chatcmpl-test-1',
        object: 'chat.completion',
        created: 1700000000,
        model: body.model,
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: `Echo ${CANARY_LLM_KEY} ok` },
            finish_reason: 'stop',
          },
        ],
        usage: { prompt_tokens: 40, completion_tokens: 20, total_tokens: 60 },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };

  const app = await createPlatformApp({
    store,
    publicBaseUrl: () => 'http://127.0.0.1:4410',
    domainMcpSecret: CANARY_MCP_KEY,
    upstreamFetch: mockUpstreamFetch,
  });

  const admin = await store.createUser({
    email: 'admin@test.local',
    password: 'StrongPassword1!',
    name: 'Admin',
    role: 'admin',
  });
  const customerA = await store.createUser({
    email: 'a@customer.local',
    password: 'StrongPassword1!',
    name: 'Customer A',
    role: 'customer',
  });
  const customerB = await store.createUser({
    email: 'b@customer.local',
    password: 'StrongPassword1!',
    name: 'Customer B',
    role: 'customer',
  });

  const adminSession = await store.createSession(admin.id, 'web');
  const routeRes = await app.inject({
    method: 'POST',
    url: '/api/v1/admin/model-routes',
    headers: { authorization: `Bearer ${adminSession.token}` },
    payload: {
      name: 'Primary Upstream',
      provider: 'openai-compatible',
      baseUrl: 'https://llm.upstream.example/v1',
      apiKey: CANARY_LLM_KEY,
      upstreamModelId: 'gpt-4o-mini',
    },
  });
  assert.equal(routeRes.statusCode, 200);
  const routeId = (routeRes.json() as { route: { id: string } }).route.id;

  const createAssistantRes = await app.inject({
    method: 'POST',
    url: '/api/v1/admin/assistants',
    headers: { authorization: `Bearer ${adminSession.token}` },
    payload: {
      slug: 'procurement-pro',
      name: '采购专员助手',
      avatar: '📦',
      category: '供应链',
      job: '采购单据全流程处理',
      summary: '多租户采购单据与工作台',
    },
  });
  assert.equal(createAssistantRes.statusCode, 200);
  const assistantId = (createAssistantRes.json() as { assistant: { id: string } }).assistant.id;

  const publishV1Res = await app.inject({
    method: 'POST',
    url: `/api/v1/admin/assistants/${assistantId}/versions`,
    headers: { authorization: `Bearer ${adminSession.token}` },
    payload: {
      systemPrompt: CANARY_PROMPT,
      skills: [{ name: 'proc-sop', description: 'SOP', body: CANARY_SKILL }],
      modelRouteId: routeId,
      greeting: '欢迎使用采购专员助手',
      quickActions: [{ id: 'q1', label: '查待审', prompt: '查看待审核单据' }],
      defaultPanelTitle: '采购工作台.html',
      defaultPanelHtml: '<h1>Procurement Workbench</h1>',
      mcpBindings: [
        {
          namespace: 'procurement',
          upstreamUrl: 'http://127.0.0.1:4410/demo-mcp/procurement',
          authHeader: 'Authorization',
          secretToken: CANARY_MCP_KEY,
          allowedTools: [
            'procurement_list_orders',
            'procurement_create_order',
            'procurement_render_workbench',
          ],
        },
      ],
    },
  });
  assert.equal(publishV1Res.statusCode, 200);

  const subARes = await app.inject({
    method: 'POST',
    url: '/api/v1/admin/subscriptions',
    headers: { authorization: `Bearer ${adminSession.token}` },
    payload: {
      userId: customerA.id,
      assistantId,
      planName: 'pro',
      status: 'active',
      tokenQuotaMonthly: 100,
    },
  });
  assert.equal(subARes.statusCode, 200);
  const subAId = (subARes.json() as { subscription: { id: string } }).subscription.id;

  const subBRes = await app.inject({
    method: 'POST',
    url: '/api/v1/admin/subscriptions',
    headers: { authorization: `Bearer ${adminSession.token}` },
    payload: {
      userId: customerB.id,
      assistantId,
      planName: 'pro',
      status: 'active',
      tokenQuotaMonthly: 1000,
    },
  });
  assert.equal(subBRes.statusCode, 200);
  const subBId = (subBRes.json() as { subscription: { id: string } }).subscription.id;

  const catalogRes = await app.inject({ method: 'GET', url: '/api/v1/store/assistants' });
  assert.equal(catalogRes.statusCode, 200);
  for (const canary of [CANARY_PROMPT, CANARY_SKILL, CANARY_LLM_KEY, CANARY_MCP_KEY]) {
    assert.equal(catalogRes.body.includes(canary), false, `catalog leaked ${canary}`);
  }

  const client = createPlatformDirectoryClient({
    fetchImpl: async (input, init) => {
      const parsed = new URL(
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
      );
      const res = await app.inject({
        method: (init?.method ?? 'GET') as 'GET' | 'POST',
        url: `${parsed.pathname}${parsed.search}`,
        headers: Object.fromEntries(new Headers(init?.headers).entries()),
        payload: init?.body ? String(init.body) : undefined,
      });
      return new Response(res.body, {
        status: res.statusCode,
        headers: { 'content-type': 'application/json' },
      });
    },
  });

  const loginA = await client.login({
    platformUrl: 'http://127.0.0.1:4410',
    email: customerA.email,
    password: 'StrongPassword1!',
  });
  const loginB = await client.login({
    platformUrl: 'http://127.0.0.1:4410',
    email: customerB.email,
    password: 'StrongPassword1!',
  });

  const parsedSyncA = platformSyncResponseSchema.parse(loginA.sync);
  assert.equal(parsedSyncA.subscriptions.length, 1);
  assert.equal(parsedSyncA.subscriptions[0].version, 1);
  const serializedSyncA = JSON.stringify(parsedSyncA);
  for (const canary of [CANARY_PROMPT, CANARY_SKILL, CANARY_LLM_KEY, CANARY_MCP_KEY]) {
    assert.equal(serializedSyncA.includes(canary), false, `sync payload leaked ${canary}`);
  }

  const modelsRes = await app.inject({
    method: 'GET',
    url: '/api/v1/gateway/openai/v1/models',
    headers: { authorization: `Bearer ${loginA.token}` },
  });
  assert.equal(modelsRes.statusCode, 200);
  const modelIds = (modelsRes.json() as { data: Array<{ id: string }> }).data.map((m) => m.id);
  assert.ok(modelIds.includes('nod-platform-coordinator'));
  assert.ok(modelIds.includes(`assistant:${subAId}`));

  const chatRes = await app.inject({
    method: 'POST',
    url: '/api/v1/gateway/openai/v1/chat/completions',
    headers: { authorization: `Bearer ${loginA.token}` },
    payload: {
      model: `assistant:${subAId}`,
      messages: [{ role: 'user', content: '查一下采购单' }],
    },
  });
  assert.equal(chatRes.statusCode, 200);
  assert.equal(chatRes.body.includes(CANARY_LLM_KEY), false);
  assert.equal(upstreamCalls.length, 1);
  assert.equal(upstreamCalls[0].authorization, `Bearer ${CANARY_LLM_KEY}`);
  assert.equal(upstreamCalls[0].body.messages?.[0].role, 'system');
  assert.ok(upstreamCalls[0].body.messages?.[0].content.includes(CANARY_PROMPT));
  assert.ok(upstreamCalls[0].body.messages?.[0].content.includes(CANARY_SKILL));

  const streamRes = await app.inject({
    method: 'POST',
    url: '/api/v1/gateway/openai/v1/chat/completions',
    headers: { authorization: `Bearer ${loginA.token}` },
    payload: {
      model: `assistant:${subAId}`,
      stream: true,
      messages: [{ role: 'user', content: '流式测试' }],
    },
  });
  assert.equal(streamRes.statusCode, 200);
  assert.ok(streamRes.body.includes('流式响应正常'));
  assert.ok(streamRes.body.includes('data: [DONE]'));

  const quotaBlockedRes = await app.inject({
    method: 'POST',
    url: '/api/v1/gateway/openai/v1/chat/completions',
    headers: { authorization: `Bearer ${loginA.token}` },
    payload: {
      model: `assistant:${subAId}`,
      messages: [{ role: 'user', content: '超配额测试' }],
    },
  });
  assert.equal(quotaBlockedRes.statusCode, 429);

  const mcpListRes = await app.inject({
    method: 'POST',
    url: `/api/v1/mcp/${subAId}`,
    headers: { authorization: `Bearer ${loginA.token}` },
    payload: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
  });
  assert.equal(mcpListRes.statusCode, 200);
  const tools = (
    mcpListRes.json() as { result: { tools: Array<{ name: string }> } }
  ).result.tools.map((t) => t.name);
  assert.deepEqual(tools, [
    'procurement_list_orders',
    'procurement_create_order',
    'procurement_render_workbench',
  ]);

  const forbiddenToolRes = await app.inject({
    method: 'POST',
    url: `/api/v1/mcp/${subAId}`,
    headers: { authorization: `Bearer ${loginA.token}` },
    payload: {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {
        name: 'procurement_approve_order',
        arguments: { orderNo: 'PO-2026-1001', decision: 'approved' },
      },
    },
  });
  assert.ok(forbiddenToolRes.json().error);

  const createOrderARes = await app.inject({
    method: 'POST',
    url: `/api/v1/mcp/${subAId}`,
    headers: { authorization: `Bearer ${loginA.token}` },
    payload: {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'procurement_create_order',
        arguments: { title: '客户A专属设备', supplier: '测试供应商', amountCny: 9999 },
      },
    },
  });
  assert.equal(createOrderARes.statusCode, 200);
  assert.equal(createOrderARes.body.includes(CANARY_MCP_KEY), false);

  const listARes = await app.inject({
    method: 'POST',
    url: `/api/v1/mcp/${subAId}`,
    headers: { authorization: `Bearer ${loginA.token}` },
    payload: {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'procurement_list_orders', arguments: {} },
    },
  });
  const listBRes = await app.inject({
    method: 'POST',
    url: `/api/v1/mcp/${subBId}`,
    headers: { authorization: `Bearer ${loginB.token}` },
    payload: {
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'procurement_list_orders', arguments: {} },
    },
  });
  assert.ok(listARes.body.includes('客户A专属设备'));
  assert.equal(listBRes.body.includes('客户A专属设备'), false);

  const renderRes = await app.inject({
    method: 'POST',
    url: `/api/v1/mcp/${subAId}`,
    headers: { authorization: `Bearer ${loginA.token}` },
    payload: {
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: { name: 'procurement_render_workbench', arguments: { status: 'all' } },
    },
  });
  assert.ok(renderRes.body.includes('window.nodPanel.dispatch'));

  await app.inject({
    method: 'POST',
    url: `/api/v1/admin/assistants/${assistantId}/versions`,
    headers: { authorization: `Bearer ${adminSession.token}` },
    payload: {
      systemPrompt: `${CANARY_PROMPT}_V2`,
      skills: [{ name: 'proc-sop', description: 'SOP v2', body: `${CANARY_SKILL}_V2` }],
      modelRouteId: routeId,
      greeting: '欢迎使用采购专员助手 v2',
      mcpBindings: [],
    },
  });
  const upgraded = await client.fetchSubscriptions({
    platformUrl: 'http://127.0.0.1:4410',
    token: loginA.token,
  });
  assert.equal(upgraded.subscriptions[0].version, 2);

  await app.inject({
    method: 'PATCH',
    url: `/api/v1/admin/subscriptions/${subAId}`,
    headers: { authorization: `Bearer ${adminSession.token}` },
    payload: { status: 'suspended' },
  });
  const blockedLlm = await app.inject({
    method: 'POST',
    url: '/api/v1/gateway/openai/v1/chat/completions',
    headers: { authorization: `Bearer ${loginA.token}` },
    payload: { model: `assistant:${subAId}`, messages: [{ role: 'user', content: 'hi' }] },
  });
  const blockedMcp = await app.inject({
    method: 'POST',
    url: `/api/v1/mcp/${subAId}`,
    headers: { authorization: `Bearer ${loginA.token}` },
    payload: { jsonrpc: '2.0', id: 7, method: 'tools/list', params: {} },
  });
  assert.equal(blockedLlm.statusCode, 403);
  assert.equal(blockedMcp.statusCode, 403);

  await app.close();
});

test('interactive panel action schema validates and formats host messages', () => {
  const valid = panelActionSchema.parse({
    type: 'nod:panel-action',
    action: 'procurement_create_order',
    title: '新建采购单：显示器',
    mode: 'submit',
    params: { title: '显示器', amountCny: 3998 },
  });
  const formatted = formatPanelActionMessage(valid);
  assert.equal(formatted.displayText, '[工作台] 新建采购单：显示器');
  assert.ok(formatted.text.includes('procurement_create_order'));
  assert.ok(formatted.text.includes('3998'));
  assert.equal(
    panelActionSchema.safeParse({ type: 'other', action: 'x', title: 'y', mode: 'query' }).success,
    false,
  );
  assert.equal(
    panelActionSchema.safeParse({ type: 'nod:panel-action', action: '', title: 'y', mode: 'query' })
      .success,
    false,
  );
});

test(
  'postgres platform store persists encrypted secrets and enforces subscription isolation',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const schema = `test_platform_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.searchParams.set('options', `-c search_path=${schema}`);
    const pool = new pg.Pool({ connectionString: url.href });
    t.after(async () => {
      await pool.end();
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.end();
    });

    const store = await createPostgresPlatformStore(pool, 'pg-test-platform-secret-32bytes!!');
    const user = await store.createUser({
      email: 'pg-customer@example.test',
      password: 'StrongPassword1!',
      name: 'PG Customer',
    });
    const route = await store.createModelRoute({
      name: 'PG Route',
      provider: 'built-in-demo',
      baseUrl: 'http://127.0.0.1:4410/built-in',
      apiKey: CANARY_LLM_KEY,
      upstreamModelId: 'nod-demo-v1',
    });
    const assistant = await store.createAssistant({
      slug: 'pg-assistant',
      name: 'PG 采购助手',
      category: '采购',
      job: '测试持久化',
      summary: '验证 Postgres 加密落盘',
    });
    await store.publishVersion({
      assistantId: assistant.id,
      systemPrompt: CANARY_PROMPT,
      skills: [{ name: 's1', description: 'd1', body: CANARY_SKILL }],
      modelRouteId: route.id,
      greeting: '你好',
      mcpBindings: [],
    });
    const rawVersionRow = (
      await pool.query<{ system_prompt_encrypted: string; skills_encrypted: string }>(
        'SELECT system_prompt_encrypted, skills_encrypted FROM platform_assistant_versions',
      )
    ).rows[0];
    assert.equal(rawVersionRow.system_prompt_encrypted.includes(CANARY_PROMPT), false);
    assert.equal(rawVersionRow.skills_encrypted.includes(CANARY_SKILL), false);

    const sub = await store.grantSubscription({
      userId: user.id,
      assistantId: assistant.id,
      status: 'active',
      tokenQuotaMonthly: 1_250_000,
      expiresAt: '2030-01-01T00:00:00.000Z',
    });
    const regranted = await store.grantSubscription({
      userId: user.id,
      assistantId: assistant.id,
      status: 'active',
    });
    assert.equal(regranted.tokenQuotaMonthly, 1_250_000);
    assert.equal(regranted.expiresAt, '2030-01-01T00:00:00.000Z');
    const publicSubs = await store.listUserSubscriptions(user.id, 'http://127.0.0.1:4410');
    assert.equal(publicSubs.length, 1);
    assert.equal(JSON.stringify(publicSubs).includes(CANARY_PROMPT), false);
    assert.equal(
      (await store.resolveActiveSubscriptionContext(sub.id, user.id))?.version.systemPrompt,
      CANARY_PROMPT,
    );
  },
);

test('channel-adaptive output blocks HTML workbench artifacts and delivers business files', () => {
  assert.equal(
    isChannelDeliverableAttachment({ name: '智能采购单据工作台.html', mimeType: 'text/html' }),
    false,
  );
  assert.equal(
    isChannelDeliverableAttachment({
      name: 'workbench.html',
      mimeType: 'text/html; charset=utf-8',
    }),
    false,
  );
  assert.equal(
    isChannelDeliverableAttachment({
      name: 'panel.xhtml',
      mimeType: 'application/xhtml+xml',
    }),
    false,
  );
  assert.equal(
    isChannelDeliverableAttachment({
      name: 'report.HTM',
      mimeType: 'application/octet-stream',
    }),
    false,
  );
  assert.equal(
    isChannelDeliverableAttachment({
      name: '采购汇总.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
    true,
  );
  assert.equal(
    isChannelDeliverableAttachment({ name: '发票.pdf', mimeType: 'application/pdf' }),
    true,
  );
  assert.equal(
    isChannelDeliverableAttachment({ name: 'receipt.png', mimeType: 'image/png' }),
    true,
  );
  assert.equal(isChannelDeliverableAttachment({ name: 'voice.ogg', mimeType: 'audio/ogg' }), true);
});

test('WeChat direct assistant binding switches active assistants, rejects inactive ones, and falls back on expiry', async () => {
  const ownerId = 'owner-wechat-routing';
  const activeBotId = randomUUID();
  const expiredBotId = randomUUID();
  const customBotId = randomUUID();
  const settingsRows = new Map<
    string,
    {
      owner_id: string;
      provider: string;
      enabled: boolean;
      ciphertext: string | null;
      summary: Record<string, unknown>;
    }
  >();
  const botRows: Array<{
    id: string;
    owner_id: string;
    name: string;
    archived_at: Date | null;
    platform_subscription_id: string | null;
    subscription_status: string | null;
    created_at: Date;
  }> = [
    {
      id: activeBotId,
      owner_id: ownerId,
      name: '采购单据助手',
      archived_at: null,
      platform_subscription_id: randomUUID(),
      subscription_status: 'active',
      created_at: new Date('2026-12-20T00:00:00Z'),
    },
    {
      id: expiredBotId,
      owner_id: ownerId,
      name: '过期合同助手',
      archived_at: null,
      platform_subscription_id: randomUUID(),
      subscription_status: 'expired',
      created_at: new Date('2026-12-21T00:00:00Z'),
    },
    {
      id: customBotId,
      owner_id: ownerId,
      name: '周报小秘书',
      archived_at: null,
      platform_subscription_id: null,
      subscription_status: null,
      created_at: new Date('2026-12-22T00:00:00Z'),
    },
  ];

  async function mockQuery(sql: string, params: unknown[] = []) {
    const normalized = sql.replace(/\s+/g, ' ').trim();
    if (
      normalized === 'BEGIN' ||
      normalized === 'COMMIT' ||
      normalized === 'ROLLBACK' ||
      normalized.startsWith('CREATE TABLE IF NOT EXISTS channel_settings')
    ) {
      return { rows: [], rowCount: 0 };
    }
    if (normalized.includes("to_regclass('bots')")) {
      return { rows: [{ name: 'bots' }], rowCount: 1 };
    }
    if (
      normalized.startsWith('SELECT id, name, (platform_subscription_id IS NOT NULL) AS managed')
    ) {
      const targetOwner = String(params[0]);
      const active = botRows
        .filter(
          (row) =>
            row.owner_id === targetOwner &&
            row.archived_at === null &&
            (row.platform_subscription_id === null || row.subscription_status === 'active'),
        )
        .sort((a, b) => {
          const aManaged = a.platform_subscription_id !== null ? 1 : 0;
          const bManaged = b.platform_subscription_id !== null ? 1 : 0;
          if (aManaged !== bManaged) return bManaged - aManaged;
          return a.created_at.getTime() - b.created_at.getTime();
        })
        .map((row) => ({
          id: row.id,
          name: row.name,
          managed: row.platform_subscription_id !== null,
        }));
      return { rows: active, rowCount: active.length };
    }
    if (normalized.startsWith('SELECT * FROM channel_settings WHERE owner_id=$1')) {
      const targetOwner = String(params[0]);
      const rows = [...settingsRows.values()]
        .filter((row) => row.owner_id === targetOwner)
        .sort((a, b) => a.provider.localeCompare(b.provider));
      return { rows, rowCount: rows.length };
    }
    if (
      normalized.startsWith(
        'SELECT summary FROM channel_settings WHERE owner_id=$1 AND provider=$2',
      )
    ) {
      const row = settingsRows.get(`${String(params[0])}:${String(params[1])}`);
      return { rows: row ? [{ summary: row.summary }] : [], rowCount: row ? 1 : 0 };
    }
    if (normalized.startsWith('INSERT INTO channel_settings(')) {
      const [owner, provider, enabled, ciphertext, summaryJson] = params as [
        string,
        string,
        boolean,
        string | null,
        string,
      ];
      settingsRows.set(`${owner}:${provider}`, {
        owner_id: owner,
        provider,
        enabled,
        ciphertext,
        summary: JSON.parse(summaryJson) as Record<string, unknown>,
      });
      return { rows: [], rowCount: 1 };
    }
    throw new Error(`Unexpected SQL in mock pool: ${normalized}`);
  }

  const mockPool = {
    query: mockQuery,
    connect: async () => ({
      query: mockQuery,
      release: () => {},
    }),
  } as unknown as pg.Pool;

  const settings = await createChannelSettings(mockPool, {
    ownerId,
    keyStore: {
      id: 'test-key-store',
      configured: true,
      getKey: async () => Buffer.alloc(32, 7),
    },
    verifier: {
      verify: async (provider) => ({
        environment: {},
        summary: { provider, enabled: true, mode: 'linked' },
      }),
    },
    apply: async () => {},
  });

  await assert.rejects(
    () => settings.setDirectBot('wechat', expiredBotId),
    (error) => error instanceof ChannelSetupFailure && error.reason === 'invalid_input',
  );
  await assert.rejects(
    () => settings.setDirectBot('wechat', randomUUID()),
    (error) => error instanceof ChannelSetupFailure && error.reason === 'invalid_input',
  );

  const listResult = await settings.switchDirectBot('wechat', null);
  assert.equal(listResult.status, 'list');
  assert.equal(listResult.current, null);
  assert.deepEqual(
    listResult.available.map((item) => item.name),
    ['采购单据助手', '周报小秘书'],
  );
  const listReply = formatSwitchCommandReply(listResult);
  assert.match(listReply, /1\. 采购单据助手（订阅）/);
  assert.match(listReply, /2\. 周报小秘书/);

  const byIndex = await settings.switchDirectBot('wechat', '1');
  assert.equal(byIndex.status, 'switched');
  assert.equal(byIndex.current?.id, activeBotId);
  assert.equal((await settings.directBot('wechat'))?.id, activeBotId);
  assert.equal(
    (await settings.status()).channels.find((item) => item.provider === 'wechat')?.directBotId,
    activeBotId,
  );
  assert.match(formatSwitchCommandReply(byIndex), /已切换至：采购单据助手/);

  const byName = await settings.switchDirectBot('wechat', '周报');
  assert.equal(byName.status, 'switched');
  assert.equal(byName.current?.id, customBotId);

  const missing = await settings.switchDirectBot('wechat', '不存在助手');
  assert.equal(missing.status, 'not_found');
  assert.match(formatSwitchCommandReply(missing), /未找到助手“不存在助手”/);

  await settings.setDirectBot('wechat', activeBotId);
  botRows[0].subscription_status = 'suspended';
  assert.equal(await settings.directBot('wechat'), null);
  assert.equal(
    (await settings.status()).channels.find((item) => item.provider === 'wechat')?.directBotId,
    undefined,
  );

  botRows[0].subscription_status = 'active';
  const reset = await settings.switchDirectBot('wechat', 'nod');
  assert.equal(reset.status, 'switched');
  assert.equal(reset.current, null);
  assert.equal(await settings.directBot('wechat'), null);
  assert.match(formatSwitchCommandReply(reset), /Nod 主助手/);
});

test('multi-seat tenants, activation codes, coordinator quota pool, grace buffer, SSE usage, and vision flags work end-to-end', async () => {
  const store = createMemoryPlatformStore('test-m1-secret-key-32-bytes-long!!');
  const seenMcpHeaders: Array<Record<string, string>> = [];
  const app = await createPlatformApp({
    store,
    publicBaseUrl: () => 'http://127.0.0.1:4410',
    upstreamFetch: async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/chat/completions')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { stream?: boolean; model?: string };
        if (body.stream) {
          const sse =
            `data: ${JSON.stringify({
              id: 'cmpl-s1',
              object: 'chat.completion.chunk',
              created: 1700000000,
              model: body.model,
              choices: [
                { index: 0, delta: { role: 'assistant', content: 'ok' }, finish_reason: null },
              ],
            })}\n\n` +
            `data: ${JSON.stringify({
              id: 'cmpl-s1',
              object: 'chat.completion.chunk',
              created: 1700000000,
              model: body.model,
              choices: [],
              usage: { prompt_tokens: 70, completion_tokens: 15, total_tokens: 85 },
            })}\n\n` +
            'data: [DONE]\n\n';
          return new Response(sse, {
            status: 200,
            headers: { 'content-type': 'text/event-stream; charset=utf-8' },
          });
        }
        return new Response(
          JSON.stringify({
            id: 'cmpl-1',
            object: 'chat.completion',
            created: 1700000000,
            model: body.model,
            choices: [
              { index: 0, message: { role: 'assistant', content: 'done' }, finish_reason: 'stop' },
            ],
            usage: { prompt_tokens: 15, completion_tokens: 1, total_tokens: 16 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      const headersObj = Object.fromEntries(new Headers(init?.headers).entries());
      seenMcpHeaders.push(headersObj);
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          result: { content: [{ type: 'text', text: 'ledger-ok' }] },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    },
  });

  const admin = await store.createUser({
    email: 'op@nod-platform.local',
    password: 'StrongPassword1!',
    name: 'Operator',
    role: 'admin',
  });
  const adminSession = await store.createSession(admin.id, 'web');
  const route = await store.createModelRoute({
    name: 'Vision Route',
    provider: 'openai-compatible',
    baseUrl: 'https://llm.example.com/v1',
    apiKey: 'secret-route-key',
    upstreamModelId: 'gpt-4o',
    supportsVision: true,
  });
  const assistant = await store.createAssistant({
    slug: 'proc-m1',
    name: '采购专员助手',
    category: '采购',
    job: '多席位采购协作',
    summary: '测试租户席位共享',
  });
  await store.publishVersion({
    assistantId: assistant.id,
    systemPrompt: 'SOP',
    skills: [],
    modelRouteId: route.id,
    greeting: '你好',
    mcpBindings: [
      {
        namespace: 'proc',
        upstreamUrl: 'https://biz.example.com/mcp',
        authHeader: 'Authorization',
        secretToken: 'biz-secret',
        allowedTools: ['proc_create', 'proc_approve'],
      },
    ],
  });

  const codeRes = await app.inject({
    method: 'POST',
    url: '/api/v1/admin/activation-codes',
    headers: { authorization: `Bearer ${adminSession.token}` },
    payload: {
      code: 'NOD-M1-CORP',
      kind: 'new_tenant',
      tenantNameHint: '星海商贸',
      assistantIds: [assistant.id],
      seatLimit: 2,
      tokenQuotaMonthly: 100,
      maxRedemptions: 1,
    },
  });
  assert.equal(codeRes.statusCode, 200);

  const client = createPlatformDirectoryClient({
    fetchImpl: async (input, init) => {
      const parsed = new URL(
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
      );
      const res = await app.inject({
        method: (init?.method ?? 'GET') as 'GET' | 'POST' | 'PATCH',
        url: `${parsed.pathname}${parsed.search}`,
        headers: Object.fromEntries(new Headers(init?.headers).entries()),
        payload: init?.body ? String(init.body) : undefined,
      });
      return new Response(res.body, {
        status: res.statusCode,
        headers: { 'content-type': 'application/json' },
      });
    },
  });

  const bossLogin = await client.redeem({
    platformUrl: 'http://127.0.0.1:4410',
    code: 'NOD-M1-CORP',
    email: 'boss@xinghai.local',
    password: 'StrongPassword1!',
    name: '王总',
    tenantName: '星海商贸有限公司',
  });
  assert.equal(bossLogin.sync.user.seatRole, 'admin');
  assert.equal(bossLogin.sync.user.tenantName, '星海商贸有限公司');
  assert.equal(bossLogin.sync.coordinatorSupportsVision, true);
  assert.equal(bossLogin.sync.subscriptions[0].supportsVision, true);
  const subId = bossLogin.sync.subscriptions[0].subscriptionId;

  const inviteRes = await app.inject({
    method: 'POST',
    url: '/api/v1/tenant/invite-codes',
    headers: { authorization: `Bearer ${bossLogin.token}` },
    payload: { seatRole: 'member', maxRedemptions: 2 },
  });
  assert.equal(inviteRes.statusCode, 200);
  const inviteCode = (inviteRes.json() as { activationCode: { code: string } }).activationCode.code;

  const clerkLogin = await client.redeem({
    platformUrl: 'http://127.0.0.1:4410',
    code: inviteCode,
    email: 'clerk@xinghai.local',
    password: 'StrongPassword1!',
    name: '小李',
  });
  assert.equal(clerkLogin.sync.user.tenantId, bossLogin.sync.user.tenantId);
  assert.equal(clerkLogin.sync.user.seatRole, 'member');
  assert.equal(clerkLogin.sync.subscriptions[0].subscriptionId, subId);

  await assert.rejects(
    () =>
      client.redeem({
        platformUrl: 'http://127.0.0.1:4410',
        code: inviteCode,
        email: 'third@xinghai.local',
        password: 'StrongPassword1!',
        name: '小张',
      }),
    (error) => (error as { statusCode?: number }).statusCode === 403,
  );

  const clerkMcpRes = await app.inject({
    method: 'POST',
    url: `/api/v1/mcp/${subId}`,
    headers: { authorization: `Bearer ${clerkLogin.token}` },
    payload: {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'proc_create', arguments: {} },
    },
  });
  assert.equal(clerkMcpRes.statusCode, 200);
  assert.equal(seenMcpHeaders[0]['x-nod-tenant-id'], bossLogin.sync.user.tenantId);
  assert.equal(seenMcpHeaders[0]['x-nod-seat-id'], clerkLogin.sync.user.id);
  assert.equal(seenMcpHeaders[0]['x-nod-seat-role'], 'member');

  const noSubUser = await store.createUser({
    email: 'empty@customer.local',
    password: 'StrongPassword1!',
    name: '无订阅用户',
    role: 'customer',
  });
  const noSubSession = await store.createSession(noSubUser.id, 'nod_desktop');
  const blockedCoord = await app.inject({
    method: 'POST',
    url: '/api/v1/gateway/openai/v1/chat/completions',
    headers: { authorization: `Bearer ${noSubSession.token}` },
    payload: { model: 'nod-platform-coordinator', messages: [{ role: 'user', content: 'hi' }] },
  });
  assert.equal(blockedCoord.statusCode, 403);

  const streamCoord = await app.inject({
    method: 'POST',
    url: '/api/v1/gateway/openai/v1/chat/completions',
    headers: { authorization: `Bearer ${clerkLogin.token}` },
    payload: {
      model: 'nod-platform-coordinator',
      stream: true,
      messages: [{ role: 'user', content: '分派任务' }],
    },
  });
  assert.equal(streamCoord.statusCode, 200);
  const hb80 = await client.heartbeat({
    platformUrl: 'http://127.0.0.1:4410',
    token: bossLogin.token,
  });
  assert.equal(hb80.quotaPool?.tokensUsed, 85);
  assert.equal(hb80.quotaPool?.warning80, true);

  const warnCall = await app.inject({
    method: 'POST',
    url: '/api/v1/gateway/openai/v1/chat/completions',
    headers: { authorization: `Bearer ${bossLogin.token}` },
    payload: {
      model: `assistant:${subId}`,
      messages: [{ role: 'user', content: '继续' }],
    },
  });
  assert.equal(warnCall.statusCode, 200);
  assert.equal(warnCall.headers['x-nod-quota-status'], 'warning_80');
  assert.equal(warnCall.headers['x-nod-assistant-version'], '1');

  const blockedNewTurn = await app.inject({
    method: 'POST',
    url: '/api/v1/gateway/openai/v1/chat/completions',
    headers: { authorization: `Bearer ${bossLogin.token}` },
    payload: {
      model: `assistant:${subId}`,
      messages: [{ role: 'user', content: '新任务应该被拒绝' }],
    },
  });
  assert.equal(blockedNewTurn.statusCode, 429);

  const graceContinuation = await app.inject({
    method: 'POST',
    url: '/api/v1/gateway/openai/v1/chat/completions',
    headers: { authorization: `Bearer ${bossLogin.token}` },
    payload: {
      model: `assistant:${subId}`,
      messages: [
        { role: 'user', content: '建单并汇总' },
        { role: 'tool', content: '{"ok":true}' },
      ],
    },
  });
  assert.equal(graceContinuation.statusCode, 200);
  assert.equal(graceContinuation.headers['x-nod-quota-status'], 'grace_buffer');

  const blockedAfterGrace = await app.inject({
    method: 'POST',
    url: '/api/v1/gateway/openai/v1/chat/completions',
    headers: { authorization: `Bearer ${bossLogin.token}` },
    payload: {
      model: `assistant:${subId}`,
      messages: [
        { role: 'user', content: '超过缓冲上限' },
        { role: 'tool', content: '{"ok":true}' },
      ],
    },
  });
  assert.equal(blockedAfterGrace.statusCode, 429);

  const revokeRes = await app.inject({
    method: 'PATCH',
    url: `/api/v1/tenant/seats/${clerkLogin.sync.user.id}`,
    headers: { authorization: `Bearer ${bossLogin.token}` },
    payload: { seatStatus: 'revoked' },
  });
  assert.equal(revokeRes.statusCode, 200);
  const clerkHb = await client.heartbeat({
    platformUrl: 'http://127.0.0.1:4410',
    token: clerkLogin.token,
  });
  assert.equal(clerkHb.seatStatus, 'revoked');
  const clerkMcpBlocked = await app.inject({
    method: 'POST',
    url: `/api/v1/mcp/${subId}`,
    headers: { authorization: `Bearer ${clerkLogin.token}` },
    payload: { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
  });
  assert.equal(clerkMcpBlocked.statusCode, 403);
  await assert.rejects(
    () =>
      client.login({
        platformUrl: 'http://127.0.0.1:4410',
        email: 'clerk@xinghai.local',
        password: 'StrongPassword1!',
      }),
    (error) => (error as { code?: string }).code === 'seat_revoked',
  );

  await app.close();
});

test('platformSync performs silent version hot-sync, preserves expired history for same seat, and isolates data on seat switch or revocation', async () => {
  const ownerId = 'owner-sync-lifecycle';
  const threadId = randomUUID();
  const seatA = randomUUID();
  const seatB = randomUUID();
  const tenantId = randomUUID();
  const subA = randomUUID();
  const subB = randomUUID();
  const assistantId = randomUUID();

  let accountRow: Record<string, unknown> | null = null;
  let botRecords: Array<{
    id: string;
    platform_subscription_id: string;
    platform_seat_id: string;
    platform_version: number;
    subscription_status: string;
    default_artifact_id: string | null;
    archived_at: Date | null;
  }> = [];
  const grants = new Map<string, string>();
  const deletedArtifacts: string[] = [];
  const disabledMcpBots: string[] = [];
  const savedArtifacts: Array<{ id: string; name: string }> = [];
  const gatewayVisionLog: Array<{ coordinatorVision?: boolean; modelVision?: boolean }> = [];

  async function mockQuery(sql: string, params: unknown[] = []) {
    const normalized = sql.replace(/\s+/g, ' ').trim();
    if (normalized === 'BEGIN' || normalized === 'COMMIT' || normalized === 'ROLLBACK') {
      return { rows: [], rowCount: 0 };
    }
    if (normalized.startsWith('SELECT * FROM platform_account')) {
      return { rows: accountRow ? [accountRow] : [], rowCount: accountRow ? 1 : 0 };
    }
    if (normalized.startsWith('SELECT id FROM threads WHERE owner_id=$1')) {
      return { rows: [{ id: threadId }], rowCount: 1 };
    }
    if (normalized.startsWith('SELECT count(*)::int AS n FROM bots')) {
      const targetSeat = String(params[1]);
      const n = botRecords.filter(
        (b) => b.platform_seat_id === targetSeat && b.archived_at === null,
      ).length;
      return { rows: [{ n }], rowCount: 1 };
    }
    if (
      normalized.includes('FROM bots WHERE owner_id=$1 AND platform_subscription_id IS NOT NULL')
    ) {
      const targetSeat = String(params[1]);
      const rows = botRecords.filter(
        (b) => b.platform_seat_id === targetSeat && b.archived_at === null,
      );
      return { rows, rowCount: rows.length };
    }
    if (
      normalized.startsWith(
        'SELECT platform_subscription_id,platform_version,subscription_status FROM bots',
      )
    ) {
      const targetSeat = String(params[1]);
      const rows = botRecords.filter(
        (b) => b.platform_seat_id === targetSeat && b.archived_at === null,
      );
      return { rows, rowCount: rows.length };
    }
    if (normalized.startsWith('INSERT INTO platform_account(')) {
      accountRow = {
        owner_id: params[0],
        platform_url: params[1],
        user_id: params[2],
        user_email: params[3],
        user_name: params[4],
        user_role: params[5],
        tenant_id: params[6],
        tenant_name: params[7],
        seat_role: params[8],
        quota_pool: params[9] ? JSON.parse(String(params[9])) : null,
        model_connection_id: params[10],
        synced_at: new Date(),
      };
      return { rows: [], rowCount: 1 };
    }
    if (normalized.startsWith('UPDATE platform_account SET quota_pool=')) {
      if (accountRow) {
        accountRow.quota_pool = params[1] ? JSON.parse(String(params[1])) : null;
      }
      return { rows: [], rowCount: 1 };
    }
    if (normalized.startsWith('DELETE FROM platform_account')) {
      accountRow = null;
      return { rows: [], rowCount: 1 };
    }
    throw new Error(`Unexpected SQL in sync mock pool: ${normalized}`);
  }

  const mockPool = {
    query: mockQuery,
    connect: async () => ({ query: mockQuery, release: () => {} }),
  } as unknown as pg.Pool;

  let remoteVersion = 1;
  let remoteStatus: 'active' | 'expired' = 'active';
  let remoteSeatStatus: 'active' | 'revoked' = 'active';
  let currentRemoteUser = {
    id: seatA,
    email: 'a@corp.local',
    name: '员工A',
    role: 'customer' as const,
    tenantId,
    tenantName: '星海商贸',
    seatRole: 'admin' as const,
    seatStatus: 'active' as const,
  };
  let currentRemoteSubId = subA;

  const sync = createPlatformSync({
    pool: mockPool,
    ownerId,
    client: {
      async login() {
        return {
          token: `tok-${currentRemoteUser.id}`,
          expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
          sync: {
            user: { ...currentRemoteUser, seatStatus: remoteSeatStatus },
            gatewayBaseUrl: 'http://127.0.0.1:4410/api/v1/gateway/openai/v1',
            coordinatorModelId: 'nod-platform-coordinator',
            coordinatorSupportsVision: true,
            quotaPool: {
              tokenQuotaMonthly: 1000,
              tokensUsed: 100,
              graceLimitTokens: 1050,
              warning80: false,
            },
            subscriptions: [
              {
                subscriptionId: currentRemoteSubId,
                assistantId,
                slug: 'proc',
                name: '采购助手',
                avatar: '📦',
                job: '采购',
                greeting: '你好',
                version: remoteVersion,
                status: remoteStatus,
                expiresAt: null,
                modelId: `assistant:${currentRemoteSubId}`,
                supportsVision: true,
                mcpEndpoint: `http://127.0.0.1:4410/api/v1/mcp/${currentRemoteSubId}`,
                mcpToolsCount: 4,
                quickActions: [],
                capabilities: ['cloud_mcp'],
                defaultPanelTitle: '工作台.html',
                defaultPanelHtml: `<h1>v${remoteVersion}</h1>`,
              },
            ],
          },
        };
      },
      async redeem(input) {
        return this.login({
          platformUrl: input.platformUrl,
          email: input.email,
          password: input.password,
        });
      },
      async fetchSubscriptions() {
        return (await this.login({ platformUrl: 'http://127.0.0.1:4410', email: '', password: '' }))
          .sync;
      },
      async heartbeat() {
        return {
          seatId: currentRemoteUser.id,
          tenantId,
          seatStatus: remoteSeatStatus,
          tenantStatus: 'active',
          quotaPool: {
            tokenQuotaMonthly: 1000,
            tokensUsed: 200,
            graceLimitTokens: 1050,
            warning80: false,
          },
          versions:
            remoteSeatStatus === 'revoked'
              ? []
              : [
                  {
                    subscriptionId: currentRemoteSubId,
                    version: remoteVersion,
                    status: remoteStatus,
                  },
                ],
        };
      },
      async logout() {},
    },
    grantVault: {
      put: async (id: string, value: string) => {
        grants.set(id, value);
      },
      read: async (id: string) => {
        const value = grants.get(id);
        if (!value) throw new Error('missing grant');
        return { value };
      },
      remove: async (id: string) => {
        grants.delete(id);
      },
    } as never,
    bots: {
      upsertPlatformBot: async (_tx, input) => {
        const existing = botRecords.find(
          (b) =>
            b.platform_subscription_id === input.subscriptionId &&
            b.platform_seat_id === input.seatId,
        );
        if (existing) {
          const previousVersion = existing.platform_version;
          existing.platform_version = input.version;
          existing.subscription_status = input.status;
          if (input.defaultArtifactId) existing.default_artifact_id = input.defaultArtifactId;
          existing.archived_at = null;
          return {
            id: existing.id,
            created: false,
            previousVersion,
            defaultArtifactId: existing.default_artifact_id,
          };
        }
        const id = randomUUID();
        botRecords.push({
          id,
          platform_subscription_id: input.subscriptionId,
          platform_seat_id: input.seatId,
          platform_version: input.version,
          subscription_status: input.status,
          default_artifact_id: input.defaultArtifactId,
          archived_at: null,
        });
        return {
          id,
          created: true,
          previousVersion: null,
          defaultArtifactId: input.defaultArtifactId,
        };
      },
      setPlatformSubscriptionStatus: async (_tx, subId, status, seatId) => {
        for (const bot of botRecords) {
          if (
            bot.platform_subscription_id === subId &&
            (!seatId || bot.platform_seat_id === seatId)
          ) {
            bot.subscription_status = status;
          }
        }
      },
      isolatePlatformBots: async (_tx, opts) => {
        const isolatedBots: string[] = [];
        const artifactIds: string[] = [];
        for (const bot of botRecords) {
          if (bot.archived_at !== null) continue;
          if (opts?.keepSeatId && bot.platform_seat_id === opts.keepSeatId) continue;
          bot.archived_at = new Date();
          bot.subscription_status = 'suspended';
          if (bot.default_artifact_id) artifactIds.push(bot.default_artifact_id);
          bot.default_artifact_id = null;
          isolatedBots.push(bot.id);
        }
        return { botIds: isolatedBots, artifactIds };
      },
    },
    discovered: {
      upsertPlatformMcp: async () => randomUUID(),
      disablePlatformMcp: async (botId: string) => {
        disabledMcpBots.push(botId);
      },
    },
    models: {
      upsertPlatformGateway: async (input) => {
        gatewayVisionLog.push({
          coordinatorVision: input.coordinatorSupportsVision,
          modelVision: input.models?.[0]?.supportsVision,
        });
        return { connectionId: input.id ?? randomUUID() };
      },
      remove: async () => {},
      setProtectedConnectionCheck: () => {},
    },
    storeArtifact: async (_bytes, name) => {
      const id = randomUUID();
      savedArtifacts.push({ id, name });
      return { id, name, mimeType: 'text/html', size: 10, url: `/api/artifacts/${id}` };
    },
    deleteArtifacts: async (ids) => {
      deletedArtifacts.push(...ids);
    },
  });

  await sync.login({
    platformUrl: 'http://127.0.0.1:4410',
    email: 'a@corp.local',
    password: 'StrongPassword1!',
  });
  assert.equal(savedArtifacts.length, 1);
  assert.deepEqual(gatewayVisionLog[0], { coordinatorVision: true, modelVision: true });

  const hbSame = await sync.checkHeartbeat();
  assert.equal(hbSame.action, 'up_to_date');
  assert.equal(savedArtifacts.length, 1);

  remoteVersion = 2;
  const hbUpgrade = await sync.checkHeartbeat();
  assert.equal(hbUpgrade.action, 'synced');
  assert.equal(savedArtifacts.length, 2);
  assert.equal(botRecords[0].platform_version, 2);

  remoteStatus = 'expired';
  const hbExpired = await sync.checkHeartbeat();
  assert.equal(hbExpired.action, 'synced');
  assert.equal(botRecords[0].subscription_status, 'expired');
  assert.equal(botRecords[0].archived_at, null);

  const seatAArtifactId = botRecords[0].default_artifact_id!;
  currentRemoteUser = {
    id: seatB,
    email: 'b@other.local',
    name: '员工B',
    role: 'customer',
    tenantId: randomUUID(),
    tenantName: '另一家公司',
    seatRole: 'admin',
    seatStatus: 'active',
  };
  currentRemoteSubId = subB;
  remoteStatus = 'active';
  remoteVersion = 1;
  await sync.login({
    platformUrl: 'http://127.0.0.1:4410',
    email: 'b@other.local',
    password: 'StrongPassword1!',
  });
  assert.ok(botRecords.find((b) => b.platform_seat_id === seatA)?.archived_at !== null);
  assert.ok(deletedArtifacts.includes(seatAArtifactId));
  assert.ok(disabledMcpBots.length > 0);
  assert.equal(
    botRecords.filter((b) => b.platform_seat_id === seatB && b.archived_at === null).length,
    1,
  );

  remoteSeatStatus = 'revoked';
  const hbRevoked = await sync.checkHeartbeat();
  assert.equal(hbRevoked.action, 'revoked');
  assert.equal(hbRevoked.state.connected, false);
  assert.equal(botRecords.filter((b) => b.archived_at === null).length, 0);
});

test('M2 enforces role-filtered procurement tools, policy compliance, Tenant Inbox, optimistic approval conflicts, Outcome Ledger, and Tenant Connector auth handling', async () => {
  const store = createMemoryPlatformStore('m2-platform-secret-key-for-tests-1234567890');
  const seenPrompts: string[] = [];
  const customConnectorSecret = 'erp-super-secret-token-98765';
  const seenConnectorAuthHeaders: Array<string | null> = [];
  let connectorReturns401 = false;

  const app = await createPlatformApp({
    store,
    publicBaseUrl: () => 'http://127.0.0.1:4410',
    upstreamFetch: async (url, init) => {
      const target = String(url);
      if (target.includes('/chat/completions')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          messages?: Array<{ role?: string; content?: string }>;
        };
        const sys = body.messages?.find((m) => m.role === 'system')?.content ?? '';
        seenPrompts.push(sys);
        return new Response(
          JSON.stringify({
            id: 'chatcmpl-m2',
            object: 'chat.completion',
            created: 1,
            model: 'upstream',
            choices: [
              { index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' },
            ],
            usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (target.includes('tenant-erp.local/mcp')) {
        seenConnectorAuthHeaders.push(new Headers(init?.headers).get('authorization'));
        if (connectorReturns401) {
          return new Response(`Unauthorized token=${customConnectorSecret}`, { status: 401 });
        }
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            result: {
              content: [{ type: 'text', text: `erp-ok:${customConnectorSecret}` }],
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch: ${target}`);
    },
  });

  const seeded = await seedPlatformDefaults(store, {
    baseUrl: 'http://127.0.0.1:4410',
    domainMcpSecret: 'platform-internal-procurement-secret',
  });
  const llmRoute = await store.createModelRoute({
    name: 'M2 Test LLM Route',
    provider: 'openai-compatible',
    baseUrl: 'http://mock-llm.local/v1',
    apiKey: 'secret-llm-key',
    upstreamModelId: 'gpt-test',
    supportsVision: true,
  });
  await store.publishVersion({
    assistantId: seeded.assistant.id,
    systemPrompt: '你是采购单据助手',
    skills: [],
    modelRouteId: llmRoute.id,
    greeting: '你好',
    mcpBindings: [
      {
        namespace: 'procurement',
        upstreamUrl: 'http://127.0.0.1:4410/demo-mcp/procurement',
        authHeader: 'Authorization',
        secretToken: 'platform-internal-procurement-secret',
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

  const adminRedeem = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/redeem',
    payload: {
      code: 'NOD-DEMO-2027',
      email: 'boss-m2@corp.local',
      password: 'StrongPassword1!',
      name: '王总',
      tenantName: '华东供应链',
    },
  });
  assert.equal(adminRedeem.statusCode, 200);
  const boss = adminRedeem.json() as {
    token: string;
    sync: {
      user: { id: string; tenantId: string };
      subscriptions: Array<{ subscriptionId: string; assistantId: string }>;
    };
  };
  const subId = boss.sync.subscriptions[0].subscriptionId;
  const assistantId = boss.sync.subscriptions[0].assistantId;

  const inviteMemberRes = await app.inject({
    method: 'POST',
    url: '/api/v1/tenant/invite-codes',
    headers: { authorization: `Bearer ${boss.token}` },
    payload: { seatRole: 'member', maxRedemptions: 1 },
  });
  const memberCode = (inviteMemberRes.json() as { activationCode: { code: string } }).activationCode
    .code;
  const inviteApproverRes = await app.inject({
    method: 'POST',
    url: '/api/v1/tenant/invite-codes',
    headers: { authorization: `Bearer ${boss.token}` },
    payload: { seatRole: 'approver', maxRedemptions: 1 },
  });
  const approverCode = (inviteApproverRes.json() as { activationCode: { code: string } })
    .activationCode.code;

  const member = (
    await app.inject({
      method: 'POST',
      url: '/api/v1/auth/redeem',
      payload: {
        code: memberCode,
        email: 'member-m2@corp.local',
        password: 'StrongPassword1!',
        name: '小李',
      },
    })
  ).json() as { token: string };
  const approver = (
    await app.inject({
      method: 'POST',
      url: '/api/v1/auth/redeem',
      payload: {
        code: approverCode,
        email: 'approver-m2@corp.local',
        password: 'StrongPassword1!',
        name: '陈经理',
      },
    })
  ).json() as { token: string };

  const memberToolsRes = await app.inject({
    method: 'POST',
    url: `/api/v1/mcp/${subId}`,
    headers: { authorization: `Bearer ${member.token}` },
    payload: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
  });
  const memberTools = (
    memberToolsRes.json() as { result: { tools: Array<{ name: string }> } }
  ).result.tools.map((t) => t.name);
  assert.ok(memberTools.includes('procurement_create_order'));
  assert.ok(!memberTools.includes('procurement_approve_order'));

  const memberApproveBlocked = await app.inject({
    method: 'POST',
    url: `/api/v1/mcp/${subId}`,
    headers: { authorization: `Bearer ${member.token}` },
    payload: {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {
        name: 'procurement_approve_order',
        arguments: { orderNo: 'PO-2026-1001', decision: 'approved' },
      },
    },
  });
  assert.equal(
    (memberApproveBlocked.json() as { error: { data?: { code?: string } } }).error.data?.code,
    'seat_role_forbidden',
  );

  const memberWorkbenchRes = await app.inject({
    method: 'POST',
    url: `/api/v1/mcp/${subId}`,
    headers: { authorization: `Bearer ${member.token}` },
    payload: {
      jsonrpc: '2.0',
      id: 21,
      method: 'tools/call',
      params: { name: 'procurement_render_workbench', arguments: { status: 'all' } },
    },
  });
  const memberHtml = (memberWorkbenchRes.json() as { result: { content: Array<{ text: string }> } })
    .result.content[0].text;
  assert.ok(memberHtml.includes('等待审批人处理'));
  assert.ok(!memberHtml.includes("approveOrder('PO-2026-1001'"));

  const policySave = await app.inject({
    method: 'PUT',
    url: '/api/v1/tenant/policies',
    headers: { authorization: `Bearer ${boss.token}` },
    payload: {
      assistantId,
      approvalThresholdCny: 20000,
      enforceApprovedSuppliers: true,
      approvedSuppliers: ['京东企业购', '西昊办公'],
      extraNotes: 'IT采购优先集采',
    },
  });
  assert.equal(policySave.statusCode, 200);

  await app.inject({
    method: 'POST',
    url: '/api/v1/gateway/openai/v1/chat/completions',
    headers: { authorization: `Bearer ${member.token}` },
    payload: { model: `assistant:${subId}`, messages: [{ role: 'user', content: '查政策' }] },
  });
  assert.ok(seenPrompts[0].includes('20000 CNY'));
  assert.ok(seenPrompts[0].includes('京东企业购'));
  assert.ok(seenPrompts[0].includes('IT采购优先集采'));

  const blockedSupplier = await app.inject({
    method: 'POST',
    url: `/api/v1/mcp/${subId}`,
    headers: { authorization: `Bearer ${member.token}` },
    payload: {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'procurement_create_order',
        arguments: {
          title: '未授权显示器',
          supplier: '野鸡供应商',
          amountCny: 3000,
          note: '测试',
        },
      },
    },
  });
  const blockedSupplierResult = blockedSupplier.json() as {
    result: { isError?: boolean; _nodMeta?: unknown };
  };
  assert.equal(blockedSupplierResult.result.isError, true);
  assert.equal(blockedSupplierResult.result._nodMeta, undefined);

  const blockedThreshold = await app.inject({
    method: 'POST',
    url: `/api/v1/mcp/${subId}`,
    headers: { authorization: `Bearer ${member.token}` },
    payload: {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'procurement_create_order',
        arguments: {
          title: '批量笔记本',
          supplier: '京东企业购',
          amountCny: 35000,
          note: '',
        },
      },
    },
  });
  assert.equal((blockedThreshold.json() as { result: { isError?: boolean } }).result.isError, true);

  const createOk = await app.inject({
    method: 'POST',
    url: `/api/v1/mcp/${subId}`,
    headers: { authorization: `Bearer ${member.token}` },
    payload: {
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        name: 'procurement_create_order',
        arguments: {
          title: '批量笔记本',
          supplier: '京东企业购',
          amountCny: 35000,
          note: 'Q4 研发预算',
        },
      },
    },
  });
  const createdBody = createOk.json() as {
    result: { content: Array<{ text: string }>; _nodMeta?: unknown };
  };
  assert.equal(createdBody.result._nodMeta, undefined);
  const createdOrder = JSON.parse(createdBody.result.content[0].text) as { orderNo: string };

  const memberHb = (
    await app.inject({
      method: 'GET',
      url: '/api/v1/me/heartbeat',
      headers: { authorization: `Bearer ${member.token}` },
    })
  ).json() as { pendingInboxCount: number };
  assert.equal(memberHb.pendingInboxCount, 0);

  const approverHb = (
    await app.inject({
      method: 'GET',
      url: '/api/v1/me/heartbeat',
      headers: { authorization: `Bearer ${approver.token}` },
    })
  ).json() as { pendingInboxCount: number };
  assert.equal(approverHb.pendingInboxCount, 1);

  const approve1 = await app.inject({
    method: 'POST',
    url: `/api/v1/mcp/${subId}`,
    headers: { authorization: `Bearer ${approver.token}` },
    payload: {
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: {
        name: 'procurement_approve_order',
        arguments: { orderNo: createdOrder.orderNo, decision: 'approved' },
      },
    },
  });
  assert.equal(approve1.statusCode, 200);

  const approve2 = await app.inject({
    method: 'POST',
    url: `/api/v1/mcp/${subId}`,
    headers: { authorization: `Bearer ${boss.token}` },
    payload: {
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: {
        name: 'procurement_approve_order',
        arguments: { orderNo: createdOrder.orderNo, decision: 'rejected' },
      },
    },
  });
  const conflictPayload = JSON.parse(
    (approve2.json() as { result: { content: Array<{ text: string }> } }).result.content[0].text,
  ) as { conflict?: boolean; message?: string };
  assert.equal(conflictPayload.conflict, true);
  assert.ok(conflictPayload.message?.includes('陈经理'));

  const outcomesRes = (
    await app.inject({
      method: 'GET',
      url: '/api/v1/me/outcomes',
      headers: { authorization: `Bearer ${boss.token}` },
    })
  ).json() as {
    summary: {
      ordersCreated: number;
      ordersApproved: number;
      ordersRejected: number;
      complianceIntercepted: number;
      activeSeats: number;
    };
  };
  assert.deepEqual(
    {
      ordersCreated: outcomesRes.summary.ordersCreated,
      ordersApproved: outcomesRes.summary.ordersApproved,
      ordersRejected: outcomesRes.summary.ordersRejected,
      complianceIntercepted: outcomesRes.summary.complianceIntercepted,
      activeSeats: outcomesRes.summary.activeSeats,
    },
    {
      ordersCreated: 1,
      ordersApproved: 1,
      ordersRejected: 0,
      complianceIntercepted: 2,
      activeSeats: 2,
    },
  );

  const approverInboxAfter = (
    await app.inject({
      method: 'GET',
      url: '/api/v1/me/inbox',
      headers: { authorization: `Bearer ${approver.token}` },
    })
  ).json() as { allPendingItems: unknown[] };
  assert.equal(approverInboxAfter.allPendingItems.length, 0);

  const badUrlSave = await app.inject({
    method: 'PUT',
    url: '/api/v1/tenant/connectors',
    headers: { authorization: `Bearer ${boss.token}` },
    payload: {
      assistantId,
      namespace: 'procurement',
      upstreamUrl: 'http://169.254.169.254/latest/meta-data',
    },
  });
  assert.equal(badUrlSave.statusCode, 400);

  const badHeaderSave = await app.inject({
    method: 'PUT',
    url: '/api/v1/tenant/connectors',
    headers: { authorization: `Bearer ${boss.token}` },
    payload: {
      assistantId,
      namespace: 'procurement',
      upstreamUrl: 'http://tenant-erp.local/mcp',
      authHeader: 'x-nod-tenant-id',
      secretToken: 'spoof',
    },
  });
  assert.equal(badHeaderSave.statusCode, 400);

  const noSecretConnSave = await app.inject({
    method: 'PUT',
    url: '/api/v1/tenant/connectors',
    headers: { authorization: `Bearer ${boss.token}` },
    payload: {
      assistantId,
      namespace: 'procurement',
      upstreamUrl: 'http://tenant-erp.local/mcp',
      authHeader: 'Authorization',
      secretToken: '',
    },
  });
  assert.equal(noSecretConnSave.statusCode, 200);
  await app.inject({
    method: 'POST',
    url: `/api/v1/mcp/${subId}`,
    headers: { authorization: `Bearer ${boss.token}` },
    payload: {
      jsonrpc: '2.0',
      id: 80,
      method: 'tools/call',
      params: { name: 'procurement_list_orders', arguments: {} },
    },
  });
  assert.equal(seenConnectorAuthHeaders.at(-1), null);

  const connSave = await app.inject({
    method: 'PUT',
    url: '/api/v1/tenant/connectors',
    headers: { authorization: `Bearer ${boss.token}` },
    payload: {
      assistantId,
      namespace: 'procurement',
      upstreamUrl: 'http://tenant-erp.local/mcp',
      authHeader: 'Authorization',
      secretToken: customConnectorSecret,
    },
  });
  assert.equal(connSave.statusCode, 200);

  const connOk = await app.inject({
    method: 'POST',
    url: `/api/v1/mcp/${subId}`,
    headers: { authorization: `Bearer ${boss.token}` },
    payload: {
      jsonrpc: '2.0',
      id: 8,
      method: 'tools/call',
      params: { name: 'procurement_list_orders', arguments: {} },
    },
  });
  assert.ok(!connOk.body.includes(customConnectorSecret));
  assert.ok(connOk.body.includes('[REDACTED]'));

  connectorReturns401 = true;
  const conn401 = await app.inject({
    method: 'POST',
    url: `/api/v1/mcp/${subId}`,
    headers: { authorization: `Bearer ${boss.token}` },
    payload: {
      jsonrpc: '2.0',
      id: 9,
      method: 'tools/call',
      params: { name: 'procurement_list_orders', arguments: {} },
    },
  });
  assert.equal(
    (conn401.json() as { error: { data?: { code?: string } } }).error.data?.code,
    'connector_auth_required',
  );
  assert.ok(!conn401.body.includes(customConnectorSecret));

  const overviewAfter401 = (
    await app.inject({
      method: 'GET',
      url: '/api/v1/tenant/overview',
      headers: { authorization: `Bearer ${boss.token}` },
    })
  ).json() as { connectors: Array<{ status: string }> };
  assert.equal(overviewAfter401.connectors[0].status, 'auth_required');

  await app.inject({
    method: 'DELETE',
    url: `/api/v1/tenant/connectors/${assistantId}/procurement`,
    headers: { authorization: `Bearer ${boss.token}` },
  });
  const fallbackList = await app.inject({
    method: 'POST',
    url: `/api/v1/mcp/${subId}`,
    headers: { authorization: `Bearer ${boss.token}` },
    payload: {
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: { name: 'procurement_list_orders', arguments: {} },
    },
  });
  assert.ok(fallbackList.body.includes('PO-2026-1001'));

  let savedAccount: Record<string, unknown> | null = {
    owner_id: 'owner-m2-outcomes',
    platform_url: 'http://127.0.0.1:4410',
    user_id: boss.sync.user.id,
    user_email: 'boss-m2@corp.local',
    user_name: '王总',
    user_role: 'customer',
    tenant_id: boss.sync.user.tenantId,
    tenant_name: '华东供应链',
    seat_role: 'admin',
    quota_pool: null,
    model_connection_id: null,
    synced_at: new Date(),
  };
  let savedToken: string | null = boss.token;
  const runOutcomeQuery = async (sql: string) => {
    const normalized = sql.replace(/\s+/g, ' ').trim();
    if (normalized === 'BEGIN' || normalized === 'COMMIT' || normalized === 'ROLLBACK') {
      return { rows: [], rowCount: 0 };
    }
    if (normalized.startsWith('SELECT * FROM platform_account')) {
      return { rows: savedAccount ? [savedAccount] : [], rowCount: savedAccount ? 1 : 0 };
    }
    if (normalized.startsWith('DELETE FROM platform_account')) {
      savedAccount = null;
      return { rows: [], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  };
  const outcomePool = {
    query: runOutcomeQuery,
    connect: async () => ({ query: runOutcomeQuery, release: () => {} }),
  } as unknown as Parameters<typeof createPlatformSync>[0]['pool'];
  const outcomeClient = createPlatformDirectoryClient({
    fetchImpl: async (input, init) => {
      const target = new URL(
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
      );
      const headers: Record<string, string> = {};
      new Headers(init?.headers).forEach((value, key) => {
        headers[key] = value;
      });
      const res = await app.inject({
        method: (init?.method ?? 'GET') as 'GET' | 'POST',
        url: `${target.pathname}${target.search}`,
        headers,
        payload: init?.body ? String(init.body) : undefined,
      });
      return new Response(res.body, {
        status: res.statusCode,
        headers: { 'content-type': 'application/json' },
      });
    },
  });
  const outcomeSync = createPlatformSync({
    pool: outcomePool,
    ownerId: 'owner-m2-outcomes',
    client: outcomeClient,
    grantVault: {
      read: async () => {
        if (!savedToken) throw new Error('missing grant');
        return { value: savedToken };
      },
      put: async (_id: string, value: string) => {
        savedToken = value;
      },
      remove: async () => {
        savedToken = null;
      },
    } as unknown as Parameters<typeof createPlatformSync>[0]['grantVault'],
    bots: {
      upsertPlatformBot: async () => ({
        id: randomUUID(),
        created: false,
        previousVersion: 1,
        defaultArtifactId: null,
      }),
      setPlatformSubscriptionStatus: async () => {},
      isolatePlatformBots: async () => ({ botIds: [], artifactIds: [] }),
    },
    discovered: {
      upsertPlatformMcp: async () => randomUUID(),
      disablePlatformMcp: async () => {},
    },
  });
  const clientOutcomes = await outcomeSync.outcomes();
  assert.equal(clientOutcomes.connected, true);
  assert.equal(clientOutcomes.summary?.ordersCreated, 1);
  assert.equal(clientOutcomes.summary?.ordersApproved, 1);
  assert.equal(clientOutcomes.summary?.complianceIntercepted, 2);
  assert.ok(clientOutcomes.events.length >= 1);
  await outcomeSync.logout();
  assert.deepEqual(await outcomeSync.outcomes(), {
    connected: false,
    summary: null,
    events: [],
  });

  await app.close();
});

test('platformSync delivers Tenant Inbox nudges and coalesces pending offline WeChat outbox digests', async () => {
  const ownerId = 'owner-inbox-coalesce';
  const threadId = randomUUID();
  const seatId = randomUUID();
  const tenantId = randomUUID();
  const subId = randomUUID();
  const assistantId = randomUUID();
  const botId = randomUUID();
  const sourceId = 'channel:wechat:acc-1:msg-1';

  const accountRow = {
    owner_id: ownerId,
    platform_url: 'http://127.0.0.1:4410',
    user_id: seatId,
    user_email: 'approver@corp.local',
    user_name: '陈经理',
    user_role: 'customer',
    tenant_id: tenantId,
    tenant_name: '华东供应链',
    seat_role: 'approver',
    quota_pool: null,
    model_connection_id: null,
    synced_at: new Date(),
  };

  const messages: Array<{ id: string; text: string; stream_id: string; hidden_at: Date | null }> =
    [];
  const outbox: Array<{
    message_id: string;
    source_id: string;
    state: string;
    reason: string | null;
  }> = [];
  const ackedIds: string[] = [];

  const item1 = {
    id: randomUUID(),
    tenantId,
    assistantId,
    subscriptionId: subId,
    dedupeKey: 'PO-2026-2001',
    targetRoles: ['admin', 'approver'] as Array<'admin' | 'approver' | 'member'>,
    title: '待审批采购单 PO-2026-2001',
    summary: '小李提交显示器采购 ¥3,998',
    status: 'pending' as const,
    resolvedByName: null,
    decision: null,
    createdAt: new Date(Date.now() - 2000).toISOString(),
    updatedAt: new Date(Date.now() - 2000).toISOString(),
  };
  const item2 = {
    id: randomUUID(),
    tenantId,
    assistantId,
    subscriptionId: subId,
    dedupeKey: 'PO-2026-2002',
    targetRoles: ['admin', 'approver'] as Array<'admin' | 'approver' | 'member'>,
    title: '待审批采购单 PO-2026-2002',
    summary: '小李提交键盘采购 ¥1,200',
    status: 'pending' as const,
    resolvedByName: null,
    decision: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  let batch = 1;

  async function mockQuery(sql: string, params: unknown[] = []) {
    const normalized = sql.replace(/\s+/g, ' ').trim();
    if (normalized === 'BEGIN' || normalized === 'COMMIT' || normalized === 'ROLLBACK') {
      return { rows: [], rowCount: 0 };
    }
    if (normalized.startsWith('SELECT * FROM platform_account')) {
      return { rows: [accountRow], rowCount: 1 };
    }
    if (normalized.startsWith('SELECT id FROM threads WHERE owner_id=$1')) {
      return { rows: [{ id: threadId }], rowCount: 1 };
    }
    if (normalized.startsWith('SELECT count(*)::int AS n FROM bots')) {
      return { rows: [{ n: 1 }], rowCount: 1 };
    }
    if (
      normalized.startsWith(
        'SELECT platform_subscription_id,platform_version,subscription_status FROM bots',
      )
    ) {
      return {
        rows: [
          {
            platform_subscription_id: subId,
            platform_version: 1,
            subscription_status: 'active',
          },
        ],
        rowCount: 1,
      };
    }
    if (
      normalized.startsWith('SELECT id,platform_subscription_id,platform_assistant_id FROM bots')
    ) {
      return {
        rows: [
          {
            id: botId,
            platform_subscription_id: subId,
            platform_assistant_id: assistantId,
          },
        ],
        rowCount: 1,
      };
    }
    if (normalized.startsWith('SELECT source_id FROM channel_inbox')) {
      return { rows: [{ source_id: sourceId }], rowCount: 1 };
    }
    if (normalized.startsWith('SELECT m.id FROM messages m JOIN channel_outbox o')) {
      const streamId = String(params[2]);
      const matched = messages.filter(
        (m) =>
          m.stream_id === streamId &&
          m.hidden_at === null &&
          outbox.some((o) => o.message_id === m.id && o.state === 'pending'),
      );
      return { rows: matched.map((m) => ({ id: m.id })), rowCount: matched.length };
    }
    if (normalized.startsWith('UPDATE messages SET hidden_at=')) {
      const ids = params[1] as string[];
      for (const m of messages) {
        if (ids.includes(m.id)) m.hidden_at = new Date();
      }
      return { rows: [], rowCount: ids.length };
    }
    if (
      normalized.startsWith("UPDATE channel_outbox SET state='blocked',reason='coalesced_digest'")
    ) {
      const ids = params[0] as string[];
      for (const o of outbox) {
        if (ids.includes(o.message_id) && o.state === 'pending') {
          o.state = 'blocked';
          o.reason = 'coalesced_digest';
        }
      }
      return { rows: [], rowCount: ids.length };
    }
    if (normalized.startsWith('INSERT INTO messages(')) {
      messages.push({
        id: String(params[0]),
        text: String(params[2]),
        stream_id: String(params[5]),
        hidden_at: null,
      });
      return { rows: [], rowCount: 1 };
    }
    if (normalized.startsWith('INSERT INTO channel_outbox(')) {
      outbox.push({
        message_id: String(params[0]),
        source_id: String(params[1]),
        state: 'pending',
        reason: null,
      });
      return { rows: [], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  }

  const fakePool = {
    query: mockQuery,
    connect: async () => ({ query: mockQuery, release: () => {} }),
  } as unknown as Parameters<typeof createPlatformSync>[0]['pool'];

  const sync = createPlatformSync({
    pool: fakePool,
    ownerId,
    client: {
      login: async () => {
        throw new Error('unused');
      },
      redeem: async () => {
        throw new Error('unused');
      },
      fetchSubscriptions: async () => {
        throw new Error('unused');
      },
      heartbeat: async () => ({
        seatId,
        tenantId,
        seatStatus: 'active',
        tenantStatus: 'active',
        quotaPool: null,
        pendingInboxCount: 1,
        versions: [{ subscriptionId: subId, version: 1, status: 'active' }],
      }),
      fetchInbox: async () =>
        batch === 1
          ? { unacknowledgedItems: [item1], allPendingItems: [item1] }
          : { unacknowledgedItems: [item2], allPendingItems: [item1, item2] },
      ackInbox: async ({ itemIds }) => {
        ackedIds.push(...itemIds);
      },
      logout: async () => {},
    },
    grantVault: {
      read: async () => ({ value: 'token-123' }),
      put: async () => {},
      remove: async () => {},
    } as unknown as Parameters<typeof createPlatformSync>[0]['grantVault'],
    bots: {
      upsertPlatformBot: async () => ({
        id: botId,
        created: false,
        previousVersion: 1,
        defaultArtifactId: null,
      }),
      setPlatformSubscriptionStatus: async () => {},
      isolatePlatformBots: async () => ({ botIds: [], artifactIds: [] }),
    },
    discovered: {
      upsertPlatformMcp: async () => randomUUID(),
      disablePlatformMcp: async () => {},
    },
  });

  const first = await sync.checkHeartbeat();
  assert.equal(first.inboxDelivered, 1);
  assert.equal(messages.length, 1);
  assert.ok(messages[0].text.includes('PO-2026-2001'));
  assert.equal(outbox[0].state, 'pending');
  assert.deepEqual(ackedIds, [item1.id]);

  batch = 2;
  const second = await sync.checkHeartbeat();
  assert.equal(second.inboxDelivered, 1);
  assert.equal(messages.length, 2);
  assert.ok(messages[0].hidden_at !== null);
  assert.equal(outbox[0].state, 'blocked');
  assert.equal(outbox[0].reason, 'coalesced_digest');
  assert.equal(messages[1].hidden_at, null);
  assert.ok(messages[1].text.includes('汇总'));
  assert.ok(messages[1].text.includes('PO-2026-2001'));
  assert.ok(messages[1].text.includes('PO-2026-2002'));
  assert.equal(outbox[1].state, 'pending');
  assert.deepEqual(ackedIds, [item1.id, item2.id]);
});

function buildMinimalPdfBuffer(text: string): Uint8Array {
  const safe = text.replace(/[()\\]/g, '');
  const stream = `BT /F1 12 Tf 20 100 Td (${safe}) Tj ET`;
  const parts: string[] = [];
  const offsets: number[] = [0];
  let cursor = 0;
  const push = (chunk: string) => {
    parts.push(chunk);
    cursor += Buffer.byteLength(chunk, 'utf8');
  };
  push('%PDF-1.4\n');
  const objs = [
    '1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n',
    '2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj\n',
    '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n',
    `4 0 obj<</Length ${Buffer.byteLength(stream, 'utf8')}>>stream\n${stream}\nendstream\nendobj\n`,
    '5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\n',
  ];
  for (const obj of objs) {
    offsets.push(cursor);
    push(obj);
  }
  const xrefStart = cursor;
  push(`xref\n0 ${objs.length + 1}\n`);
  push('0000000000 65535 f \n');
  for (let i = 1; i <= objs.length; i += 1) {
    push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  push(`trailer<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${xrefStart}\n%%EOF`);
  return new Uint8Array(Buffer.from(parts.join(''), 'utf8'));
}

function buildMinimalDocxBuffer(paragraph: string): Uint8Array {
  const escaped = paragraph
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
  const contentTypes =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '</Types>';
  const rels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '</Relationships>';
  const documentXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    `<w:body><w:p><w:r><w:t>${escaped}</w:t></w:r></w:p></w:body></w:document>`;
  return zipSync({
    '[Content_Types].xml': strToU8(contentTypes),
    '_rels/.rels': strToU8(rels),
    'word/document.xml': strToU8(documentXml),
  });
}

test('createOfficeDocuments parses and builds XLSX, CSV, PDF, and DOCX natively without Docker', async () => {
  const office = createOfficeDocuments();
  assert.equal(office.isSupportedOfficeFile('report.xlsx'), true);
  assert.equal(office.isSupportedOfficeFile('quote.PDF'), true);
  assert.equal(office.isSupportedOfficeFile('contract.docx'), true);
  assert.equal(office.isSupportedOfficeFile('items.csv'), true);
  assert.equal(office.isSupportedOfficeFile('notes.bin'), false);

  const xlsxBytes = await office.buildSpreadsheet({
    format: 'xlsx',
    sheets: [
      {
        name: 'Orders:2026',
        columns: ['单号', '供应商', '金额'],
        rows: [
          ['PO-1', '京东企业购', 1200],
          ['PO-2', '西昊办公', 6396],
          ['PO-3', '飞书企业版', 12800],
        ],
      },
      {
        name: 'Summary',
        columns: ['指标', '值'],
        rows: [['总计', 20396]],
      },
    ],
  });
  const parsedXlsx = await office.parseDocument({
    name: 'procurement.xlsx',
    bytes: xlsxBytes,
    sheet: 'Orders_2026',
    maxRows: 2,
  });
  assert.equal(parsedXlsx.format, 'xlsx');
  assert.equal(parsedXlsx.sheets?.length, 1);
  assert.equal(parsedXlsx.sheets?.[0].totalRows, 3);
  assert.equal(parsedXlsx.sheets?.[0].rows.length, 2);
  assert.equal(parsedXlsx.sheets?.[0].truncated, true);
  assert.equal(parsedXlsx.truncated, true);
  assert.ok(parsedXlsx.text.includes('PO-1'));
  assert.ok(!parsedXlsx.text.includes('PO-3'));

  const csvBytes = await office.buildSpreadsheet({
    format: 'csv',
    sheets: [
      {
        columns: ['SKU', 'Qty'],
        rows: [['A-100', 5]],
      },
    ],
  });
  const parsedCsv = await office.parseDocument({ name: 'stock.csv', bytes: csvBytes });
  assert.equal(parsedCsv.format, 'csv');
  assert.ok(parsedCsv.text.includes('A-100'));

  const pdfParsed = await office.parseDocument({
    name: 'invoice.pdf',
    bytes: buildMinimalPdfBuffer('Invoice PO-2026-9901'),
  });
  assert.equal(pdfParsed.format, 'pdf');
  assert.equal(pdfParsed.pageCount, 1);
  assert.ok(pdfParsed.text.includes('PO-2026-9901'));

  const docxParsed = await office.parseDocument({
    name: 'contract.docx',
    bytes: buildMinimalDocxBuffer('采购合同编号 HT-2026-88'),
  });
  assert.equal(docxParsed.format, 'docx');
  assert.ok(docxParsed.text.includes('HT-2026-88'));
});

test('local-files integrates native office read and spreadsheet write within Owner boundaries', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'nod-m3-office-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const home = join(root, 'home');
  const data = join(root, 'data');
  const docs = join(home, 'Documents');
  const blocked = join(docs, 'PrivateKeepOut');
  const outside = join(root, 'outside');
  await mkdir(blocked, { recursive: true });
  await mkdir(data, { recursive: true });
  await mkdir(outside, { recursive: true });

  const trashed: string[] = [];
  const fakePool = {
    query: async (sql: string) => {
      if (sql.includes('local_files_enabled')) {
        return { rows: [{ local_files_enabled: true }], rowCount: 1 };
      }
      if (sql.includes('local_keep_out')) {
        return { rows: [{ local_keep_out: [blocked] }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as pg.Pool;

  const office = createOfficeDocuments();
  const files = createLocalFiles(fakePool, 'owner-m3', {
    dataRoot: data,
    home,
    available: true,
    office,
    trash: {
      ready: async () => true,
      put: async (targetPath: string) => {
        trashed.push(targetPath);
        await rm(targetPath, { force: true });
      },
    },
  });

  const xlsxPath = join(docs, 'orders.xlsx');
  const writeRes = (await files.execute('LOCAL_FILES_WRITE_SPREADSHEET', {
    path: xlsxPath,
    sheets: [
      {
        name: 'Orders',
        columns: ['OrderNo', 'Amount'],
        rows: [['PO-M3-1', 4200]],
      },
    ],
  })) as { written: string; format: string; sheets: number };
  assert.equal(writeRes.written, xlsxPath);
  assert.equal(writeRes.format, 'xlsx');
  assert.equal(writeRes.sheets, 1);

  await assert.rejects(
    files.execute('LOCAL_FILES_WRITE_SPREADSHEET', {
      path: xlsxPath,
      sheets: [{ rows: [['PO-M3-2', 5000]] }],
    }),
    /already exists/,
  );

  const overwriteRes = (await files.execute('LOCAL_FILES_WRITE_SPREADSHEET', {
    path: xlsxPath,
    overwrite: true,
    sheets: [
      {
        name: 'Orders',
        columns: ['OrderNo', 'Amount'],
        rows: [['PO-M3-2', 9800]],
      },
    ],
  })) as { previousVersion?: string };
  assert.equal(overwriteRes.previousVersion, 'moved to the Trash');
  assert.equal(trashed.length, 1);
  assert.ok((await readFile(xlsxPath)).byteLength > 0);

  const readPrepared = await files.prepare('LOCAL_FILES_READ', { path: xlsxPath });
  const readRes = (await files.execute('LOCAL_FILES_READ', readPrepared)) as {
    format: string;
    text: string;
  };
  assert.equal(readRes.format, 'xlsx');
  assert.ok(readRes.text.includes('PO-M3-2'));
  await assert.rejects(files.execute('LOCAL_FILES_READ', { path: xlsxPath }), /no checked version/);

  const pdfPath = join(docs, 'invoice.pdf');
  await writeFile(pdfPath, buildMinimalPdfBuffer('PDF-M3-7788'));
  const pdfRead = (await files.execute(
    'LOCAL_FILES_READ',
    await files.prepare('LOCAL_FILES_READ', { path: pdfPath }),
  )) as { format: string; text: string };
  assert.equal(pdfRead.format, 'pdf');
  assert.ok(pdfRead.text.includes('PDF-M3-7788'));

  const docxPath = join(docs, 'memo.docx');
  await writeFile(docxPath, buildMinimalDocxBuffer('DOCX-M3-9900'));
  const docxRead = (await files.execute(
    'LOCAL_FILES_READ',
    await files.prepare('LOCAL_FILES_READ', { path: docxPath }),
  )) as { format: string; text: string };
  assert.equal(docxRead.format, 'docx');
  assert.ok(docxRead.text.includes('DOCX-M3-9900'));

  await assert.rejects(
    files.execute('LOCAL_FILES_WRITE_SPREADSHEET', {
      path: join(outside, 'escape.xlsx'),
      sheets: [{ rows: [['x']] }],
    }),
    /outside your home/,
  );
  await assert.rejects(
    files.execute('LOCAL_FILES_WRITE_SPREADSHEET', {
      path: join(blocked, 'secret.xlsx'),
      sheets: [{ rows: [['x']] }],
    }),
    /keep out/,
  );
  await assert.rejects(
    files.execute('LOCAL_FILES_WRITE_SPREADSHEET', {
      path: join(docs, 'bad.exe'),
      sheets: [{ rows: [['x']] }],
    }),
    /xlsx or \.csv/,
  );
  const envPath = join(docs, '.env');
  await writeFile(envPath, 'SECRET=1');
  await assert.rejects(files.prepare('LOCAL_FILES_READ', { path: envPath }), /outside your home/);
});

test('multi-agent store supports self-serve local-computer subscriptions, skips empty MCP, and built-in-demo handles trust checks and tool calls', async () => {
  const store = createMemoryPlatformStore('test-store-secret-key-32-bytes!!!!');
  await seedPlatformDefaults(store, {
    baseUrl: 'http://127.0.0.1:4410',
    domainMcpSecret: 'store-demo-mcp-secret',
  });
  const app = await createPlatformApp({
    store,
    publicBaseUrl: () => 'http://127.0.0.1:4410',
    domainMcpSecret: 'store-demo-mcp-secret',
  });
  await app.ready();

  const catalogRes = await app.inject({ method: 'GET', url: '/api/v1/store/assistants' });
  assert.equal(catalogRes.statusCode, 200);
  const catalog = (
    catalogRes.json() as { assistants: Array<{ id: string; slug: string; capabilities: string[] }> }
  ).assistants;
  assert.equal(catalog.length, 5);
  const bySlug = new Map(catalog.map((item) => [item.slug, item]));
  assert.ok(bySlug.get('local-office-steward')?.capabilities.includes('local_files'));
  assert.ok(bySlug.get('desktop-app-operator')?.capabilities.includes('computer_use'));
  assert.ok(bySlug.get('chrome-web-operator')?.capabilities.includes('chrome_browser'));
  assert.ok(bySlug.get('finance-invoice-auditor')?.capabilities.includes('office_docs'));
  assert.ok(bySlug.get('procurement-desk')?.capabilities.includes('cloud_mcp'));

  const loginRes = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: {
      email: 'demo@customer.local',
      password: 'Demo123456!',
      clientType: 'nod_desktop',
    },
  });
  assert.equal(loginRes.statusCode, 200);
  const userA = loginRes.json() as {
    token: string;
    sync: { user: { id: string; email: string; name: string; role: 'customer' } };
  };

  const registerB = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/register',
    payload: { email: 'other@customer.local', password: 'StrongPassword1!', name: 'Other User' },
  });
  assert.equal(registerB.statusCode, 200);
  const userB = registerB.json() as { token: string };

  const mcpRegisteredFor: string[] = [];
  const botsBySub = new Map<string, { id: string; assistantId: string }>();
  let accountRow: Record<string, unknown> | null = {
    owner_id: 'owner-store-test',
    platform_url: 'http://127.0.0.1:4410',
    user_id: userA.sync.user.id,
    user_email: userA.sync.user.email,
    user_name: userA.sync.user.name,
    user_role: 'customer',
    tenant_id: null,
    tenant_name: null,
    seat_role: 'admin',
    quota_pool: null,
    model_connection_id: null,
    synced_at: new Date(),
  };
  let savedToken: string | null = userA.token;
  const threadId = randomUUID();
  const mockQuery = async (sql: string) => {
    const normalized = sql.replace(/\s+/g, ' ').trim();
    if (normalized === 'BEGIN' || normalized === 'COMMIT' || normalized === 'ROLLBACK') {
      return { rows: [], rowCount: 0 };
    }
    if (normalized.startsWith('SELECT * FROM platform_account')) {
      return { rows: accountRow ? [accountRow] : [], rowCount: accountRow ? 1 : 0 };
    }
    if (normalized.startsWith('SELECT id FROM threads WHERE owner_id=$1')) {
      return { rows: [{ id: threadId }], rowCount: 1 };
    }
    if (normalized.startsWith('SELECT id,platform_subscription_id FROM bots')) {
      const rows = [...botsBySub.entries()].map(([subId, info]) => ({
        id: info.id,
        platform_subscription_id: subId,
      }));
      return { rows, rowCount: rows.length };
    }
    if (normalized.startsWith('SELECT count(*)::int AS n FROM bots')) {
      return { rows: [{ n: botsBySub.size }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  };
  const fakePool = {
    query: mockQuery,
    connect: async () => ({ query: mockQuery, release: () => {} }),
  } as unknown as Parameters<typeof createPlatformSync>[0]['pool'];

  const client = createPlatformDirectoryClient({
    fetchImpl: async (input, init) => {
      const target = new URL(
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
      );
      const headers: Record<string, string> = {};
      new Headers(init?.headers).forEach((value, key) => {
        headers[key] = value;
      });
      const res = await app.inject({
        method: (init?.method ?? 'GET') as 'GET' | 'POST',
        url: `${target.pathname}${target.search}`,
        headers,
        payload: init?.body ? String(init.body) : undefined,
      });
      return new Response(res.body, {
        status: res.statusCode,
        headers: { 'content-type': 'application/json' },
      });
    },
  });

  const sync = createPlatformSync({
    pool: fakePool,
    ownerId: 'owner-store-test',
    client,
    grantVault: {
      read: async () => ({ value: savedToken! }),
      put: async (_id: string, value: string) => {
        savedToken = value;
      },
      remove: async () => {
        savedToken = null;
      },
    } as unknown as Parameters<typeof createPlatformSync>[0]['grantVault'],
    bots: {
      upsertPlatformBot: async (_tx, input) => {
        const existing = botsBySub.get(input.subscriptionId);
        const id = existing?.id ?? randomUUID();
        botsBySub.set(input.subscriptionId, { id, assistantId: input.assistantId });
        return { id, created: !existing, previousVersion: null, defaultArtifactId: null };
      },
      setPlatformSubscriptionStatus: async () => {},
      isolatePlatformBots: async () => ({ botIds: [], artifactIds: [] }),
    },
    discovered: {
      upsertPlatformMcp: async (input) => {
        mcpRegisteredFor.push(input.serviceSlug);
        return randomUUID();
      },
      disablePlatformMcp: async () => {},
    },
    storeArtifact: async () =>
      ({ id: randomUUID() }) as Awaited<
        ReturnType<typeof import('../src/server/artifacts.ts').localArtifacts.storeArtifact>
      >,
    deleteArtifacts: async () => {},
  });

  const initialStore = await sync.listStore();
  assert.equal(initialStore.connected, true);
  assert.equal(initialStore.assistants.length, 5);
  const desktopItemBefore = initialStore.assistants.find(
    (item) => item.slug === 'desktop-app-operator',
  )!;
  assert.equal(desktopItemBefore.subscribed, false);

  const subRes = await sync.subscribeAssistant(desktopItemBefore.id);
  const desktopItemAfter = subRes.store.assistants.find(
    (item) => item.slug === 'desktop-app-operator',
  )!;
  assert.equal(desktopItemAfter.subscribed, true);
  assert.ok(desktopItemAfter.subscriptionId);
  assert.ok(desktopItemAfter.localBotId);
  assert.ok(!mcpRegisteredFor.includes('platform-desktop-app-operator'));
  assert.ok(mcpRegisteredFor.includes('platform-procurement-desk'));

  const crossUnsub = await app.inject({
    method: 'POST',
    url: `/api/v1/me/subscriptions/${desktopItemAfter.subscriptionId}/unsubscribe`,
    headers: { authorization: `Bearer ${userB.token}` },
  });
  assert.equal(crossUnsub.statusCode, 404);

  const unsubRes = await sync.unsubscribeAssistant(desktopItemAfter.subscriptionId!);
  assert.equal(
    unsubRes.store.assistants.find((item) => item.slug === 'desktop-app-operator')?.subscribed,
    false,
  );

  const resubRes = await sync.subscribeAssistant(desktopItemBefore.id);
  assert.equal(
    resubRes.store.assistants.find((item) => item.slug === 'desktop-app-operator')?.subscribed,
    true,
  );

  await store.updateSubscription(desktopItemAfter.subscriptionId!, { status: 'suspended' });
  const opSuspendedRes = await app.inject({
    method: 'POST',
    url: '/api/v1/me/subscriptions',
    headers: { authorization: `Bearer ${userA.token}` },
    payload: { assistantId: desktopItemBefore.id },
  });
  assert.equal(opSuspendedRes.statusCode, 403);
  assert.equal((opSuspendedRes.json() as { code?: string }).code, 'subscription_suspended');

  const trustCheckRes = await app.inject({
    method: 'POST',
    url: '/api/v1/gateway/openai/v1/chat/completions',
    headers: { authorization: `Bearer ${userA.token}` },
    payload: {
      model: 'nod-platform-coordinator',
      messages: [
        {
          role: 'system',
          content: 'You decide whether an AI assistant may run one action for its user now.',
        },
        { role: 'user', content: 'delete file' },
      ],
    },
  });
  assert.equal(trustCheckRes.statusCode, 200);
  const trustContent = (
    trustCheckRes.json() as { choices: Array<{ message: { content: string } }> }
  ).choices[0].message.content;
  assert.deepEqual(JSON.parse(trustContent), { run: false });

  const searchRes = await app.inject({
    method: 'POST',
    url: '/api/v1/gateway/openai/v1/chat/completions',
    headers: { authorization: `Bearer ${userA.token}` },
    payload: {
      model: 'nod-platform-coordinator',
      stream: true,
      tools: [{ type: 'function', function: { name: 'nod_tool_search', parameters: {} } }],
      messages: [{ role: 'user', content: '帮我列出桌面 ~/Desktop 里有哪些文件' }],
    },
  });
  assert.equal(searchRes.statusCode, 200);
  assert.ok(searchRes.body.includes('nod_tool_search'));
  assert.ok(searchRes.body.includes('finish_reason":"tool_calls"'));

  const filesCallRes = await app.inject({
    method: 'POST',
    url: '/api/v1/gateway/openai/v1/chat/completions',
    headers: { authorization: `Bearer ${userA.token}` },
    payload: {
      model: 'nod-platform-coordinator',
      tools: [
        { type: 'function', function: { name: 'nod_tool_search', parameters: {} } },
        { type: 'function', function: { name: 'files', parameters: {} } },
      ],
      messages: [
        { role: 'user', content: '帮我列出桌面 ~/Desktop 里有哪些文件' },
        {
          role: 'assistant',
          content: null,
          tool_calls: [
            {
              id: 'call_1',
              type: 'function',
              function: { name: 'nod_tool_search', arguments: '{"query":"files","limit":2}' },
            },
          ],
        },
        { role: 'tool', tool_call_id: 'call_1', content: 'Loaded files tool' },
      ],
    },
  });
  assert.equal(filesCallRes.statusCode, 200);
  const filesToolCall = (
    filesCallRes.json() as {
      choices: Array<{
        message: { tool_calls?: Array<{ function: { name: string; arguments: string } }> };
      }>;
    }
  ).choices[0].message.tool_calls?.[0];
  assert.equal(filesToolCall?.function.name, 'files');
  assert.deepEqual(JSON.parse(filesToolCall!.function.arguments), {
    action: 'list',
    path: '~/Desktop',
  });

  await app.close();
});
