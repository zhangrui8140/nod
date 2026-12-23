import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import type { PlatformDirectoryClient } from '../ports/platform.ts';
import type { PlatformAccountState, PlatformSyncResponse } from '../shared/platform-contracts.ts';
import type { ModelSelection } from '../shared/models.ts';
import type { createBots } from './bots.ts';
import type { createDiscoveredConnections } from './discovered-connections.ts';
import type { createAppGrantVault } from './vault-app-grants.ts';
import { localArtifacts } from './artifacts.ts';
import { activeThread } from './thread.ts';
import { refresh } from './events.ts';
import { transaction } from './transaction.ts';

function vaultGrantKey(ownerId: string): string {
  const hash = createHash('sha256').update(`platform-token:${ownerId}`).digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

function isLoopbackUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    return (
      url.hostname === '127.0.0.1' ||
      url.hostname === 'localhost' ||
      url.hostname === '::1' ||
      url.hostname === '[::1]'
    );
  } catch {
    return false;
  }
}

const loginBodySchema = z
  .object({
    platformUrl: z.string().trim().min(1).max(2000),
    email: z.string().trim().email().max(320),
    password: z.string().min(1).max(200),
  })
  .strict();

interface PlatformAccountRow {
  owner_id: string;
  platform_url: string;
  user_id: string;
  user_email: string;
  user_name: string;
  user_role: 'admin' | 'customer';
  model_connection_id: string | null;
  synced_at: Date;
}

export interface PlatformModelGateway {
  upsertPlatformGateway(input: {
    id?: string;
    url: string;
    token: string;
    modelIds: string[];
    coordinatorModelId: string;
    selectCoordinatorIfUnset?: boolean;
  }): Promise<{ connectionId: string }>;
  remove(id: string): Promise<void>;
  setProtectedConnectionCheck(check: (id: string) => Promise<boolean>): void;
}

export function createPlatformSync(options: {
  pool: Pool;
  ownerId: string;
  client: PlatformDirectoryClient;
  grantVault: Awaited<ReturnType<typeof createAppGrantVault>>;
  bots: Pick<ReturnType<typeof createBots>, 'upsertPlatformBot' | 'setPlatformSubscriptionStatus'>;
  discovered: Pick<
    Awaited<ReturnType<typeof createDiscoveredConnections>>,
    'upsertPlatformMcp' | 'disablePlatformMcp'
  >;
  models?: PlatformModelGateway;
  storeArtifact?: typeof localArtifacts.storeArtifact;
}) {
  const { pool, ownerId, client: remote, grantVault, bots, discovered } = options;
  const grantId = vaultGrantKey(ownerId);
  const saveArtifact = options.storeArtifact ?? localArtifacts.storeArtifact;

  async function readAccountRow(db: Pool | PoolClient = pool) {
    return (
      await db.query<PlatformAccountRow>('SELECT * FROM platform_account WHERE owner_id=$1', [
        ownerId,
      ])
    ).rows[0];
  }

  options.models?.setProtectedConnectionCheck(async (connectionId) => {
    const row = await readAccountRow();
    return Boolean(row?.model_connection_id && row.model_connection_id === connectionId);
  });

  async function state(): Promise<PlatformAccountState> {
    const row = await readAccountRow();
    if (!row) {
      return {
        connected: false,
        platformUrl: null,
        user: null,
        syncedAt: null,
        subscriptionCount: 0,
      };
    }
    const count =
      (
        await pool.query<{ n: number }>(
          'SELECT count(*)::int AS n FROM bots WHERE owner_id=$1 AND platform_subscription_id IS NOT NULL AND archived_at IS NULL',
          [ownerId],
        )
      ).rows[0]?.n ?? 0;
    return {
      connected: true,
      platformUrl: row.platform_url,
      user: {
        id: row.user_id,
        email: row.user_email,
        name: row.user_name,
        role: row.user_role,
      },
      syncedAt: row.synced_at.toISOString(),
      subscriptionCount: count,
    };
  }

  async function applySync(
    platformUrl: string,
    token: string,
    payload: PlatformSyncResponse,
    existingConnectionId?: string | null,
  ) {
    const modelIds = payload.subscriptions
      .filter((sub) => sub.status === 'active')
      .map((sub) => sub.modelId);
    let modelConnectionId = existingConnectionId ?? null;
    if (options.models) {
      const saved = await options.models.upsertPlatformGateway({
        id: existingConnectionId ?? undefined,
        url: payload.gatewayBaseUrl,
        token,
        modelIds,
        coordinatorModelId: payload.coordinatorModelId,
        selectCoordinatorIfUnset: true,
      });
      modelConnectionId = saved.connectionId;
    }

    const thread = await activeThread(pool, ownerId);
    const activeIds = new Set<string>();
    const syncedBotIds: string[] = [];

    for (const sub of payload.subscriptions) {
      activeIds.add(sub.subscriptionId);
      let defaultArtifactId: string | null = null;
      if (sub.defaultPanelHtml) {
        const artifact = await saveArtifact(
          Buffer.from(sub.defaultPanelHtml, 'utf8'),
          sub.defaultPanelTitle || `${sub.slug}-workbench.html`,
          'text/html',
          thread.id,
        );
        defaultArtifactId = artifact.id;
      }
      const modelSelection: ModelSelection = {
        connectionId: modelConnectionId ?? '00000000-0000-0000-0000-000000000000',
        modelId: sub.modelId,
        effort: 'off',
      };
      const botResult = await transaction(
        (tx) =>
          bots.upsertPlatformBot(tx, {
            subscriptionId: sub.subscriptionId,
            assistantId: sub.assistantId,
            name: sub.name,
            job: sub.job,
            avatar: sub.avatar,
            greeting: sub.greeting,
            version: sub.version,
            status: sub.status,
            model: modelSelection,
            quickActions: sub.quickActions,
            defaultArtifactId,
          }),
        pool,
      );
      syncedBotIds.push(botResult.id);
      if (sub.status === 'active') {
        await discovered.upsertPlatformMcp({
          botId: botResult.id,
          serviceSlug: `platform-${sub.slug}`.slice(0, 40),
          name: `${sub.name} (Platform)`,
          endpoint: sub.mcpEndpoint,
          token,
          local: isLoopbackUrl(sub.mcpEndpoint),
        });
      } else {
        await discovered.disablePlatformMcp(botResult.id);
      }
    }

    const removedRows = await pool.query<{ id: string; platform_subscription_id: string }>(
      `SELECT id,platform_subscription_id FROM bots
       WHERE owner_id=$1 AND platform_subscription_id IS NOT NULL AND archived_at IS NULL`,
      [ownerId],
    );
    await transaction(async (tx) => {
      for (const row of removedRows.rows) {
        if (!activeIds.has(row.platform_subscription_id)) {
          await bots.setPlatformSubscriptionStatus(tx, row.platform_subscription_id, 'expired');
          await discovered.disablePlatformMcp(row.id, tx);
        }
      }
      await tx.query(
        `INSERT INTO platform_account(
           owner_id,platform_url,user_id,user_email,user_name,user_role,model_connection_id,synced_at
         ) VALUES($1,$2,$3,$4,$5,$6,$7,now())
         ON CONFLICT (owner_id) DO UPDATE SET
           platform_url=EXCLUDED.platform_url,
           user_id=EXCLUDED.user_id,
           user_email=EXCLUDED.user_email,
           user_name=EXCLUDED.user_name,
           user_role=EXCLUDED.user_role,
           model_connection_id=EXCLUDED.model_connection_id,
           synced_at=now()`,
        [
          ownerId,
          platformUrl.replace(/\/+$/, ''),
          payload.user.id,
          payload.user.email,
          payload.user.name,
          payload.user.role,
          modelConnectionId,
        ],
      );
      await grantVault.put(grantId, token, tx);
    }, pool);

    refresh();
    return { botIds: syncedBotIds, state: await state() };
  }

  async function login(input: { platformUrl: string; email: string; password: string }) {
    const cleanUrl = input.platformUrl.trim().replace(/\/+$/, '');
    const existing = await readAccountRow();
    const res = await remote.login({
      platformUrl: cleanUrl,
      email: input.email,
      password: input.password,
    });
    return applySync(cleanUrl, res.token, res.sync, existing?.model_connection_id);
  }

  async function syncNow() {
    const existing = await readAccountRow();
    if (!existing) {
      throw Object.assign(new Error('Sign in to the Assistant Platform first.'), {
        statusCode: 400,
      });
    }
    const grant = await grantVault.read(grantId);
    const payload = await remote.fetchSubscriptions({
      platformUrl: existing.platform_url,
      token: grant.value,
    });
    return applySync(existing.platform_url, grant.value, payload, existing.model_connection_id);
  }

  async function logout() {
    const existing = await readAccountRow();
    if (existing) {
      const grant = await grantVault.read(grantId).catch(() => null);
      if (grant) {
        await remote.logout({ platformUrl: existing.platform_url, token: grant.value });
      }
    }
    const managedBots = await pool.query<{ id: string; platform_subscription_id: string }>(
      `SELECT id,platform_subscription_id FROM bots
       WHERE owner_id=$1 AND platform_subscription_id IS NOT NULL`,
      [ownerId],
    );
    await transaction(async (tx) => {
      for (const row of managedBots.rows) {
        await bots.setPlatformSubscriptionStatus(tx, row.platform_subscription_id, 'suspended');
        await discovered.disablePlatformMcp(row.id, tx);
      }
      await tx.query('DELETE FROM platform_account WHERE owner_id=$1', [ownerId]);
      await grantVault.remove(grantId, tx);
    }, pool);
    if (existing?.model_connection_id && options.models) {
      await options.models.remove(existing.model_connection_id).catch(() => {});
    }
    refresh();
    return { ok: true, state: await state() };
  }

  function registerRoutes(app: FastifyInstance) {
    app.get('/api/platform', async () => state());
    app.post('/api/platform/login', async (request) => {
      const input = loginBodySchema.parse(request.body ?? {});
      const result = await login(input);
      return result.state;
    });
    app.post('/api/platform/sync', async () => {
      const result = await syncNow();
      return result.state;
    });
    app.post('/api/platform/logout', async () => {
      const result = await logout();
      return result.state;
    });
  }

  return { state, login, syncNow, logout, registerRoutes };
}
