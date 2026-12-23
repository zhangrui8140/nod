import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { PlatformUserSummary } from '../../src/shared/platform-contracts.ts';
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
) {
  const parts = [`[PLATFORM_MANAGED_ASSISTANT: ${assistantName}]`, systemPrompt.trim()];
  if (skills.length) {
    parts.push('Domain SOP Skills (confidential server-side instructions):');
    for (const skill of skills) {
      parts.push(`## Skill: ${skill.name}\n${skill.description}\n${skill.body}`);
    }
  }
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

function buildDemoReply(
  modelId: string,
  assistantName: string,
  messages: Array<{ role?: string; content?: unknown }>,
) {
  const lastUser = [...messages].reverse().find((item) => item.role === 'user');
  const raw =
    typeof lastUser?.content === 'string'
      ? lastUser.content
      : JSON.stringify(lastUser?.content ?? '');
  return {
    id: `chatcmpl-demo-${randomUUID().slice(0, 12)}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: modelId,
    choices: [
      {
        index: 0,
        message: {
          role: 'assistant',
          content: `[${assistantName}] 已收到你的指令：${raw.slice(0, 200)}。当前平台连接为演示模型路由，配置真实上游模型渠道后即可执行完整推理。`,
        },
        finish_reason: 'stop',
      },
    ],
    usage: {
      prompt_tokens: estimateTokens(messages),
      completion_tokens: 28,
      total_tokens: estimateTokens(messages) + 28,
    },
  };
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
    const subscriptions = await options.store.listUserSubscriptions(
      user.id,
      options.platformBaseUrl(),
    );
    const created = Math.floor(Date.now() / 1000);
    const data = [
      {
        id: options.coordinatorModelId,
        object: 'model',
        created,
        owned_by: 'nod-platform',
      },
      ...subscriptions
        .filter((sub) => sub.status === 'active')
        .map((sub) => ({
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
    const body = (request.body ?? {}) as Record<string, unknown>;
    const requestedModel = String(body.model ?? '');
    const clientMessages = Array.isArray(body.messages)
      ? (body.messages as Array<{ role?: string; content?: unknown }>)
      : [];
    const isStream = body.stream === true;

    let subscriptionId: string | null = null;
    let assistantVersionId: string | null = null;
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
      if (resolved.subscription.tokensUsed >= resolved.subscription.tokenQuotaMonthly) {
        await options.store.recordUsage({
          subscriptionId: resolved.subscription.id,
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
      assistantName = resolved.version.assistantName;
      route = resolved.version.modelRoute;
      injectedSystem = buildInjectedSystemPrompt(
        resolved.version.assistantName,
        resolved.version.systemPrompt,
        resolved.version.skills,
      );
    } else if (requestedModel !== options.coordinatorModelId) {
      return reply.code(404).send({
        error: { message: `Model "${requestedModel}" is not available on this platform gateway.` },
      });
    }

    if (!route) {
      return reply.code(503).send({
        error: { message: 'No upstream model route is configured on the platform.' },
      });
    }

    if (route.provider === 'built-in-demo') {
      const demoPayload = buildDemoReply(requestedModel, assistantName, clientMessages);
      await options.store.recordUsage({
        subscriptionId,
        userId: user.id,
        assistantVersionId,
        kind: 'llm',
        inputTokens: demoPayload.usage.prompt_tokens,
        outputTokens: demoPayload.usage.completion_tokens,
        statusCode: 200,
      });
      if (!isStream) return demoPayload;
      reply.raw.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      });
      const content = demoPayload.choices[0].message.content;
      const chunk = {
        id: demoPayload.id,
        object: 'chat.completion.chunk',
        created: demoPayload.created,
        model: requestedModel,
        choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: null }],
      };
      const done = {
        id: demoPayload.id,
        object: 'chat.completion.chunk',
        created: demoPayload.created,
        model: requestedModel,
        choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
        usage: demoPayload.usage,
      };
      reply.raw.write(`data: ${JSON.stringify(chunk)}\n\n`);
      reply.raw.write(`data: ${JSON.stringify(done)}\n\n`);
      reply.raw.write('data: [DONE]\n\n');
      reply.raw.end();
      return;
    }

    const mergedMessages = injectedSystem
      ? [{ role: 'system', content: injectedSystem }, ...clientMessages]
      : clientMessages;

    const upstreamBody = {
      ...body,
      model: route.upstreamModelId,
      messages: mergedMessages,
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
      });
      const reader = upstreamResponse.body.getReader();
      const decoder = new TextDecoder();
      let outputChars = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          const chunk = scrubSecret(decoder.decode(value, { stream: true }), route.apiKey);
          outputChars += chunk.length;
          reply.raw.write(chunk);
        }
      } finally {
        reply.raw.end();
        await options.store.recordUsage({
          subscriptionId,
          userId: user.id,
          assistantVersionId,
          kind: 'llm',
          inputTokens: estimateTokens(mergedMessages),
          outputTokens: Math.max(1, Math.ceil(outputChars / 8)),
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
