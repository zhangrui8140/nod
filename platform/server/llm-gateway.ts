import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type {
  PlatformSeatRole,
  PlatformTenantPolicyProfile,
  PlatformUserSummary,
} from '../../src/shared/platform-contracts.ts';
import type { PlatformSkill, PlatformStore } from './store.ts';

function bearerToken(request: FastifyRequest): string | null {
  const header = request.headers.authorization;
  if (!header?.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  return token || null;
}

function buildInjectedSystemPrompt(
  assistantName: string,
  systemPrompt: string,
  skills: PlatformSkill[],
  context?: {
    seatRole?: PlatformSeatRole;
    policy?: PlatformTenantPolicyProfile | null;
  },
) {
  const parts = [`[PLATFORM_MANAGED_ASSISTANT: ${assistantName}]`, systemPrompt.trim()];
  if (skills.length) {
    parts.push('Domain SOP Skills (confidential server-side instructions):');
    for (const skill of skills) {
      parts.push(`## Skill: ${skill.name}\n${skill.description}\n${skill.body}`);
    }
  }
  if (context?.seatRole || context?.policy) {
    const governance: string[] = ['Tenant Governance Profile (confidential server-side rules):'];
    if (context.seatRole) {
      governance.push(`- Current seat role: ${context.seatRole}`);
    }
    if (context.policy) {
      governance.push(
        `- Approval threshold requiring budget-source note: ${context.policy.approvalThresholdCny} CNY`,
      );
      if (context.policy.enforceApprovedSuppliers) {
        const list = context.policy.approvedSuppliers.length
          ? context.policy.approvedSuppliers.join(', ')
          : '(none configured)';
        governance.push(`- Strictly enforce approved suppliers whitelist: ${list}`);
      } else if (context.policy.approvedSuppliers.length) {
        governance.push(
          `- Preferred approved suppliers: ${context.policy.approvedSuppliers.join(', ')}`,
        );
      }
      if (context.policy.extraNotes) {
        governance.push(`- Additional compliance notes: ${context.policy.extraNotes}`);
      }
    }
    parts.push(governance.join('\n'));
  }
  parts.push(
    [
      'Nod Local Computer Runtime Protocol:',
      '- In the Nod Desktop app, lazy local tools (`files`, `computer`, `share_file`) are loaded on demand via `nod_tool_search` (for example `nod_tool_search({"query":"files"})` or `nod_tool_search({"query":"computer"})`) when not already present in `tools`. `chrome` and `apps` are available directly when enabled.',
      '- Call `files`, `computer`, `chrome`, or `share_file` directly without pre-asking in plain text. Nod’s local trust check automatically prompts the owner for confirmation when required.',
      '- If the runtime reports that it cannot reach the owner’s computer, explain that local files, desktop app control, and personal Chrome access run in the Nod Desktop app.',
    ].join('\n'),
  );
  return parts.filter(Boolean).join('\n\n');
}

function estimateTokens(value: unknown): number {
  const text = typeof value === 'string' ? value : JSON.stringify(value ?? '');
  return Math.max(1, Math.ceil(text.length / 4));
}

function scrubSecret(text: string, secret: string): string {
  if (!secret) return text;
  return text.replaceAll(secret, '[REDACTED]');
}

type DemoMessage = {
  role?: string;
  content?: unknown;
  tool_calls?: Array<{ id?: string; function?: { name?: string; arguments?: string } }>;
};

type DemoToolCall = {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
};

function extractToolNames(rawTools: unknown): Set<string> {
  const names = new Set<string>();
  if (!Array.isArray(rawTools)) return names;
  for (const item of rawTools) {
    const fn = (item as { function?: { name?: unknown }; name?: unknown })?.function;
    const name = typeof fn?.name === 'string' ? fn.name : (item as { name?: unknown })?.name;
    if (typeof name === 'string' && name) names.add(name);
  }
  return names;
}

function messageText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        const text = (part as { text?: unknown })?.text;
        return typeof text === 'string' ? text : '';
      })
      .join('\n');
  }
  return content ? JSON.stringify(content) : '';
}

function buildDemoDecision(
  modelId: string,
  assistantName: string,
  messages: DemoMessage[],
  rawTools: unknown,
): { content?: string; toolCalls?: DemoToolCall[] } {
  const sysText = messages
    .filter((item) => item.role === 'system' || item.role === 'developer')
    .map((item) => messageText(item.content))
    .join('\n');
  const lastUser = [...messages].reverse().find((item) => item.role === 'user');
  const userText = messageText(lastUser?.content);

  if (sysText.includes('You decide whether an AI assistant may run one action for its user now.')) {
    return { content: '{"run":false}' };
  }
  if (
    sysText.includes(
      'Decide whether one proposed connected-app action only reads existing information.',
    )
  ) {
    return { content: '{"readOnly":false}' };
  }
  if (
    sysText.includes(
      "You read one message a user sent in reply to an assistant's yes or no question",
    )
  ) {
    const trimmed = userText.trim().toLowerCase();
    if (/^(yes|y|ok|是|确认|同意|允许|好|好的)$/.test(trimmed)) {
      return { content: '{"answer":"yes"}' };
    }
    if (/^(no|n|否|取消|拒绝|不要|不允许)$/.test(trimmed)) {
      return { content: '{"answer":"no"}' };
    }
    return { content: '{"answer":"other"}' };
  }
  if (sysText.includes('Classify the primary purpose of the supplied request.')) {
    return { content: '{"task_type":"other"}' };
  }

  const toolNames = extractToolNames(rawTools);
  const lastNonSystem = [...messages].reverse().find((item) => item.role !== 'system');
  const wantsFiles =
    /桌面|下载|文件|目录|文件夹|表格|文档|excel|xlsx|pdf|desktop|download|folder|file/i.test(
      userText,
    );
  const targetDir = /下载|download/i.test(userText) ? '~/Downloads' : '~/Desktop';
  const wantsComputer =
    /运行.*(软件|程序|应用)|桌面软件|电脑.*(软件|应用|窗口)|打开.*软件|记事本|running app|desktop app|notepad/i.test(
      userText,
    );
  const wantsChrome = /chrome|浏览器|标签页|网页/i.test(userText);

  if (lastNonSystem?.role === 'tool') {
    const toolIndex = messages.lastIndexOf(lastNonSystem);
    const prevAssistant = toolIndex > 0 ? messages[toolIndex - 1] : undefined;
    const prevCallName = prevAssistant?.tool_calls?.[0]?.function?.name ?? '';
    if (prevCallName === 'nod_tool_search') {
      if (wantsFiles && toolNames.has('files')) {
        return {
          toolCalls: [
            {
              id: `call_demo_${randomUUID().slice(0, 8)}`,
              type: 'function',
              function: {
                name: 'files',
                arguments: JSON.stringify({ action: 'list', path: targetDir }),
              },
            },
          ],
        };
      }
      if (wantsComputer && toolNames.has('computer')) {
        return {
          toolCalls: [
            {
              id: `call_demo_${randomUUID().slice(0, 8)}`,
              type: 'function',
              function: {
                name: 'computer',
                arguments: JSON.stringify({ action: 'apps' }),
              },
            },
          ],
        };
      }
    }
    const toolOutput = messageText(lastNonSystem.content).slice(0, 1200);
    return {
      content: `[${assistantName}] 本地工具执行结果：\n${toolOutput}`,
    };
  }

  if (toolNames.size > 0) {
    if (wantsFiles) {
      if (toolNames.has('files')) {
        return {
          toolCalls: [
            {
              id: `call_demo_${randomUUID().slice(0, 8)}`,
              type: 'function',
              function: {
                name: 'files',
                arguments: JSON.stringify({ action: 'list', path: targetDir }),
              },
            },
          ],
        };
      }
      if (toolNames.has('nod_tool_search')) {
        return {
          toolCalls: [
            {
              id: `call_demo_${randomUUID().slice(0, 8)}`,
              type: 'function',
              function: {
                name: 'nod_tool_search',
                arguments: JSON.stringify({ query: 'files', limit: 2 }),
              },
            },
          ],
        };
      }
    } else if (wantsComputer) {
      if (toolNames.has('computer')) {
        return {
          toolCalls: [
            {
              id: `call_demo_${randomUUID().slice(0, 8)}`,
              type: 'function',
              function: {
                name: 'computer',
                arguments: JSON.stringify({ action: 'apps' }),
              },
            },
          ],
        };
      }
      if (toolNames.has('nod_tool_search')) {
        return {
          toolCalls: [
            {
              id: `call_demo_${randomUUID().slice(0, 8)}`,
              type: 'function',
              function: {
                name: 'nod_tool_search',
                arguments: JSON.stringify({ query: 'computer', limit: 2 }),
              },
            },
          ],
        };
      }
    } else if (wantsChrome && toolNames.has('chrome')) {
      return {
        toolCalls: [
          {
            id: `call_demo_${randomUUID().slice(0, 8)}`,
            type: 'function',
            function: {
              name: 'chrome',
              arguments: JSON.stringify({ action: 'status' }),
            },
          },
        ],
      };
    }
  }

  return {
    content: `[${assistantName}] 已收到你的指令：${userText.slice(0, 200)}。当前平台连接为演示模型路由（${modelId}），配置真实上游模型渠道后即可执行完整推理。`,
  };
}

function sendDemoCompletion(
  reply: FastifyReply,
  isStream: boolean,
  responseHeaders: Record<string, string>,
  modelId: string,
  assistantName: string,
  messages: DemoMessage[],
  rawTools: unknown,
) {
  const decision = buildDemoDecision(modelId, assistantName, messages, rawTools);
  const id = `chatcmpl-demo-${randomUUID().slice(0, 12)}`;
  const created = Math.floor(Date.now() / 1000);
  const promptTokens = estimateTokens(messages);
  const completionTokens = decision.toolCalls ? 24 : 28;
  const usage = {
    prompt_tokens: promptTokens,
    completion_tokens: completionTokens,
    total_tokens: promptTokens + completionTokens,
  };
  const finishReason = decision.toolCalls ? 'tool_calls' : 'stop';
  const payload = {
    id,
    object: 'chat.completion',
    created,
    model: modelId,
    choices: [
      {
        index: 0,
        message: decision.toolCalls
          ? { role: 'assistant', content: null, tool_calls: decision.toolCalls }
          : { role: 'assistant', content: decision.content ?? '' },
        finish_reason: finishReason,
      },
    ],
    usage,
  };
  if (!isStream) return { usage, payload };
  reply.raw.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
    ...responseHeaders,
  });
  const chunk = {
    id,
    object: 'chat.completion.chunk',
    created,
    model: modelId,
    choices: [
      {
        index: 0,
        delta: decision.toolCalls
          ? {
              role: 'assistant',
              tool_calls: decision.toolCalls.map((call, index) => ({ index, ...call })),
            }
          : { role: 'assistant', content: decision.content ?? '' },
        finish_reason: null,
      },
    ],
  };
  reply.raw.write(`data: ${JSON.stringify(chunk)}\n\n`);
  const done = {
    id,
    object: 'chat.completion.chunk',
    created,
    model: modelId,
    choices: [{ index: 0, delta: {}, finish_reason: finishReason }],
    usage,
  };
  reply.raw.write(`data: ${JSON.stringify(done)}\n\n`);
  reply.raw.write('data: [DONE]\n\n');
  reply.raw.end();
  return { usage, payload: undefined };
}

export function registerLlmGateway(
  app: FastifyInstance,
  options: {
    store: PlatformStore;
    coordinatorModelId: string;
    platformBaseUrl: () => string;
    upstreamFetch?: typeof fetch;
  },
) {
  const fetcher = options.upstreamFetch ?? fetch;

  async function requireAuth(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<PlatformUserSummary | null> {
    const token = bearerToken(request);
    if (!token) {
      await reply.code(401).send({ error: { message: 'Missing platform Bearer token.' } });
      return null;
    }
    const user = await options.store.resolveSession(token);
    if (!user) {
      await reply.code(401).send({ error: { message: 'Invalid or expired platform session.' } });
      return null;
    }
    return user;
  }

  app.get('/api/v1/gateway/openai/v1/models', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (user.seatStatus === 'revoked') {
      return reply.code(403).send({
        error: { message: 'This seat has been revoked.', code: 'seat_revoked' },
      });
    }
    const subscriptions = await options.store.listUserSubscriptions(
      user.id,
      options.platformBaseUrl(),
    );
    const activeSubs = subscriptions.filter((sub) => sub.status === 'active');
    const created = Math.floor(Date.now() / 1000);
    const data = [
      ...(user.role === 'admin' || activeSubs.length
        ? [
            {
              id: options.coordinatorModelId,
              object: 'model',
              created,
              owned_by: 'nod-platform',
            },
          ]
        : []),
      ...activeSubs.map((sub) => ({
        id: sub.modelId,
        object: 'model',
        created,
        owned_by: 'nod-platform',
      })),
    ];
    return { object: 'list', data };
  });

  app.post('/api/v1/gateway/openai/v1/chat/completions', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (user.seatStatus === 'revoked') {
      await options.store.recordUsage({
        subscriptionId: null,
        tenantId: user.tenantId ?? null,
        userId: user.id,
        assistantVersionId: null,
        kind: 'llm',
        statusCode: 403,
      });
      return reply.code(403).send({
        error: { message: 'This seat has been revoked.', code: 'seat_revoked' },
      });
    }
    const tenant = user.tenantId ? await options.store.getTenantById(user.tenantId) : null;
    if (user.role === 'customer' && (!tenant || tenant.status !== 'active')) {
      await options.store.recordUsage({
        subscriptionId: null,
        tenantId: user.tenantId ?? null,
        userId: user.id,
        assistantVersionId: null,
        kind: 'llm',
        statusCode: 403,
      });
      return reply.code(403).send({
        error: { message: 'Tenant account is suspended or unavailable.', code: 'tenant_suspended' },
      });
    }
    const body = (request.body ?? {}) as Record<string, unknown>;
    const requestedModel = String(body.model ?? '');
    const clientMessages = Array.isArray(body.messages)
      ? (body.messages as Array<{ role?: string; content?: unknown }>)
      : [];
    const isStream = body.stream === true;
    const lastNonSystem = [...clientMessages].reverse().find((item) => item.role !== 'system');
    const isContinuation =
      lastNonSystem?.role === 'tool' ||
      lastNonSystem?.role === 'function' ||
      request.headers['x-nod-turn-continuation'] === '1';
    const quotaLimitFor = (baseLimit: number) =>
      isContinuation ? Math.ceil(baseLimit * 1.05) : baseLimit;

    let subscriptionId: string | null = null;
    let assistantVersionId: string | null = null;
    let assistantVersionNumber: number | null = null;
    let assistantName = 'Nod Platform Coordinator';
    let injectedSystem: string | null = null;
    let route = await options.store.getDefaultCoordinatorRoute();

    if (requestedModel.startsWith('assistant:')) {
      subscriptionId = requestedModel.slice('assistant:'.length).trim();
      const resolved = await options.store.resolveActiveSubscriptionContext(
        subscriptionId,
        user.id,
      );
      if (!resolved) {
        await options.store.recordUsage({
          subscriptionId: null,
          tenantId: user.tenantId ?? null,
          userId: user.id,
          assistantVersionId: null,
          kind: 'llm',
          statusCode: 403,
        });
        return reply.code(403).send({
          error: {
            message: 'Subscription is inactive, expired, or unavailable for this account.',
            code: 'subscription_inactive',
          },
        });
      }
      const used = tenant ? tenant.tokensUsed : resolved.subscription.tokensUsed;
      const baseQuota = tenant ? tenant.tokenQuotaMonthly : resolved.subscription.tokenQuotaMonthly;
      if (used >= quotaLimitFor(baseQuota)) {
        await options.store.recordUsage({
          subscriptionId: resolved.subscription.id,
          tenantId: user.tenantId ?? null,
          userId: user.id,
          assistantVersionId: resolved.version.id,
          kind: 'llm',
          statusCode: 429,
        });
        return reply.code(429).send({
          error: {
            message: 'Monthly subscription token quota has been reached.',
            code: 'quota_exceeded',
          },
        });
      }
      assistantVersionId = resolved.version.id;
      assistantVersionNumber = resolved.version.version;
      assistantName = resolved.version.assistantName;
      route = resolved.version.modelRoute;
      const policy = user.tenantId
        ? await options.store.getTenantPolicyProfile(user.tenantId, resolved.version.assistantId)
        : null;
      injectedSystem = buildInjectedSystemPrompt(
        resolved.version.assistantName,
        resolved.version.systemPrompt,
        resolved.version.skills,
        { seatRole: user.seatRole, policy },
      );
    } else if (requestedModel !== options.coordinatorModelId) {
      return reply.code(404).send({
        error: { message: `Model "${requestedModel}" is not available on this platform gateway.` },
      });
    } else if (user.role === 'customer') {
      const subs = await options.store.listUserSubscriptions(user.id, options.platformBaseUrl());
      if (!subs.some((sub) => sub.status === 'active')) {
        await options.store.recordUsage({
          subscriptionId: null,
          tenantId: user.tenantId ?? null,
          userId: user.id,
          assistantVersionId: null,
          kind: 'llm',
          statusCode: 403,
        });
        return reply.code(403).send({
          error: {
            message: 'An active assistant subscription is required to use the coordinator.',
            code: 'subscription_inactive',
          },
        });
      }
      if (tenant && tenant.tokensUsed >= quotaLimitFor(tenant.tokenQuotaMonthly)) {
        await options.store.recordUsage({
          subscriptionId: null,
          tenantId: tenant.id,
          userId: user.id,
          assistantVersionId: null,
          kind: 'llm',
          statusCode: 429,
        });
        return reply.code(429).send({
          error: {
            message: 'Monthly tenant token quota has been reached.',
            code: 'quota_exceeded',
          },
        });
      }
    }

    if (!route) {
      return reply.code(503).send({
        error: { message: 'No upstream model route is configured on the platform.' },
      });
    }

    const quotaStatus =
      tenant && tenant.tokensUsed >= tenant.tokenQuotaMonthly
        ? 'grace_buffer'
        : tenant &&
            tenant.tokenQuotaMonthly > 0 &&
            tenant.tokensUsed >= Math.ceil(tenant.tokenQuotaMonthly * 0.8)
          ? 'warning_80'
          : 'ok';
    const responseHeaders: Record<string, string> = {
      'x-nod-quota-status': quotaStatus,
      ...(assistantVersionNumber !== null
        ? { 'x-nod-assistant-version': String(assistantVersionNumber) }
        : {}),
    };
    for (const [key, value] of Object.entries(responseHeaders)) {
      reply.header(key, value);
    }

    if (route.provider === 'built-in-demo') {
      const result = sendDemoCompletion(
        reply,
        isStream,
        responseHeaders,
        requestedModel,
        assistantName,
        clientMessages as DemoMessage[],
        body.tools,
      );
      await options.store.recordUsage({
        subscriptionId,
        tenantId: user.tenantId ?? null,
        userId: user.id,
        assistantVersionId,
        kind: 'llm',
        inputTokens: result.usage.prompt_tokens,
        outputTokens: result.usage.completion_tokens,
        statusCode: 200,
      });
      if (!isStream) return result.payload;
      return;
    }

    const mergedMessages = injectedSystem
      ? [{ role: 'system', content: injectedSystem }, ...clientMessages]
      : clientMessages;

    const upstreamBody: Record<string, unknown> = {
      ...body,
      model: route.upstreamModelId,
      messages: mergedMessages,
      ...(isStream
        ? {
            stream_options: {
              include_usage: true,
              ...(typeof body.stream_options === 'object' && body.stream_options !== null
                ? (body.stream_options as Record<string, unknown>)
                : {}),
            },
          }
        : {}),
    };

    const upstreamUrl = `${route.baseUrl.replace(/\/+$/, '')}/chat/completions`;
    let upstreamResponse: Response;
    try {
      upstreamResponse = await fetcher(upstreamUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${route.apiKey}`,
        },
        body: JSON.stringify(upstreamBody),
        signal: AbortSignal.timeout(120_000),
      });
    } catch (error) {
      const reason = scrubSecret(
        error instanceof Error ? error.message : String(error),
        route.apiKey,
      );
      await options.store.recordUsage({
        subscriptionId,
        tenantId: user.tenantId ?? null,
        userId: user.id,
        assistantVersionId,
        kind: 'llm',
        statusCode: 502,
      });
      return reply.code(502).send({
        error: { message: `Upstream model request failed: ${reason}` },
      });
    }

    if (!upstreamResponse.ok) {
      const rawError = scrubSecret(await upstreamResponse.text(), route.apiKey);
      await options.store.recordUsage({
        subscriptionId,
        tenantId: user.tenantId ?? null,
        userId: user.id,
        assistantVersionId,
        kind: 'llm',
        statusCode: upstreamResponse.status,
      });
      return reply.code(upstreamResponse.status).send({
        error: { message: rawError || `Upstream model error (${upstreamResponse.status}).` },
      });
    }

    if (isStream && upstreamResponse.body) {
      reply.raw.writeHead(200, {
        'content-type':
          upstreamResponse.headers.get('content-type') ?? 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
        ...responseHeaders,
      });
      const reader = upstreamResponse.body.getReader();
      const decoder = new TextDecoder();
      let outputChars = 0;
      let lineBuffer = '';
      let streamPromptTokens: number | undefined;
      let streamCompletionTokens: number | undefined;
      const inspectLine = (rawLine: string) => {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) return;
        const payloadText = line.slice(5).trim();
        if (!payloadText || payloadText === '[DONE]') return;
        try {
          const event = JSON.parse(payloadText) as {
            usage?: { prompt_tokens?: number; completion_tokens?: number };
          };
          if (typeof event.usage?.prompt_tokens === 'number') {
            streamPromptTokens = event.usage.prompt_tokens;
          }
          if (typeof event.usage?.completion_tokens === 'number') {
            streamCompletionTokens = event.usage.completion_tokens;
          }
        } catch {}
      };
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          const chunk = scrubSecret(decoder.decode(value, { stream: true }), route.apiKey);
          outputChars += chunk.length;
          lineBuffer += chunk;
          const lines = lineBuffer.split(/\r?\n/);
          lineBuffer = lines.pop() ?? '';
          for (const line of lines) inspectLine(line);
          reply.raw.write(chunk);
        }
        if (lineBuffer) inspectLine(lineBuffer);
      } finally {
        reply.raw.end();
        await options.store.recordUsage({
          subscriptionId,
          tenantId: user.tenantId ?? null,
          userId: user.id,
          assistantVersionId,
          kind: 'llm',
          inputTokens: streamPromptTokens ?? estimateTokens(mergedMessages),
          outputTokens: streamCompletionTokens ?? Math.max(1, Math.ceil(outputChars / 8)),
          statusCode: 200,
        });
      }
      return;
    }

    const rawText = scrubSecret(await upstreamResponse.text(), route.apiKey);
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      return reply.code(502).send({ error: { message: 'Upstream returned invalid JSON.' } });
    }
    const usage = parsed.usage as
      { prompt_tokens?: number; completion_tokens?: number } | undefined;
    await options.store.recordUsage({
      subscriptionId,
      tenantId: user.tenantId ?? null,
      userId: user.id,
      assistantVersionId,
      kind: 'llm',
      inputTokens: usage?.prompt_tokens ?? estimateTokens(mergedMessages),
      outputTokens: usage?.completion_tokens ?? estimateTokens(parsed),
      statusCode: 200,
    });
    return { ...parsed, model: requestedModel };
  });
}
