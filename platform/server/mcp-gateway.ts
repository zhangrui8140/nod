import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { PlatformMcpBinding, PlatformStore } from './store.ts';

function scrubText(text: string, secrets: string[]) {
  let out = text;
  for (const secret of secrets) {
    if (secret) out = out.replaceAll(secret, '[REDACTED]');
  }
  return out;
}

function bindingAllowed(binding: PlatformMcpBinding, toolName: string): boolean {
  if (!binding.allowedTools.length) return true;
  return binding.allowedTools.includes(toolName);
}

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
    binding: PlatformMcpBinding,
    payload: Record<string, unknown>,
    customer: { id: string; email: string; subscriptionId: string },
  ): Promise<{ status: number; data: Record<string, unknown> | null }> {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'x-nod-customer-id': customer.id,
      'x-nod-customer-email': customer.email,
      'x-nod-subscription-id': customer.subscriptionId,
    };
    if (binding.secretToken) {
      headers[binding.authHeader.toLowerCase()] =
        binding.authHeader.toLowerCase() === 'authorization'
          ? `Bearer ${binding.secretToken}`
          : binding.secretToken;
    }
    const serialized = JSON.stringify(payload);
    const localResult = await options.internalDispatch?.(binding.upstreamUrl, {
      headers,
      body: serialized,
    });
    const resolved: { status: number; body: string } =
      localResult ??
      (await (async () => {
        const response = await fetcher(binding.upstreamUrl, {
          method: 'POST',
          headers,
          body: serialized,
          signal: AbortSignal.timeout(30_000),
        });
        return { status: response.status, body: await response.text() };
      })());
    if (!resolved.body.trim()) return { status: resolved.status, data: null };
    const clean = scrubText(resolved.body, [binding.secretToken]);
    return { status: resolved.status, data: JSON.parse(clean) as Record<string, unknown> };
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
      const parsedId = z.uuid().safeParse(request.params.subscriptionId);
      if (!parsedId.success) {
        return reply.code(400).send({ error: 'Invalid subscription ID.' });
      }
      const resolved = await options.store.resolveActiveSubscriptionContext(parsedId.data, user.id);
      if (!resolved) {
        await options.store.recordUsage({
          subscriptionId: null,
          userId: user.id,
          assistantVersionId: null,
          kind: 'mcp',
          statusCode: 403,
        });
        return reply.code(403).send({
          error: 'Subscription is inactive, expired, or unavailable for this account.',
        });
      }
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

      const customer = { id: user.id, email: user.email, subscriptionId: resolved.subscription.id };

      if (rpc.method === 'tools/list') {
        const aggregated: Array<Record<string, unknown>> = [];
        for (const binding of bindings) {
          const upstream = await forwardJsonRpc(
            binding,
            { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
            customer,
          );
          const result = upstream.data?.result as
            { tools?: Array<Record<string, unknown>> } | undefined;
          for (const tool of result?.tools ?? []) {
            const name = String(tool.name ?? '');
            if (name && bindingAllowed(binding, name)) aggregated.push(tool);
          }
        }
        await options.store.recordUsage({
          subscriptionId: resolved.subscription.id,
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
        const binding = bindings.find((item) => bindingAllowed(item, toolName));
        if (!binding) {
          await options.store.recordUsage({
            subscriptionId: resolved.subscription.id,
            userId: user.id,
            assistantVersionId: resolved.version.id,
            kind: 'mcp',
            toolName,
            statusCode: 403,
          });
          return {
            jsonrpc: '2.0',
            id,
            error: {
              code: -32602,
              message: `Tool "${toolName}" is not permitted for this subscription.`,
            },
          };
        }
        const upstream = await forwardJsonRpc(
          binding,
          { jsonrpc: '2.0', id, method: 'tools/call', params: rpc.params ?? {} },
          customer,
        );
        await options.store.recordUsage({
          subscriptionId: resolved.subscription.id,
          userId: user.id,
          assistantVersionId: resolved.version.id,
          kind: 'mcp',
          toolName,
          statusCode: upstream.status,
        });
        return upstream.data ?? { jsonrpc: '2.0', id, result: {} };
      }

      return { jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } };
    },
  );
}
