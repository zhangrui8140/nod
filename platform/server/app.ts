import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  platformActivationCodeKindSchema,
  platformAssistantCapabilitySchema,
  platformConnectorModeSchema,
  platformQuickActionSchema,
  platformSeatRoleSchema,
  platformSeatStatusSchema,
  platformSubscriptionStatusSchema,
  platformTenantStatusSchema,
  type PlatformHeartbeatResponse,
  type PlatformInboxFeedResponse,
  type PlatformLoginResponse,
  type PlatformStoreFeedResponse,
  type PlatformSyncResponse,
  type PlatformUserSummary,
} from '../../src/shared/platform-contracts.ts';
import { registerLlmGateway } from './llm-gateway.ts';
import { registerMcpGateway } from './mcp-gateway.ts';
import { registerSampleProcurementMcp } from './sample-procurement-mcp.ts';
import { summarizeQuotaPool, type PlatformStore } from './store.ts';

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
    supportsVision: z.boolean().default(false),
  })
  .strict();

const redeemBodySchema = z
  .object({
    code: z.string().trim().min(4).max(64),
    email: z.string().trim().email().max(320),
    password: z.string().min(8).max(200),
    name: z.string().trim().min(1).max(120),
    tenantName: z.string().trim().min(1).max(160).optional(),
    clientType: z.enum(['web', 'nod_desktop']).default('web'),
  })
  .strict();

const createActivationCodeSchema = z
  .object({
    code: z.string().trim().min(4).max(64).optional(),
    kind: platformActivationCodeKindSchema,
    tenantId: z.uuid().nullable().optional(),
    tenantNameHint: z.string().trim().max(160).nullable().optional(),
    seatRole: platformSeatRoleSchema.optional(),
    planName: z.string().trim().min(1).max(60).default('standard'),
    assistantIds: z.array(z.uuid()).default([]),
    seatLimit: z.number().int().positive().max(1000).default(5),
    tokenQuotaMonthly: z.number().int().positive().max(1_000_000_000).default(500_000),
    maxRedemptions: z.number().int().positive().max(10_000).default(1),
    expiresAt: z.string().nullable().optional(),
  })
  .strict();

const createInviteCodeSchema = z
  .object({
    seatRole: platformSeatRoleSchema.default('member'),
    maxRedemptions: z.number().int().positive().max(100).default(1),
    expiresAt: z.string().nullable().optional(),
  })
  .strict();

const updateSeatSchema = z
  .object({
    seatRole: platformSeatRoleSchema.optional(),
    seatStatus: platformSeatStatusSchema.optional(),
  })
  .strict();

const updateTenantSchema = z
  .object({
    name: z.string().trim().min(1).max(160).optional(),
    status: platformTenantStatusSchema.optional(),
    seatLimit: z.number().int().positive().max(1000).optional(),
    tokenQuotaMonthly: z.number().int().positive().max(1_000_000_000).optional(),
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
    capabilities: z.array(platformAssistantCapabilitySchema).max(10).default([]),
  })
  .strict();

const subscribeBodySchema = z
  .object({
    assistantId: z.uuid(),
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
            mode: platformConnectorModeSchema.optional(),
            roleAllowedTools: z
              .object({
                admin: z.array(z.string().trim().min(1).max(120)).optional(),
                approver: z.array(z.string().trim().min(1).max(120)).optional(),
                member: z.array(z.string().trim().min(1).max(120)).optional(),
              })
              .strict()
              .optional(),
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
    userId: z.uuid().optional(),
    tenantId: z.uuid().optional(),
    assistantId: z.uuid(),
    planName: z.string().trim().min(1).max(60).default('standard'),
    status: platformSubscriptionStatusSchema.default('active'),
    tokenQuotaMonthly: z.number().int().positive().max(1_000_000_000).default(500_000),
    expiresAt: z.string().nullable().optional(),
  })
  .strict()
  .refine((data) => Boolean(data.userId || data.tenantId), {
    message: 'userId or tenantId is required.',
  });

const updateSubscriptionSchema = z
  .object({
    status: platformSubscriptionStatusSchema.optional(),
    planName: z.string().trim().min(1).max(60).optional(),
    tokenQuotaMonthly: z.number().int().positive().max(1_000_000_000).optional(),
    expiresAt: z.string().nullable().optional(),
  })
  .strict();

const ackInboxSchema = z
  .object({
    itemIds: z.array(z.uuid()).max(200),
  })
  .strict();

const blockedConnectorHeaders = new Set([
  'host',
  'content-type',
  'content-length',
  'transfer-encoding',
  'connection',
  'accept',
  'cookie',
]);

function isSafeConnectorUpstreamUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
  if (url.username || url.password || url.hash) return false;
  if (url.pathname.startsWith('/internal/')) return false;
  const host = url.hostname.toLowerCase();
  if (
    host === 'metadata.google.internal' ||
    host === '100.100.100.200' ||
    host.startsWith('169.254.') ||
    /^\[?fe80:/i.test(host)
  ) {
    return false;
  }
  return true;
}

function isSafeConnectorAuthHeader(raw: string): boolean {
  if (!/^[A-Za-z][A-Za-z0-9-]{0,79}$/.test(raw)) return false;
  const lower = raw.toLowerCase();
  if (blockedConnectorHeaders.has(lower) || lower.startsWith('x-nod-')) return false;
  return true;
}

const upsertTenantConnectorSchema = z
  .object({
    assistantId: z.uuid(),
    namespace: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z][a-z0-9_-]{1,39}$/),
    upstreamUrl: z
      .string()
      .trim()
      .url()
      .max(2000)
      .refine(isSafeConnectorUpstreamUrl, {
        message:
          'Connector upstreamUrl must be a safe http/https URL without credentials or metadata host.',
      })
      .nullable()
      .optional(),
    authHeader: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .refine(isSafeConnectorAuthHeader, {
        message: 'Connector authHeader is not allowed.',
      })
      .optional(),
    secretToken: z.string().max(4000).optional(),
  })
  .strict();

const upsertTenantPolicySchema = z
  .object({
    assistantId: z.uuid(),
    approvalThresholdCny: z.number().finite().nonnegative().max(100_000_000),
    enforceApprovedSuppliers: z.boolean(),
    approvedSuppliers: z.array(z.string().trim().min(1).max(120)).max(100),
    extraNotes: z.string().max(1000).default(''),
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
    reply.header(
      'access-control-allow-headers',
      'authorization, content-type, x-nod-turn-continuation',
    );
    reply.header('access-control-expose-headers', 'x-nod-assistant-version, x-nod-quota-status');
    reply.header('access-control-allow-methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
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
    const code =
      typeof (error as { code?: unknown }).code === 'string'
        ? (error as { code: string }).code
        : undefined;
    const message = error instanceof Error ? error.message : 'Platform server error.';
    return reply.code(status).send({ error: message, ...(code ? { code } : {}) });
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
    const [subscriptions, coordinatorRoute, tenant] = await Promise.all([
      options.store.listUserSubscriptions(user.id, base),
      options.store.getDefaultCoordinatorRoute(),
      user.tenantId ? options.store.getTenantById(user.tenantId) : Promise.resolve(null),
    ]);
    return {
      user,
      gatewayBaseUrl: `${base}/api/v1/gateway/openai/v1`,
      coordinatorModelId: COORDINATOR_MODEL_ID,
      coordinatorSupportsVision: Boolean(coordinatorRoute?.supportsVision),
      quotaPool: tenant ? summarizeQuotaPool(tenant.tokenQuotaMonthly, tenant.tokensUsed) : null,
      subscriptions,
    };
  }

  async function requireTenantAdmin(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<PlatformUserSummary | null> {
    const user = await requireUser(request, reply);
    if (!user) return null;
    if (user.seatStatus === 'revoked') {
      await reply.code(403).send({ error: 'Seat has been revoked.', code: 'seat_revoked' });
      return null;
    }
    if (user.role === 'admin') return user;
    if (!user.tenantId || user.seatRole !== 'admin') {
      await reply.code(403).send({ error: 'Tenant administrator privileges required.' });
      return null;
    }
    return user;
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

  app.post('/api/v1/auth/redeem', async (request) => {
    const input = redeemBodySchema.parse(request.body ?? {});
    const user = await options.store.redeemActivationCode({
      code: input.code,
      email: input.email,
      password: input.password,
      name: input.name,
      tenantName: input.tenantName,
    });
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

  app.get('/api/v1/me/store', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;
    if (user.seatStatus === 'revoked') {
      return reply.code(403).send({ error: 'Seat has been revoked.', code: 'seat_revoked' });
    }
    const [catalog, subscriptions] = await Promise.all([
      options.store.listPublishedCatalog(),
      options.store.listUserSubscriptions(user.id, baseUrlOf(request)),
    ]);
    const byAssistantId = new Map(subscriptions.map((sub) => [sub.assistantId, sub]));
    return {
      assistants: catalog.map((item) => {
        const sub = byAssistantId.get(item.id);
        return {
          ...item,
          subscribed: sub?.status === 'active',
          subscriptionId: sub?.subscriptionId ?? null,
          subscriptionStatus: sub?.status ?? null,
        };
      }),
    } satisfies PlatformStoreFeedResponse;
  });

  app.post('/api/v1/me/subscriptions', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;
    if (user.seatStatus === 'revoked') {
      return reply.code(403).send({ error: 'Seat has been revoked.', code: 'seat_revoked' });
    }
    if (user.tenantId && (user.seatRole ?? 'member') !== 'admin') {
      return reply.code(403).send({
        error: 'Only a tenant admin seat can manage shared tenant subscriptions.',
        code: 'seat_role_forbidden',
      });
    }
    if (user.tenantId) {
      const tenant = await options.store.getTenantById(user.tenantId);
      if (!tenant || tenant.status !== 'active') {
        return reply
          .code(403)
          .send({ error: 'Tenant account is suspended or unavailable.', code: 'tenant_suspended' });
      }
    }
    const input = subscribeBodySchema.parse(request.body ?? {});
    const catalog = await options.store.listPublishedCatalog();
    if (!catalog.some((item) => item.id === input.assistantId)) {
      return reply.code(404).send({ error: 'Published assistant not found.' });
    }
    const allSubs = await options.store.listSubscriptionsAdmin();
    const existing = allSubs.find(
      (item) =>
        (user.tenantId ? item.tenantId === user.tenantId : item.userId === user.id) &&
        item.assistantId === input.assistantId,
    );
    if (existing?.status === 'expired') {
      return reply.code(403).send({
        error: 'Subscription has expired. Contact platform operator to renew.',
        code: 'subscription_expired',
      });
    }
    if (existing?.status === 'suspended' && existing.planName !== 'self-serve-paused') {
      return reply.code(403).send({
        error: 'Subscription was suspended by platform operator.',
        code: 'subscription_suspended',
      });
    }
    await options.store.grantSubscription({
      userId: user.id,
      tenantId: user.tenantId ?? undefined,
      assistantId: input.assistantId,
      planName: existing && existing.planName !== 'self-serve-paused' ? undefined : 'self-serve',
      status: 'active',
      grantedBy: user.email,
    });
    return buildSyncPayload(user, request);
  });

  app.post<{ Params: { subscriptionId: string } }>(
    '/api/v1/me/subscriptions/:subscriptionId/unsubscribe',
    async (request, reply) => {
      const user = await requireUser(request, reply);
      if (!user) return;
      if (user.seatStatus === 'revoked') {
        return reply.code(403).send({ error: 'Seat has been revoked.', code: 'seat_revoked' });
      }
      if (user.tenantId && (user.seatRole ?? 'member') !== 'admin') {
        return reply.code(403).send({
          error: 'Only a tenant admin seat can manage shared tenant subscriptions.',
          code: 'seat_role_forbidden',
        });
      }
      const subscriptionId = z.uuid().parse(request.params.subscriptionId);
      const allSubs = await options.store.listSubscriptionsAdmin();
      const existing = allSubs.find(
        (item) =>
          (user.tenantId ? item.tenantId === user.tenantId : item.userId === user.id) &&
          item.id === subscriptionId,
      );
      if (!existing) {
        return reply.code(404).send({ error: 'Subscription not found for this account.' });
      }
      if (existing.status === 'expired') {
        return reply.code(403).send({
          error: 'Subscription has expired.',
          code: 'subscription_expired',
        });
      }
      if (existing.status === 'suspended' && existing.planName !== 'self-serve-paused') {
        return reply.code(403).send({
          error: 'Subscription was suspended by platform operator.',
          code: 'subscription_suspended',
        });
      }
      await options.store.updateSubscription(subscriptionId, {
        status: 'suspended',
        planName: 'self-serve-paused',
      });
      return buildSyncPayload(user, request);
    },
  );

  app.get('/api/v1/me/heartbeat', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;
    const tenant = user.tenantId ? await options.store.getTenantById(user.tenantId) : null;
    const [subscriptions, pendingInboxCount] =
      user.seatStatus === 'revoked'
        ? [[], 0]
        : await Promise.all([
            options.store.listUserSubscriptions(user.id, baseUrlOf(request)),
            options.store.countSeatUnacknowledgedInbox(user.id),
          ]);
    return {
      seatId: user.id,
      tenantId: user.tenantId ?? null,
      seatStatus: user.seatStatus ?? 'active',
      tenantStatus: tenant?.status ?? null,
      quotaPool: tenant ? summarizeQuotaPool(tenant.tokenQuotaMonthly, tenant.tokensUsed) : null,
      pendingInboxCount,
      versions: subscriptions.map((sub) => ({
        subscriptionId: sub.subscriptionId,
        version: sub.version,
        status: sub.status,
      })),
    } satisfies PlatformHeartbeatResponse;
  });

  app.get('/api/v1/me/subscriptions', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;
    if (user.seatStatus === 'revoked') {
      return reply.code(403).send({ error: 'Seat has been revoked.', code: 'seat_revoked' });
    }
    return buildSyncPayload(user, request);
  });

  app.get('/api/v1/me/subscription-details', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;
    if (user.seatStatus === 'revoked') {
      return reply.code(403).send({ error: 'Seat has been revoked.', code: 'seat_revoked' });
    }
    const all = await options.store.listSubscriptionsAdmin();
    return {
      subscriptions: all.filter((item) =>
        user.tenantId ? item.tenantId === user.tenantId : item.userId === user.id,
      ),
    };
  });

  app.get('/api/v1/me/inbox', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;
    if (user.seatStatus === 'revoked') {
      return reply.code(403).send({ error: 'Seat has been revoked.', code: 'seat_revoked' });
    }
    return (await options.store.listSeatPendingInbox(user.id)) satisfies PlatformInboxFeedResponse;
  });

  app.post('/api/v1/me/inbox/ack', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;
    if (user.seatStatus === 'revoked') {
      return reply.code(403).send({ error: 'Seat has been revoked.', code: 'seat_revoked' });
    }
    const input = ackInboxSchema.parse(request.body ?? {});
    await options.store.ackSeatInboxItems(user.id, input.itemIds);
    return { ok: true };
  });

  app.get('/api/v1/me/outcomes', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;
    if (user.seatStatus === 'revoked') {
      return reply.code(403).send({ error: 'Seat has been revoked.', code: 'seat_revoked' });
    }
    if (!user.tenantId) {
      return {
        summary: {
          ordersCreated: 0,
          ordersApproved: 0,
          ordersRejected: 0,
          complianceIntercepted: 0,
          exportsGenerated: 0,
          activeSeats: 0,
          totalOutcomes: 0,
        },
        events: [],
      };
    }
    const [summary, events] = await Promise.all([
      options.store.summarizeOutcomes(user.tenantId),
      options.store.listOutcomes({ tenantId: user.tenantId, limit: 30 }),
    ]);
    return { summary, events };
  });

  app.get('/api/v1/tenant/overview', async (request, reply) => {
    const user = await requireTenantAdmin(request, reply);
    if (!user) return;
    if (!user.tenantId) {
      return {
        tenant: null,
        quotaPool: null,
        seats: [],
        activationCodes: [],
        connectors: [],
        policies: [],
        outcomeSummary: null,
      };
    }
    const [tenant, seats, activationCodes, connectors, policies, outcomeSummary] =
      await Promise.all([
        options.store.getTenantById(user.tenantId),
        options.store.listTenantSeats(user.tenantId),
        options.store.listActivationCodes(user.tenantId),
        options.store.listTenantConnectors(user.tenantId),
        options.store.listTenantPolicyProfiles(user.tenantId),
        options.store.summarizeOutcomes(user.tenantId),
      ]);
    return {
      tenant,
      quotaPool: tenant ? summarizeQuotaPool(tenant.tokenQuotaMonthly, tenant.tokensUsed) : null,
      seats,
      activationCodes,
      connectors,
      policies,
      outcomeSummary,
    };
  });

  app.get('/api/v1/tenant/connectors', async (request, reply) => {
    const user = await requireTenantAdmin(request, reply);
    if (!user) return;
    if (!user.tenantId) {
      return reply.code(400).send({ error: 'Account is not linked to a tenant.' });
    }
    return { connectors: await options.store.listTenantConnectors(user.tenantId) };
  });

  app.put('/api/v1/tenant/connectors', async (request, reply) => {
    const user = await requireTenantAdmin(request, reply);
    if (!user) return;
    if (!user.tenantId) {
      return reply.code(400).send({ error: 'Account is not linked to a tenant.' });
    }
    const input = upsertTenantConnectorSchema.parse(request.body ?? {});
    const connector = await options.store.upsertTenantConnector({
      tenantId: user.tenantId,
      assistantId: input.assistantId,
      namespace: input.namespace,
      upstreamUrl: input.upstreamUrl,
      authHeader: input.authHeader,
      secretToken: input.secretToken,
    });
    return { connector };
  });

  app.delete<{ Params: { assistantId: string; namespace: string } }>(
    '/api/v1/tenant/connectors/:assistantId/:namespace',
    async (request, reply) => {
      const user = await requireTenantAdmin(request, reply);
      if (!user) return;
      if (!user.tenantId) {
        return reply.code(400).send({ error: 'Account is not linked to a tenant.' });
      }
      const assistantId = z.uuid().parse(request.params.assistantId);
      const namespace = z
        .string()
        .trim()
        .toLowerCase()
        .regex(/^[a-z][a-z0-9_-]{1,39}$/)
        .parse(request.params.namespace);
      await options.store.deleteTenantConnector(user.tenantId, assistantId, namespace);
      return { ok: true };
    },
  );

  app.get('/api/v1/tenant/policies', async (request, reply) => {
    const user = await requireTenantAdmin(request, reply);
    if (!user) return;
    if (!user.tenantId) {
      return reply.code(400).send({ error: 'Account is not linked to a tenant.' });
    }
    return { policies: await options.store.listTenantPolicyProfiles(user.tenantId) };
  });

  app.put('/api/v1/tenant/policies', async (request, reply) => {
    const user = await requireTenantAdmin(request, reply);
    if (!user) return;
    if (!user.tenantId) {
      return reply.code(400).send({ error: 'Account is not linked to a tenant.' });
    }
    const input = upsertTenantPolicySchema.parse(request.body ?? {});
    const policy = await options.store.upsertTenantPolicyProfile({
      tenantId: user.tenantId,
      assistantId: input.assistantId,
      approvalThresholdCny: input.approvalThresholdCny,
      enforceApprovedSuppliers: input.enforceApprovedSuppliers,
      approvedSuppliers: input.approvedSuppliers,
      extraNotes: input.extraNotes,
    });
    return { policy };
  });

  app.post('/api/v1/tenant/invite-codes', async (request, reply) => {
    const user = await requireTenantAdmin(request, reply);
    if (!user) return;
    if (!user.tenantId) {
      return reply.code(400).send({ error: 'Account is not linked to a tenant.' });
    }
    const input = createInviteCodeSchema.parse(request.body ?? {});
    const code = await options.store.createActivationCode({
      kind: 'join_tenant',
      tenantId: user.tenantId,
      seatRole: input.seatRole,
      maxRedemptions: input.maxRedemptions,
      expiresAt: input.expiresAt ?? null,
      createdBy: user.email,
    });
    return { activationCode: code };
  });

  app.patch<{ Params: { id: string } }>('/api/v1/tenant/seats/:id', async (request, reply) => {
    const user = await requireTenantAdmin(request, reply);
    if (!user) return;
    if (!user.tenantId) {
      return reply.code(400).send({ error: 'Account is not linked to a tenant.' });
    }
    const seatId = z.uuid().parse(request.params.id);
    const patch = updateSeatSchema.parse(request.body ?? {});
    const target = await options.store.getUserById(seatId);
    if (!target || target.tenantId !== user.tenantId) {
      return reply.code(404).send({ error: 'Seat not found in this tenant.' });
    }
    if (seatId === user.id && patch.seatStatus === 'revoked') {
      return reply.code(400).send({ error: 'Cannot revoke your own active seat.' });
    }
    return { seat: await options.store.updateSeat(seatId, patch) };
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

  app.get('/api/v1/admin/outcomes', async (request, reply) => {
    if (!(await requireAdmin(request, reply))) return;
    const [summary, events] = await Promise.all([
      options.store.summarizeOutcomes(),
      options.store.listOutcomes({ limit: 50 }),
    ]);
    return { summary, events };
  });

  app.get('/api/v1/admin/tenants', async (request, reply) => {
    if (!(await requireAdmin(request, reply))) return;
    return { tenants: await options.store.listTenants() };
  });

  app.patch<{ Params: { id: string } }>('/api/v1/admin/tenants/:id', async (request, reply) => {
    if (!(await requireAdmin(request, reply))) return;
    const id = z.uuid().parse(request.params.id);
    const patch = updateTenantSchema.parse(request.body ?? {});
    return { tenant: await options.store.updateTenant(id, patch) };
  });

  app.patch<{ Params: { id: string } }>('/api/v1/admin/seats/:id', async (request, reply) => {
    if (!(await requireAdmin(request, reply))) return;
    const id = z.uuid().parse(request.params.id);
    const patch = updateSeatSchema.parse(request.body ?? {});
    return { seat: await options.store.updateSeat(id, patch) };
  });

  app.get('/api/v1/admin/activation-codes', async (request, reply) => {
    if (!(await requireAdmin(request, reply))) return;
    return { activationCodes: await options.store.listActivationCodes() };
  });

  app.post('/api/v1/admin/activation-codes', async (request, reply) => {
    const admin = await requireAdmin(request, reply);
    if (!admin) return;
    const input = createActivationCodeSchema.parse(request.body ?? {});
    return {
      activationCode: await options.store.createActivationCode({
        ...input,
        createdBy: admin.email,
      }),
    };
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
