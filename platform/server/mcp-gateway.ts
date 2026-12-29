import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  platformOutcomeKindSchema,
  platformSeatRoleSchema,
  type PlatformSeatRole,
  type PlatformTenantPolicyProfile,
} from '../../src/shared/platform-contracts.ts';
import type { PlatformMcpBinding, PlatformStore } from './store.ts';

const blockedAuthHeaders = new Set([
  'host',
  'content-type',
  'content-length',
  'transfer-encoding',
  'connection',
  'accept',
  'cookie',
]);

function scrubText(text: string, secrets: string[]) {
  let out = text;
  for (const secret of secrets) {
    if (secret) out = out.replaceAll(secret, '[REDACTED]');
  }
  return out;
}

function bindingBaseAllowed(binding: PlatformMcpBinding, toolName: string): boolean {
  if (!binding.allowedTools.length) return true;
  return binding.allowedTools.includes(toolName);
}

function bindingAllowed(
  binding: PlatformMcpBinding,
  toolName: string,
  seatRole: PlatformSeatRole,
): boolean {
  if (!bindingBaseAllowed(binding, toolName)) return false;
  const roleTools = binding.roleAllowedTools?.[seatRole];
  if (roleTools) return roleTools.includes(toolName);
  return true;
}

const nodMetaSchema = z.object({
  outcomes: z
    .array(
      z.object({
        kind: platformOutcomeKindSchema,
        referenceNo: z.string().max(80).nullable().optional(),
        summary: z.string().max(500),
      }),
    )
    .optional(),
  inboxUpserts: z
    .array(
      z.object({
        dedupeKey: z.string().min(1).max(120),
        targetRoles: z.array(platformSeatRoleSchema).optional(),
        title: z.string().min(1).max(200),
        summary: z.string().max(1000).default(''),
      }),
    )
    .optional(),
  inboxResolves: z
    .array(
      z.object({
        dedupeKey: z.string().min(1).max(120),
        decision: z.string().min(1).max(40),
      }),
    )
    .optional(),
});

export function registerMcpGateway(
  app: FastifyInstance,
  options: {
    store: PlatformStore;
    upstreamFetch?: typeof fetch;
    internalDispatch?: (
      url: string,
      init: { headers: Record<string, string>; body: string },
    ) => Promise<{ status: number; body: string } | null>;
  },
) {
  const fetcher = options.upstreamFetch ?? fetch;

  async function forwardJsonRpc(
    target: {
      upstreamUrl: string;
      authHeader: string;
      secretToken: string;
      scrubSecrets: string[];
      allowInternalDispatch: boolean;
    },
    payload: Record<string, unknown>,
    customer: {
      tenantId: string;
      seatId: string;
      seatRole: PlatformSeatRole;
      seatName: string;
      email: string;
      subscriptionId: string;
      policy: PlatformTenantPolicyProfile | null;
    },
  ): Promise<{ status: number; data: Record<string, unknown> | null }> {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'x-nod-tenant-id': customer.tenantId,
      'x-nod-customer-id': customer.tenantId,
      'x-nod-seat-id': customer.seatId,
      'x-nod-seat-role': customer.seatRole,
      'x-nod-seat-name': encodeURIComponent(customer.seatName),
      'x-nod-customer-email': customer.email,
      'x-nod-subscription-id': customer.subscriptionId,
      ...(customer.policy
        ? {
            'x-nod-tenant-policy': Buffer.from(JSON.stringify(customer.policy), 'utf8').toString(
              'base64url',
            ),
          }
        : {}),
    };
    if (target.secretToken) {
      const authHeaderName = target.authHeader.toLowerCase();
      if (!authHeaderName.startsWith('x-nod-') && !blockedAuthHeaders.has(authHeaderName)) {
        headers[authHeaderName] =
          authHeaderName === 'authorization' ? `Bearer ${target.secretToken}` : target.secretToken;
      }
    }
    const serialized = JSON.stringify(payload);
    let resolved: { status: number; body: string };
    try {
      const localResult = target.allowInternalDispatch
        ? await options.internalDispatch?.(target.upstreamUrl, {
            headers,
            body: serialized,
          })
        : null;
      resolved =
        localResult ??
        (await (async () => {
          const response = await fetcher(target.upstreamUrl, {
            method: 'POST',
            headers,
            body: serialized,
            redirect: 'error',
            signal: AbortSignal.timeout(30_000),
          });
          return { status: response.status, body: await response.text() };
        })());
    } catch (error) {
      const message = scrubText(
        error instanceof Error ? error.message : String(error),
        target.scrubSecrets,
      );
      return {
        status: 502,
        data: {
          jsonrpc: '2.0',
          id: payload.id ?? null,
          error: { code: -32002, message: `Upstream MCP request failed: ${message}` },
        },
      };
    }
    if (!resolved.body.trim()) return { status: resolved.status, data: null };
    const clean = scrubText(resolved.body, target.scrubSecrets);
    try {
      return { status: resolved.status, data: JSON.parse(clean) as Record<string, unknown> };
    } catch {
      return {
        status: resolved.status,
        data: {
          jsonrpc: '2.0',
          id: payload.id ?? null,
          error: {
            code: -32002,
            message: `Upstream MCP returned non-JSON response (${resolved.status}).`,
          },
        },
      };
    }
  }

  app.post<{ Params: { subscriptionId: string } }>(
    '/api/v1/mcp/:subscriptionId',
    async (request, reply) => {
      const authHeader = request.headers.authorization;
      const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!token) {
        return reply.code(401).send({ error: 'Missing platform Bearer token.' });
      }
      const user = await options.store.resolveSession(token);
      if (!user) {
        return reply.code(401).send({ error: 'Invalid or expired platform session.' });
      }
      if (user.seatStatus === 'revoked') {
        await options.store.recordUsage({
          subscriptionId: null,
          tenantId: user.tenantId ?? null,
          userId: user.id,
          assistantVersionId: null,
          kind: 'mcp',
          statusCode: 403,
        });
        return reply.code(403).send({ error: 'Seat has been revoked.', code: 'seat_revoked' });
      }
      if (user.tenantId) {
        const tenant = await options.store.getTenantById(user.tenantId);
        if (!tenant || tenant.status !== 'active') {
          await options.store.recordUsage({
            subscriptionId: null,
            tenantId: user.tenantId,
            userId: user.id,
            assistantVersionId: null,
            kind: 'mcp',
            statusCode: 403,
          });
          return reply
            .code(403)
            .send({ error: 'Tenant account is suspended.', code: 'tenant_suspended' });
        }
      }
      const parsedId = z.uuid().safeParse(request.params.subscriptionId);
      if (!parsedId.success) {
        return reply.code(400).send({ error: 'Invalid subscription ID.' });
      }
      const resolved = await options.store.resolveActiveSubscriptionContext(parsedId.data, user.id);
      if (!resolved) {
        await options.store.recordUsage({
          subscriptionId: null,
          tenantId: user.tenantId ?? null,
          userId: user.id,
          assistantVersionId: null,
          kind: 'mcp',
          statusCode: 403,
        });
        return reply.code(403).send({
          error: 'Subscription is inactive, expired, or unavailable for this account.',
        });
      }
      reply.header('x-nod-assistant-version', String(resolved.version.version));
      const bindings = resolved.version.mcpBindings;
      const rpc = (request.body ?? {}) as {
        jsonrpc?: string;
        id?: string | number | null;
        method?: string;
        params?: Record<string, unknown>;
      };
      const id = rpc.id ?? null;

      if (rpc.method === 'notifications/initialized') {
        return reply.code(202).send();
      }
      if (rpc.method === 'ping') {
        return { jsonrpc: '2.0', id, result: {} };
      }
      if (rpc.method === 'initialize') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: '2025-03-26',
            capabilities: { tools: {} },
            serverInfo: {
              name: `nod-platform-${resolved.version.assistantSlug}`,
              version: String(resolved.version.version),
            },
            instructions: `${resolved.version.assistantName} managed platform tools.`,
          },
        };
      }

      if (!bindings.length) {
        if (rpc.method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: [] } };
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: 'No business MCP backend bound to this assistant.' },
        };
      }

      const userTenantId = user.tenantId ?? null;
      const resolvedAssistantId = resolved.version.assistantId;
      const tenantId = userTenantId ?? resolved.subscription.tenantId ?? user.id;
      const policy = userTenantId
        ? await options.store.getTenantPolicyProfile(userTenantId, resolvedAssistantId)
        : null;
      const customer = {
        tenantId,
        seatId: user.id,
        seatRole: user.seatRole ?? 'member',
        seatName: user.name,
        email: user.email,
        subscriptionId: resolved.subscription.id,
        policy,
      };

      async function resolveTarget(binding: PlatformMcpBinding) {
        const tenantConnector = userTenantId
          ? await options.store.resolveTenantConnectorSecret(
              userTenantId,
              resolvedAssistantId,
              binding.namespace,
            )
          : null;
        if (!tenantConnector && (binding.mode ?? 'builtin_fallback') === 'tenant_required') {
          return { missingRequired: true as const, binding };
        }
        const hasCustomUpstream = Boolean(tenantConnector?.summary.upstreamUrl);
        return {
          missingRequired: false as const,
          usedTenantConnector: Boolean(tenantConnector),
          tenantConnector,
          allowInternalDispatch: !hasCustomUpstream,
          upstreamUrl: tenantConnector?.summary.upstreamUrl || binding.upstreamUrl,
          authHeader:
            tenantConnector?.summary.authHeader ||
            (hasCustomUpstream ? 'authorization' : binding.authHeader),
          secretToken: hasCustomUpstream
            ? (tenantConnector?.secretToken ?? '')
            : tenantConnector?.secretToken || binding.secretToken,
          scrubSecrets: [binding.secretToken, tenantConnector?.secretToken ?? ''].filter(Boolean),
        };
      }

      if (rpc.method === 'tools/list') {
        const aggregated: Array<Record<string, unknown>> = [];
        for (const binding of bindings) {
          const target = await resolveTarget(binding);
          if (target.missingRequired) continue;
          const upstream = await forwardJsonRpc(
            target,
            { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
            customer,
          );
          if (target.usedTenantConnector && (upstream.status === 401 || upstream.status === 403)) {
            if (user.tenantId) {
              await options.store.markTenantConnectorStatus(
                user.tenantId,
                resolved.version.assistantId,
                binding.namespace,
                'auth_required',
                `Upstream rejected credentials (${upstream.status})`,
              );
            }
            continue;
          }
          if (
            target.usedTenantConnector &&
            upstream.status >= 200 &&
            upstream.status < 300 &&
            target.tenantConnector?.summary.status === 'auth_required' &&
            user.tenantId
          ) {
            await options.store.markTenantConnectorStatus(
              user.tenantId,
              resolved.version.assistantId,
              binding.namespace,
              'connected',
              null,
            );
          }
          const result = upstream.data?.result as
            { tools?: Array<Record<string, unknown>> } | undefined;
          for (const tool of result?.tools ?? []) {
            const name = String(tool.name ?? '');
            if (name && bindingAllowed(binding, name, customer.seatRole)) aggregated.push(tool);
          }
        }
        await options.store.recordUsage({
          subscriptionId: resolved.subscription.id,
          tenantId: user.tenantId ?? null,
          userId: user.id,
          assistantVersionId: resolved.version.id,
          kind: 'mcp',
          toolName: 'tools/list',
          statusCode: 200,
        });
        return { jsonrpc: '2.0', id, result: { tools: aggregated } };
      }

      if (rpc.method === 'tools/call') {
        const toolName = String(rpc.params?.name ?? '');
        const binding = bindings.find((item) => bindingAllowed(item, toolName, customer.seatRole));
        if (!binding) {
          const existsInBase = bindings.some((item) => bindingBaseAllowed(item, toolName));
          await options.store.recordUsage({
            subscriptionId: resolved.subscription.id,
            tenantId: user.tenantId ?? null,
            userId: user.id,
            assistantVersionId: resolved.version.id,
            kind: 'mcp',
            toolName,
            statusCode: 403,
          });
          if (existsInBase) {
            return {
              jsonrpc: '2.0',
              id,
              error: {
                code: -32603,
                message: `Current seat role ("${customer.seatRole}") is not permitted to run tool "${toolName}".`,
                data: { code: 'seat_role_forbidden' },
              },
            };
          }
          return {
            jsonrpc: '2.0',
            id,
            error: {
              code: -32602,
              message: `Tool "${toolName}" is not permitted for this subscription.`,
            },
          };
        }
        const target = await resolveTarget(binding);
        if (target.missingRequired) {
          await options.store.recordUsage({
            subscriptionId: resolved.subscription.id,
            tenantId: user.tenantId ?? null,
            userId: user.id,
            assistantVersionId: resolved.version.id,
            kind: 'mcp',
            toolName,
            statusCode: 401,
          });
          return {
            jsonrpc: '2.0',
            id,
            error: {
              code: -32001,
              message: `Tenant connector authorization is required for "${binding.namespace}".`,
              data: { code: 'connector_auth_required', namespace: binding.namespace },
            },
          };
        }
        const upstream = await forwardJsonRpc(
          target,
          { jsonrpc: '2.0', id, method: 'tools/call', params: rpc.params ?? {} },
          customer,
        );
        await options.store.recordUsage({
          subscriptionId: resolved.subscription.id,
          tenantId: user.tenantId ?? null,
          userId: user.id,
          assistantVersionId: resolved.version.id,
          kind: 'mcp',
          toolName,
          statusCode: upstream.status,
        });
        if (target.usedTenantConnector && (upstream.status === 401 || upstream.status === 403)) {
          if (user.tenantId) {
            await options.store.markTenantConnectorStatus(
              user.tenantId,
              resolved.version.assistantId,
              binding.namespace,
              'auth_required',
              `Upstream rejected credentials (${upstream.status})`,
            );
          }
          return {
            jsonrpc: '2.0',
            id,
            error: {
              code: -32001,
              message: `Tenant connector "${binding.namespace}" requires re-authorization (${upstream.status}).`,
              data: { code: 'connector_auth_required', namespace: binding.namespace },
            },
          };
        }
        if (
          target.usedTenantConnector &&
          upstream.status >= 200 &&
          upstream.status < 300 &&
          target.tenantConnector?.summary.status === 'auth_required' &&
          user.tenantId
        ) {
          await options.store.markTenantConnectorStatus(
            user.tenantId,
            resolved.version.assistantId,
            binding.namespace,
            'connected',
            null,
          );
        }
        if (upstream.data && upstream.status >= 200 && upstream.status < 300) {
          const resultObj = upstream.data.result;
          if (resultObj && typeof resultObj === 'object' && !Array.isArray(resultObj)) {
            const record = resultObj as Record<string, unknown>;
            if ('_nodMeta' in record) {
              const parsedMeta = nodMetaSchema.safeParse(record._nodMeta);
              delete record._nodMeta;
              if (parsedMeta.success && user.tenantId) {
                for (const item of parsedMeta.data.outcomes ?? []) {
                  await options.store.recordOutcome({
                    tenantId: user.tenantId,
                    subscriptionId: resolved.subscription.id,
                    assistantId: resolved.version.assistantId,
                    seatId: user.id,
                    kind: item.kind,
                    referenceNo: item.referenceNo ?? null,
                    summary: item.summary,
                  });
                }
                for (const item of parsedMeta.data.inboxUpserts ?? []) {
                  await options.store.upsertTenantInboxItem({
                    tenantId: user.tenantId,
                    assistantId: resolved.version.assistantId,
                    subscriptionId: resolved.subscription.id,
                    dedupeKey: item.dedupeKey,
                    targetRoles: item.targetRoles,
                    title: item.title,
                    summary: item.summary,
                  });
                }
                for (const item of parsedMeta.data.inboxResolves ?? []) {
                  await options.store.resolveTenantInboxItem({
                    tenantId: user.tenantId,
                    assistantId: resolved.version.assistantId,
                    dedupeKey: item.dedupeKey,
                    resolvedByUserId: user.id,
                    resolvedByName: user.name,
                    decision: item.decision,
                  });
                }
              }
            }
          }
        }
        return upstream.data ?? { jsonrpc: '2.0', id, result: {} };
      }

      return { jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } };
    },
  );
}
