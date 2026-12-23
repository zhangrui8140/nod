import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import { createPlatformApp } from '../platform/server/app.ts';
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
    });
    const publicSubs = await store.listUserSubscriptions(user.id, 'http://127.0.0.1:4410');
    assert.equal(publicSubs.length, 1);
    assert.equal(JSON.stringify(publicSubs).includes(CANARY_PROMPT), false);
    assert.equal(
      (await store.resolveActiveSubscriptionContext(sub.id, user.id))?.version.systemPrompt,
      CANARY_PROMPT,
    );
  },
);
