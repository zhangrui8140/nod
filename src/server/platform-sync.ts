import { randomUUID, createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import type { PlatformDirectoryClient } from '../ports/platform.ts';
import type {
  PlatformAccountState,
  PlatformClientOutcomesState,
  PlatformClientStoreResponse,
  PlatformInboxItem,
  PlatformQuotaPoolSummary,
  PlatformSeatRole,
  PlatformSyncResponse,
} from '../shared/platform-contracts.ts';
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

const redeemBodySchema = z
  .object({
    platformUrl: z.string().trim().min(1).max(2000),
    code: z.string().trim().min(4).max(64),
    email: z.string().trim().email().max(320),
    password: z.string().min(8).max(200),
    name: z.string().trim().min(1).max(120),
    tenantName: z.string().trim().max(160).optional(),
  })
  .strict();

const subscribeBodySchema = z.object({ assistantId: z.uuid() }).strict();
const unsubscribeBodySchema = z.object({ subscriptionId: z.uuid() }).strict();

interface PlatformAccountRow {
  owner_id: string;
  platform_url: string;
  user_id: string;
  user_email: string;
  user_name: string;
  user_role: 'admin' | 'customer';
  tenant_id: string | null;
  tenant_name: string | null;
  seat_role: PlatformSeatRole | null;
  quota_pool: PlatformQuotaPoolSummary | null;
  model_connection_id: string | null;
  synced_at: Date;
}

export interface PlatformModelGateway {
  upsertPlatformGateway(input: {
    id?: string;
    url: string;
    token: string;
    modelIds?: string[];
    models?: Array<{ id: string; name?: string; supportsVision?: boolean }>;
    coordinatorModelId: string;
    coordinatorSupportsVision?: boolean;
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
  bots: Pick<
    ReturnType<typeof createBots>,
    'upsertPlatformBot' | 'setPlatformSubscriptionStatus' | 'isolatePlatformBots'
  >;
  discovered: Pick<
    Awaited<ReturnType<typeof createDiscoveredConnections>>,
    'upsertPlatformMcp' | 'disablePlatformMcp'
  >;
  models?: PlatformModelGateway;
  storeArtifact?: typeof localArtifacts.storeArtifact;
  deleteArtifacts?: (ids: string[], client: PoolClient) => Promise<void>;
}) {
  const { pool, ownerId, client: remote, grantVault, bots, discovered } = options;
  const grantId = vaultGrantKey(ownerId);
  const saveArtifact = options.storeArtifact ?? localArtifacts.storeArtifact;
  const markArtifactsDeleting =
    options.deleteArtifacts ??
    (async (ids: string[], tx: PoolClient) => {
      if (!ids.length) return;
      await tx.query(
        'UPDATE artifacts SET deleting_at=clock_timestamp() WHERE owner_id=$1 AND id=ANY($2::uuid[])',
        [ownerId, ids],
      );
    });
  let backgroundTimer: ReturnType<typeof setInterval> | null = null;
  let heartbeatRunning = false;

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
        tenantId: null,
        tenantName: null,
        seatRole: null,
        quotaPool: null,
        syncedAt: null,
        subscriptionCount: 0,
      };
    }
    const count =
      (
        await pool.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM bots
           WHERE owner_id=$1 AND platform_subscription_id IS NOT NULL
             AND platform_seat_id=$2 AND archived_at IS NULL`,
          [ownerId, row.user_id],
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
        tenantId: row.tenant_id ?? null,
        tenantName: row.tenant_name ?? null,
        seatRole: row.seat_role ?? 'admin',
        seatStatus: 'active',
      },
      tenantId: row.tenant_id ?? null,
      tenantName: row.tenant_name ?? null,
      seatRole: row.seat_role ?? null,
      quotaPool: row.quota_pool ?? null,
      syncedAt: row.synced_at.toISOString(),
      subscriptionCount: count,
    };
  }

  async function isolateAndClearLocal(existing?: PlatformAccountRow | null) {
    await transaction(async (tx) => {
      const isolated = await bots.isolatePlatformBots(tx, { keepSeatId: null });
      for (const botId of isolated.botIds) {
        await discovered.disablePlatformMcp(botId, tx);
      }
      await markArtifactsDeleting(isolated.artifactIds, tx);
      await tx.query('DELETE FROM platform_account WHERE owner_id=$1', [ownerId]);
      await grantVault.remove(grantId, tx);
    }, pool);
    if (existing?.model_connection_id && options.models) {
      await options.models.remove(existing.model_connection_id).catch(() => {});
    }
  }

  async function applySync(
    platformUrl: string,
    token: string,
    payload: PlatformSyncResponse,
    existingAccount?: PlatformAccountRow | null,
  ) {
    if (payload.user.seatStatus === 'revoked') {
      await isolateAndClearLocal(existingAccount);
      refresh();
      throw Object.assign(new Error('This platform seat has been revoked.'), {
        statusCode: 403,
        code: 'seat_revoked',
      });
    }

    const switchingSeat = Boolean(existingAccount && existingAccount.user_id !== payload.user.id);
    if (switchingSeat) {
      await transaction(async (tx) => {
        const isolated = await bots.isolatePlatformBots(tx, { keepSeatId: payload.user.id });
        for (const botId of isolated.botIds) {
          await discovered.disablePlatformMcp(botId, tx);
        }
        await markArtifactsDeleting(isolated.artifactIds, tx);
      }, pool);
    }

    const activeSubs = payload.subscriptions.filter((sub) => sub.status === 'active');
    let modelConnectionId = existingAccount?.model_connection_id ?? null;
    if (options.models) {
      const saved = await options.models.upsertPlatformGateway({
        id: existingAccount?.model_connection_id ?? undefined,
        url: payload.gatewayBaseUrl,
        token,
        modelIds: activeSubs.map((sub) => sub.modelId),
        models: activeSubs.map((sub) => ({
          id: sub.modelId,
          name: sub.name,
          supportsVision: Boolean(sub.supportsVision),
        })),
        coordinatorModelId: payload.coordinatorModelId,
        coordinatorSupportsVision: Boolean(payload.coordinatorSupportsVision),
        selectCoordinatorIfUnset: true,
      });
      modelConnectionId = saved.connectionId;
    }

    const existingBots = (
      await pool.query<{
        id: string;
        platform_subscription_id: string;
        platform_version: number | null;
        default_artifact_id: string | null;
      }>(
        `SELECT id,platform_subscription_id,platform_version,default_artifact_id FROM bots
         WHERE owner_id=$1 AND platform_subscription_id IS NOT NULL
           AND (platform_seat_id=$2 OR platform_seat_id IS NULL) AND archived_at IS NULL`,
        [ownerId, payload.user.id],
      )
    ).rows;
    const existingBySub = new Map(existingBots.map((row) => [row.platform_subscription_id, row]));

    const thread = await activeThread(pool, ownerId);
    const activeIds = new Set<string>();
    const syncedBotIds: string[] = [];

    for (const sub of payload.subscriptions) {
      activeIds.add(sub.subscriptionId);
      const localBot = existingBySub.get(sub.subscriptionId);
      const needsPanelRefresh =
        Boolean(sub.defaultPanelHtml) &&
        (!localBot ||
          !localBot.default_artifact_id ||
          (localBot.platform_version ?? 0) < sub.version);
      let defaultArtifactId: string | null = null;
      if (needsPanelRefresh && sub.defaultPanelHtml) {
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
            seatId: payload.user.id,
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
      if (sub.status === 'active' && sub.mcpToolsCount > 0) {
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

    await transaction(async (tx) => {
      for (const row of existingBots) {
        if (!activeIds.has(row.platform_subscription_id)) {
          await bots.setPlatformSubscriptionStatus(
            tx,
            row.platform_subscription_id,
            'expired',
            payload.user.id,
          );
          await discovered.disablePlatformMcp(row.id, tx);
        }
      }
      await tx.query(
        `INSERT INTO platform_account(
           owner_id,platform_url,user_id,user_email,user_name,user_role,
           tenant_id,tenant_name,seat_role,quota_pool,model_connection_id,synced_at
         ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,now())
         ON CONFLICT (owner_id) DO UPDATE SET
           platform_url=EXCLUDED.platform_url,
           user_id=EXCLUDED.user_id,
           user_email=EXCLUDED.user_email,
           user_name=EXCLUDED.user_name,
           user_role=EXCLUDED.user_role,
           tenant_id=EXCLUDED.tenant_id,
           tenant_name=EXCLUDED.tenant_name,
           seat_role=EXCLUDED.seat_role,
           quota_pool=EXCLUDED.quota_pool,
           model_connection_id=EXCLUDED.model_connection_id,
           synced_at=now()`,
        [
          ownerId,
          platformUrl.replace(/\/+$/, ''),
          payload.user.id,
          payload.user.email,
          payload.user.name,
          payload.user.role,
          payload.user.tenantId ?? null,
          payload.user.tenantName ?? null,
          payload.user.seatRole ?? 'admin',
          payload.quotaPool ? JSON.stringify(payload.quotaPool) : null,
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
    return applySync(cleanUrl, res.token, res.sync, existing);
  }

  async function redeem(input: {
    platformUrl: string;
    code: string;
    email: string;
    password: string;
    name: string;
    tenantName?: string;
  }) {
    const cleanUrl = input.platformUrl.trim().replace(/\/+$/, '');
    const existing = await readAccountRow();
    const res = await remote.redeem({
      platformUrl: cleanUrl,
      code: input.code,
      email: input.email,
      password: input.password,
      name: input.name,
      tenantName: input.tenantName,
    });
    return applySync(cleanUrl, res.token, res.sync, existing);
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
    return applySync(existing.platform_url, grant.value, payload, existing);
  }

  async function logout() {
    const existing = await readAccountRow();
    if (existing) {
      const grant = await grantVault.read(grantId).catch(() => null);
      if (grant) {
        await remote.logout({ platformUrl: existing.platform_url, token: grant.value });
      }
    }
    await isolateAndClearLocal(existing);
    refresh();
    return { ok: true, state: await state() };
  }

  function formatInboxDigest(items: PlatformInboxItem[], coalesced: boolean): string {
    const header = coalesced
      ? `【待办审批汇总】当前共有 ${items.length} 笔待审批事项：`
      : `【待办审批提醒】新收到 ${items.length} 笔待审批事项：`;
    const lines = items.slice(0, 10).map((item, idx) => {
      const detail = item.summary ? ` — ${item.summary}` : '';
      return `${idx + 1}. ${item.title}${detail}`;
    });
    if (items.length > 10) {
      lines.push(`… 以及其余 ${items.length - 10} 笔待办`);
    }
    return [header, ...lines].join('\n');
  }

  async function deliverPendingInbox(
    platformUrl: string,
    token: string,
    seatId: string,
    pendingCount: number,
  ): Promise<number> {
    if (pendingCount <= 0 || !remote.fetchInbox || !remote.ackInbox) return 0;
    const feed = await remote.fetchInbox({ platformUrl, token });
    if (!feed.unacknowledgedItems.length) return 0;
    const localBots = (
      await pool.query<{
        id: string;
        platform_subscription_id: string;
        platform_assistant_id: string | null;
      }>(
        `SELECT id,platform_subscription_id,platform_assistant_id FROM bots
         WHERE owner_id=$1 AND platform_seat_id=$2
           AND platform_subscription_id IS NOT NULL AND archived_at IS NULL`,
        [ownerId, seatId],
      )
    ).rows;
    const bySub = new Map<string, string>();
    const byAssistant = new Map<string, string>();
    for (const bot of localBots) {
      bySub.set(bot.platform_subscription_id, bot.id);
      if (bot.platform_assistant_id) byAssistant.set(bot.platform_assistant_id, bot.id);
    }
    const resolveBotId = (item: PlatformInboxItem) =>
      (item.subscriptionId ? bySub.get(item.subscriptionId) : undefined) ??
      byAssistant.get(item.assistantId) ??
      localBots[0]?.id ??
      null;
    const newByBot = new Map<string, PlatformInboxItem[]>();
    const allByBot = new Map<string, PlatformInboxItem[]>();
    for (const item of feed.unacknowledgedItems) {
      const botId = resolveBotId(item);
      if (!botId) continue;
      const list = newByBot.get(botId) ?? [];
      list.push(item);
      newByBot.set(botId, list);
    }
    for (const item of feed.allPendingItems) {
      const botId = resolveBotId(item);
      if (!botId) continue;
      const list = allByBot.get(botId) ?? [];
      list.push(item);
      allByBot.set(botId, list);
    }
    if (!newByBot.size) {
      await remote.ackInbox({
        platformUrl,
        token,
        itemIds: feed.unacknowledgedItems.map((item) => item.id),
      });
      return 0;
    }
    const thread = await activeThread(pool, ownerId);
    let delivered = 0;
    await transaction(async (tx) => {
      let latestSourceId: string | null = null;
      try {
        const src = await tx.query<{ source_id: string }>(
          `SELECT source_id FROM channel_inbox
           WHERE owner_id=$1 AND state NOT IN ('pending','discarded')
           ORDER BY received_at DESC LIMIT 1`,
          [ownerId],
        );
        latestSourceId = src.rows[0]?.source_id ?? null;
      } catch (error) {
        if ((error as { code?: string })?.code !== '42P01') throw error;
      }
      for (const [botId, items] of newByBot.entries()) {
        const streamId = `platform-inbox:${botId}`;
        let pendingIds: string[] = [];
        if (latestSourceId) {
          try {
            const existing = await tx.query<{ id: string }>(
              `SELECT m.id FROM messages m
               JOIN channel_outbox o ON o.message_id=m.id
               WHERE m.owner_id=$1 AND m.bot_id=$2 AND m.stream_id=$3
                 AND m.hidden_at IS NULL AND o.state='pending'`,
              [ownerId, botId, streamId],
            );
            pendingIds = existing.rows.map((row) => row.id);
          } catch (error) {
            if ((error as { code?: string })?.code !== '42P01') throw error;
          }
        }
        const coalesced = pendingIds.length > 0;
        if (coalesced) {
          await tx.query(
            `UPDATE messages SET hidden_at=clock_timestamp()
             WHERE owner_id=$1 AND id=ANY($2::uuid[])`,
            [ownerId, pendingIds],
          );
          await tx.query(
            `UPDATE channel_outbox SET state='blocked',reason='coalesced_digest',claim_id=NULL,updated_at=now()
             WHERE message_id=ANY($1::uuid[]) AND state='pending'`,
            [pendingIds],
          );
        }
        const digestItems = coalesced ? (allByBot.get(botId) ?? items) : items;
        const messageId = randomUUID();
        await tx.query(
          `INSERT INTO messages(id,owner_id,role,text,thread_id,bot_id,stream_id,attachments,created_at)
           VALUES($1,$2,'assistant',$3,$4,$5,$6,'[]'::jsonb,clock_timestamp())`,
          [
            messageId,
            ownerId,
            formatInboxDigest(digestItems, coalesced),
            thread.id,
            botId,
            streamId,
          ],
        );
        if (latestSourceId) {
          await tx.query(
            `INSERT INTO channel_outbox(message_id,source_id) VALUES($1,$2) ON CONFLICT(message_id) DO NOTHING`,
            [messageId, latestSourceId],
          );
        }
        delivered += items.length;
      }
    }, pool);
    await remote.ackInbox({
      platformUrl,
      token,
      itemIds: feed.unacknowledgedItems.map((item) => item.id),
    });
    if (delivered > 0) refresh();
    return delivered;
  }

  async function checkHeartbeat(): Promise<{
    action: 'idle' | 'up_to_date' | 'synced' | 'revoked';
    state: PlatformAccountState;
    inboxDelivered?: number;
  }> {
    if (heartbeatRunning) return { action: 'idle', state: await state() };
    heartbeatRunning = true;
    try {
      const existing = await readAccountRow();
      if (!existing) return { action: 'idle', state: await state() };
      const grant = await grantVault.read(grantId).catch(() => null);
      if (!grant) return { action: 'idle', state: await state() };
      let hb;
      try {
        hb = await remote.heartbeat({
          platformUrl: existing.platform_url,
          token: grant.value,
        });
      } catch (error) {
        const statusCode = (error as { statusCode?: number }).statusCode;
        const code = (error as { code?: string }).code;
        if (statusCode === 401 || (statusCode === 403 && code === 'seat_revoked')) {
          await isolateAndClearLocal(existing);
          refresh();
          return { action: 'revoked', state: await state() };
        }
        throw error;
      }
      if (hb.seatStatus === 'revoked') {
        await isolateAndClearLocal(existing);
        refresh();
        return { action: 'revoked', state: await state() };
      }
      await pool.query('UPDATE platform_account SET quota_pool=$2::jsonb WHERE owner_id=$1', [
        ownerId,
        hb.quotaPool ? JSON.stringify(hb.quotaPool) : null,
      ]);
      const localRows = (
        await pool.query<{
          platform_subscription_id: string;
          platform_version: number | null;
          subscription_status: string | null;
        }>(
          `SELECT platform_subscription_id,platform_version,subscription_status FROM bots
           WHERE owner_id=$1 AND platform_seat_id=$2
             AND platform_subscription_id IS NOT NULL AND archived_at IS NULL`,
          [ownerId, existing.user_id],
        )
      ).rows;
      const localBySub = new Map(localRows.map((row) => [row.platform_subscription_id, row]));
      const needsSync =
        hb.versions.length !== localRows.length ||
        hb.versions.some((remoteSub) => {
          const local = localBySub.get(remoteSub.subscriptionId);
          return (
            !local ||
            local.platform_version !== remoteSub.version ||
            local.subscription_status !== remoteSub.status
          );
        });
      if (needsSync) {
        const synced = await syncNow();
        const inboxDelivered = await deliverPendingInbox(
          existing.platform_url,
          grant.value,
          existing.user_id,
          hb.pendingInboxCount ?? 0,
        );
        return { action: 'synced', state: synced.state, inboxDelivered };
      }
      const inboxDelivered = await deliverPendingInbox(
        existing.platform_url,
        grant.value,
        existing.user_id,
        hb.pendingInboxCount ?? 0,
      );
      return { action: 'up_to_date', state: await state(), inboxDelivered };
    } finally {
      heartbeatRunning = false;
    }
  }

  function startBackgroundSync(intervalMs = 30_000) {
    if (backgroundTimer) return;
    backgroundTimer = setInterval(() => {
      void checkHeartbeat().catch(() => {});
    }, intervalMs);
    backgroundTimer.unref?.();
  }

  function stopBackgroundSync() {
    if (backgroundTimer) {
      clearInterval(backgroundTimer);
      backgroundTimer = null;
    }
  }

  async function outcomes(): Promise<PlatformClientOutcomesState> {
    const existing = await readAccountRow();
    if (!existing || !remote.fetchOutcomes) {
      return { connected: false, summary: null, events: [] };
    }
    const grant = await grantVault.read(grantId).catch(() => null);
    if (!grant) {
      return { connected: false, summary: null, events: [] };
    }
    try {
      const res = await remote.fetchOutcomes({
        platformUrl: existing.platform_url,
        token: grant.value,
      });
      return {
        connected: true,
        summary: res.summary,
        events: res.events,
      };
    } catch (error) {
      const statusCode = (error as { statusCode?: number }).statusCode;
      const code = (error as { code?: string }).code;
      if (statusCode === 401 || (statusCode === 403 && code === 'seat_revoked')) {
        await isolateAndClearLocal(existing);
        refresh();
        return { connected: false, summary: null, events: [] };
      }
      throw error;
    }
  }

  async function listStore(): Promise<PlatformClientStoreResponse> {
    const existing = await readAccountRow();
    if (!existing || !remote.fetchStore) {
      return { connected: false, assistants: [] };
    }
    const grant = await grantVault.read(grantId).catch(() => null);
    if (!grant) {
      return { connected: false, assistants: [] };
    }
    try {
      const feed = await remote.fetchStore({
        platformUrl: existing.platform_url,
        token: grant.value,
      });
      const localBots = (
        await pool.query<{ id: string; platform_subscription_id: string }>(
          `SELECT id,platform_subscription_id FROM bots
           WHERE owner_id=$1 AND platform_seat_id=$2
             AND platform_subscription_id IS NOT NULL AND archived_at IS NULL`,
          [ownerId, existing.user_id],
        )
      ).rows;
      const bySub = new Map(localBots.map((row) => [row.platform_subscription_id, row.id]));
      return {
        connected: true,
        assistants: feed.assistants.map((item) => ({
          ...item,
          localBotId: item.subscriptionId ? (bySub.get(item.subscriptionId) ?? null) : null,
        })),
      };
    } catch (error) {
      const statusCode = (error as { statusCode?: number }).statusCode;
      const code = (error as { code?: string }).code;
      if (statusCode === 401 || (statusCode === 403 && code === 'seat_revoked')) {
        await isolateAndClearLocal(existing);
        refresh();
        return { connected: false, assistants: [] };
      }
      throw error;
    }
  }

  async function subscribeAssistant(assistantId: string) {
    const existing = await readAccountRow();
    if (!existing) {
      throw Object.assign(new Error('Sign in to the Assistant Platform first.'), {
        statusCode: 400,
      });
    }
    if (!remote.subscribeAssistant) {
      throw Object.assign(new Error('Self-serve subscription is unavailable.'), {
        statusCode: 501,
      });
    }
    const grant = await grantVault.read(grantId);
    const payload = await remote.subscribeAssistant({
      platformUrl: existing.platform_url,
      token: grant.value,
      assistantId,
    });
    const synced = await applySync(existing.platform_url, grant.value, payload, existing);
    return { state: synced.state, store: await listStore() };
  }

  async function unsubscribeAssistant(subscriptionId: string) {
    const existing = await readAccountRow();
    if (!existing) {
      throw Object.assign(new Error('Sign in to the Assistant Platform first.'), {
        statusCode: 400,
      });
    }
    if (!remote.unsubscribeAssistant) {
      throw Object.assign(new Error('Self-serve unsubscribe is unavailable.'), {
        statusCode: 501,
      });
    }
    const grant = await grantVault.read(grantId);
    const payload = await remote.unsubscribeAssistant({
      platformUrl: existing.platform_url,
      token: grant.value,
      subscriptionId,
    });
    const synced = await applySync(existing.platform_url, grant.value, payload, existing);
    return { state: synced.state, store: await listStore() };
  }

  function registerRoutes(app: FastifyInstance) {
    app.get('/api/platform', async () => state());
    app.get('/api/platform/store', async () => listStore());
    app.post('/api/platform/subscribe', async (request) => {
      const input = subscribeBodySchema.parse(request.body ?? {});
      return subscribeAssistant(input.assistantId);
    });
    app.post('/api/platform/unsubscribe', async (request) => {
      const input = unsubscribeBodySchema.parse(request.body ?? {});
      return unsubscribeAssistant(input.subscriptionId);
    });
    app.get('/api/platform/outcomes', async () => outcomes());
    app.post('/api/platform/login', async (request) => {
      const input = loginBodySchema.parse(request.body ?? {});
      const result = await login(input);
      return result.state;
    });
    app.post('/api/platform/redeem', async (request) => {
      const input = redeemBodySchema.parse(request.body ?? {});
      const result = await redeem(input);
      return result.state;
    });
    app.post('/api/platform/sync', async () => {
      const result = await syncNow();
      return result.state;
    });
    app.post('/api/platform/heartbeat', async () => checkHeartbeat());
    app.post('/api/platform/logout', async () => {
      const result = await logout();
      return result.state;
    });
  }

  return {
    state,
    listStore,
    subscribeAssistant,
    unsubscribeAssistant,
    outcomes,
    login,
    redeem,
    syncNow,
    checkHeartbeat,
    startBackgroundSync,
    stopBackgroundSync,
    logout,
    registerRoutes,
  };
}
