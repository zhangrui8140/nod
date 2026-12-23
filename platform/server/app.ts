import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  platformQuickActionSchema,
  platformSubscriptionStatusSchema,
  type PlatformLoginResponse,
  type PlatformSyncResponse,
  type PlatformUserSummary,
} from '../../src/shared/platform-contracts.ts';
import { registerLlmGateway } from './llm-gateway.ts';
import { registerMcpGateway } from './mcp-gateway.ts';
import { registerSampleProcurementMcp } from './sample-procurement-mcp.ts';
import type { PlatformStore } from './store.ts';

export const COORDINATOR_MODEL_ID = 'nod-platform-coordinator';

const registerBodySchema = z
  .object({
    email: z.string().trim().email().max(320),
    password: z.string().min(8).max(200),
    name: z.string().trim().min(1).max(120),
  })
  .strict();

const loginBodySchema = z
  .object({
    email: z.string().trim().email().max(320),
    password: z.string().min(1).max(200),
    clientType: z.enum(['web', 'nod_desktop']).default('web'),
  })
  .strict();

const createRouteSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    provider: z.enum(['openai-compatible', 'built-in-demo']),
    baseUrl: z.string().trim().min(1).max(2000),
    apiKey: z.string().trim().min(1).max(4000),
    upstreamModelId: z.string().trim().min(1).max(200),
  })
  .strict();

const createAssistantSchema = z
  .object({
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z][a-z0-9-]{1,60}$/),
    name: z.string().trim().min(1).max(80),
    avatar: z.string().max(200).optional(),
    category: z.string().trim().min(1).max(60),
    job: z.string().trim().min(1).max(300),
    summary: z.string().trim().min(1).max(2000),
  })
  .strict();

const publishVersionSchema = z
  .object({
    systemPrompt: z.string().trim().min(1).max(100_000),
    skills: z
      .array(
        z
          .object({
            name: z.string().trim().min(1).max(80),
            description: z.string().trim().min(1).max(500),
            body: z.string().trim().min(1).max(60_000),
          })
          .strict(),
      )
      .default([]),
    modelRouteId: z.uuid(),
    greeting: z.string().trim().min(1).max(2000),
    quickActions: z.array(platformQuickActionSchema).max(8).default([]),
    defaultPanelTitle: z.string().trim().max(160).nullable().optional(),
    defaultPanelHtml: z.string().max(200_000).nullable().optional(),
    mcpBindings: z
      .array(
        z
          .object({
            id: z.uuid().optional(),
            namespace: z
              .string()
              .trim()
              .toLowerCase()
              .regex(/^[a-z][a-z0-9_-]{1,39}$/),
            upstreamUrl: z.string().trim().url().max(2000),
            authHeader: z.string().trim().min(1).max(80).optional(),
            secretToken: z.string().max(4000).optional(),
            allowedTools: z.array(z.string().trim().min(1).max(120)).default([]),
          })
          .strict(),
      )
      .default([]),
  })
  .strict();

const createAdminUserSchema = z
  .object({
    email: z.string().trim().email().max(320),
    password: z.string().min(8).max(200),
    name: z.string().trim().min(1).max(120),
    role: z.enum(['admin', 'customer']).default('customer'),
  })
  .strict();

const grantSubscriptionSchema = z
  .object({
    userId: z.uuid(),
    assistantId: z.uuid(),
    planName: z.string().trim().min(1).max(60).default('standard'),
    status: platformSubscriptionStatusSchema.default('active'),
    tokenQuotaMonthly: z.number().int().positive().max(1_000_000_000).default(500_000),
    expiresAt: z.string().nullable().optional(),
  })
  .strict();

const updateSubscriptionSchema = z
  .object({
    status: platformSubscriptionStatusSchema.optional(),
    planName: z.string().trim().min(1).max(60).optional(),
    tokenQuotaMonthly: z.number().int().positive().max(1_000_000_000).optional(),
    expiresAt: z.string().nullable().optional(),
  })
  .strict();

function extractBearer(request: FastifyRequest): string | null {
  const raw = request.headers.authorization;
  if (!raw?.startsWith('Bearer ')) return null;
  const token = raw.slice(7).trim();
  return token || null;
}

export async function createPlatformApp(options: {
  store: PlatformStore;
  publicBaseUrl?: () => string;
  domainMcpSecret?: string;
  upstreamFetch?: typeof fetch;
  webDistDir?: string;
}): Promise<FastifyInstance> {
  const app = Fastify({ logger: false, bodyLimit: 4 * 1024 * 1024 });
  const domainMcpSecret = options.domainMcpSecret ?? 'platform-internal-procurement-secret';

  function baseUrlOf(request?: FastifyRequest): string {
    if (options.publicBaseUrl) return options.publicBaseUrl().replace(/\/+$/, '');
    const host = request?.headers.host ?? '127.0.0.1:4410';
    const proto = request?.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
    return `${proto}://${host}`;
  }

  app.addHook('onRequest', async (request, reply) => {
    reply.header('access-control-allow-origin', request.headers.origin ?? '*');
    reply.header('access-control-allow-headers', 'authorization, content-type');
    reply.header('access-control-allow-methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    if (request.method === 'OPTIONS') {
      await reply.code(204).send();
    }
  });

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof z.ZodError) {
      return reply.code(400).send({
        error: error.issues.map((issue) => issue.message).join('; ') || 'Invalid request payload.',
      });
    }
    const status =
      typeof (error as { statusCode?: unknown }).statusCode === 'number'
        ? ((error as { statusCode: number }).statusCode ?? 500)
        : 500;
    const message = error instanceof Error ? error.message : 'Platform server error.';
    return reply.code(status).send({ error: message });
  });

  async function requireUser(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<PlatformUserSummary | null> {
    const token = extractBearer(request);
    if (!token) {
      await reply.code(401).send({ error: 'Authentication required.' });
      return null;
    }
    const user = await options.store.resolveSession(token);
    if (!user) {
      await reply.code(401).send({ error: 'Session expired or invalid.' });
      return null;
    }
    return user;
  }

  async function requireAdmin(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<PlatformUserSummary | null> {
    const user = await requireUser(request, reply);
    if (!user) return null;
    if (user.role !== 'admin') {
      await reply.code(403).send({ error: 'Administrator privileges required.' });
      return null;
    }
    return user;
  }

  async function buildSyncPayload(
    user: PlatformUserSummary,
    request: FastifyRequest,
  ): Promise<PlatformSyncResponse> {
    const base = baseUrlOf(request);
    const subscriptions = await options.store.listUserSubscriptions(user.id, base);
    return {
      user,
      gatewayBaseUrl: `${base}/api/v1/gateway/openai/v1`,
      coordinatorModelId: COORDINATOR_MODEL_ID,
      subscriptions,
    };
  }

  app.get('/api/v1/health', async () => ({ status: 'ok' }));

  app.post('/api/v1/auth/register', async (request) => {
    const input = registerBodySchema.parse(request.body ?? {});
    const user = await options.store.createUser({
      email: input.email,
      password: input.password,
      name: input.name,
      role: 'customer',
    });
    const session = await options.store.createSession(user.id, 'web');
    return {
      token: session.token,
      expiresAt: session.expiresAt,
      sync: await buildSyncPayload(user, request),
    } satisfies PlatformLoginResponse;
  });

  app.post('/api/v1/auth/login', async (request, reply) => {
    const input = loginBodySchema.parse(request.body ?? {});
    const user = await options.store.authenticateUser(input.email, input.password);
    if (!user) {
      return reply.code(401).send({ error: 'Invalid email or password.' });
    }
    const session = await options.store.createSession(user.id, input.clientType);
    return {
      token: session.token,
      expiresAt: session.expiresAt,
      sync: await buildSyncPayload(user, request),
    } satisfies PlatformLoginResponse;
  });

  app.post('/api/v1/auth/logout', async (request) => {
    const token = extractBearer(request);
    if (token) await options.store.revokeSession(token);
    return { ok: true };
  });

  app.get('/api/v1/auth/me', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;
    return { user };
  });

  app.get('/api/v1/store/assistants', async () => ({
    assistants: await options.store.listPublishedCatalog(),
  }));

  app.get('/api/v1/me/subscriptions', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;
    return buildSyncPayload(user, request);
  });

  app.get('/api/v1/me/subscription-details', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;
    const all = await options.store.listSubscriptionsAdmin();
    return {
      subscriptions: all.filter((item) => item.userId === user.id),
    };
  });

  app.get('/api/v1/admin/model-routes', async (request, reply) => {
    if (!(await requireAdmin(request, reply))) return;
    return { routes: await options.store.listModelRoutes() };
  });

  app.post('/api/v1/admin/model-routes', async (request, reply) => {
    if (!(await requireAdmin(request, reply))) return;
    const input = createRouteSchema.parse(request.body ?? {});
    return { route: await options.store.createModelRoute(input) };
  });

  app.get('/api/v1/admin/assistants', async (request, reply) => {
    if (!(await requireAdmin(request, reply))) return;
    return { assistants: await options.store.listAssistantsAdmin() };
  });

  app.post('/api/v1/admin/assistants', async (request, reply) => {
    if (!(await requireAdmin(request, reply))) return;
    const input = createAssistantSchema.parse(request.body ?? {});
    return { assistant: await options.store.createAssistant(input) };
  });

  app.patch<{ Params: { id: string } }>('/api/v1/admin/assistants/:id', async (request, reply) => {
    if (!(await requireAdmin(request, reply))) return;
    const id = z.uuid().parse(request.params.id);
    const body = z
      .object({ status: z.enum(['draft', 'published', 'archived']) })
      .strict()
      .parse(request.body ?? {});
    return { assistant: await options.store.updateAssistantStatus(id, body.status) };
  });

  app.post<{ Params: { id: string } }>(
    '/api/v1/admin/assistants/:id/versions',
    async (request, reply) => {
      if (!(await requireAdmin(request, reply))) return;
      const assistantId = z.uuid().parse(request.params.id);
      const input = publishVersionSchema.parse(request.body ?? {});
      const updated = await options.store.publishVersion({
        assistantId,
        ...input,
      });
      return { assistant: updated };
    },
  );

  app.get('/api/v1/admin/users', async (request, reply) => {
    if (!(await requireAdmin(request, reply))) return;
    return { users: await options.store.listUsers() };
  });

  app.post('/api/v1/admin/users', async (request, reply) => {
    if (!(await requireAdmin(request, reply))) return;
    const input = createAdminUserSchema.parse(request.body ?? {});
    return { user: await options.store.createUser(input) };
  });

  app.get('/api/v1/admin/subscriptions', async (request, reply) => {
    if (!(await requireAdmin(request, reply))) return;
    return { subscriptions: await options.store.listSubscriptionsAdmin() };
  });

  app.post('/api/v1/admin/subscriptions', async (request, reply) => {
    const admin = await requireAdmin(request, reply);
    if (!admin) return;
    const input = grantSubscriptionSchema.parse(request.body ?? {});
    return {
      subscription: await options.store.grantSubscription({
        ...input,
        grantedBy: admin.email,
      }),
    };
  });

  app.patch<{ Params: { id: string } }>(
    '/api/v1/admin/subscriptions/:id',
    async (request, reply) => {
      if (!(await requireAdmin(request, reply))) return;
      const id = z.uuid().parse(request.params.id);
      const patch = updateSubscriptionSchema.parse(request.body ?? {});
      return { subscription: await options.store.updateSubscription(id, patch) };
    },
  );

  app.get('/api/v1/admin/usage', async (request, reply) => {
    if (!(await requireAdmin(request, reply))) return;
    return { logs: await options.store.listUsageLogs(200) };
  });

  registerSampleProcurementMcp(app, {
    path: '/demo-mcp/procurement',
    secretToken: domainMcpSecret,
  });

  registerLlmGateway(app, {
    store: options.store,
    coordinatorModelId: COORDINATOR_MODEL_ID,
    platformBaseUrl: () => baseUrlOf(),
    upstreamFetch: options.upstreamFetch,
  });

  registerMcpGateway(app, {
    store: options.store,
    upstreamFetch: options.upstreamFetch,
    internalDispatch: async (targetUrl, init) => {
      let parsed: URL;
      try {
        parsed = new URL(targetUrl);
      } catch {
        return null;
      }
      if (parsed.pathname === '/demo-mcp/procurement') {
        const res = await app.inject({
          method: 'POST',
          url: `${parsed.pathname}${parsed.search}`,
          headers: init.headers,
          payload: init.body,
        });
        return { status: res.statusCode, body: res.body };
      }
      return null;
    },
  });

  const webDir = resolve(options.webDistDir ?? 'dist/platform-web');
  if (existsSync(webDir)) {
    await app.register(fastifyStatic, { root: webDir, prefix: '/' });
    app.setNotFoundHandler(async (request, reply) => {
      if (request.url.startsWith('/api/')) {
        return reply.code(404).send({ error: 'API route not found.' });
      }
      return reply.sendFile('index.html');
    });
  }

  return app;
}
