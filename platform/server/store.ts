import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import type {
  PlatformAssistantCatalogItem,
  PlatformQuickAction,
  PlatformSubscribedAssistant,
  PlatformSubscriptionStatus,
  PlatformUserRole,
  PlatformUserSummary,
} from '../../src/shared/platform-contracts.ts';
import {
  createSessionToken,
  hashPassword,
  hashSessionToken,
  openPlatformSecret,
  sealPlatformSecret,
  verifyPassword,
} from './crypto.ts';

export interface PlatformSkill {
  name: string;
  description: string;
  body: string;
}

export interface PlatformMcpBinding {
  id: string;
  namespace: string;
  upstreamUrl: string;
  authHeader: string;
  secretToken: string;
  allowedTools: string[];
}

export interface PlatformModelRoute {
  id: string;
  name: string;
  provider: 'openai-compatible' | 'built-in-demo';
  baseUrl: string;
  upstreamModelId: string;
  createdAt: string;
}

export interface PlatformModelRouteSecret extends PlatformModelRoute {
  apiKey: string;
}

export interface PlatformAssistantVersionAdmin {
  id: string;
  assistantId: string;
  version: number;
  systemPrompt: string;
  skills: PlatformSkill[];
  modelRouteId: string;
  greeting: string;
  quickActions: PlatformQuickAction[];
  defaultPanelTitle: string | null;
  defaultPanelHtml: string | null;
  mcpBindings: Array<{
    id: string;
    namespace: string;
    upstreamUrl: string;
    authHeader: string;
    hasSecret: boolean;
    allowedTools: string[];
  }>;
  createdAt: string;
}

export interface PlatformAssistantAdmin {
  id: string;
  slug: string;
  name: string;
  avatar: string;
  category: string;
  job: string;
  summary: string;
  status: 'draft' | 'published' | 'archived';
  currentVersionId: string | null;
  currentVersion: PlatformAssistantVersionAdmin | null;
  createdAt: string;
  updatedAt: string;
}

export interface PlatformAssistantVersionSecret {
  id: string;
  assistantId: string;
  assistantSlug: string;
  assistantName: string;
  version: number;
  systemPrompt: string;
  skills: PlatformSkill[];
  modelRoute: PlatformModelRouteSecret;
  greeting: string;
  quickActions: PlatformQuickAction[];
  defaultPanelTitle: string | null;
  defaultPanelHtml: string | null;
  mcpBindings: PlatformMcpBinding[];
}

export interface PlatformSubscriptionRecord {
  id: string;
  userId: string;
  userEmail: string;
  userName: string;
  assistantId: string;
  assistantSlug: string;
  assistantName: string;
  planName: string;
  status: PlatformSubscriptionStatus;
  tokenQuotaMonthly: number;
  tokensUsed: number;
  expiresAt: string | null;
  grantedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PlatformUsageLog {
  id: string;
  subscriptionId: string | null;
  userId: string;
  assistantVersionId: string | null;
  kind: 'llm' | 'mcp';
  toolName: string | null;
  inputTokens: number;
  outputTokens: number;
  statusCode: number;
  createdAt: string;
}

export interface CreateAssistantInput {
  slug: string;
  name: string;
  avatar?: string;
  category: string;
  job: string;
  summary: string;
  status?: 'draft' | 'published' | 'archived';
}

export interface PublishVersionInput {
  assistantId: string;
  systemPrompt: string;
  skills: PlatformSkill[];
  modelRouteId: string;
  greeting: string;
  quickActions?: PlatformQuickAction[];
  defaultPanelTitle?: string | null;
  defaultPanelHtml?: string | null;
  mcpBindings: Array<{
    id?: string;
    namespace: string;
    upstreamUrl: string;
    authHeader?: string;
    secretToken?: string;
    allowedTools?: string[];
  }>;
}

export interface CreateSubscriptionInput {
  userId: string;
  assistantId: string;
  planName?: string;
  status?: PlatformSubscriptionStatus;
  tokenQuotaMonthly?: number;
  expiresAt?: string | null;
  grantedBy?: string | null;
}

export interface PlatformStore {
  createUser(input: {
    email: string;
    password: string;
    name: string;
    role?: PlatformUserRole;
  }): Promise<PlatformUserSummary>;
  authenticateUser(email: string, password: string): Promise<PlatformUserSummary | null>;
  findUserByEmail(email: string): Promise<PlatformUserSummary | null>;
  listUsers(): Promise<PlatformUserSummary[]>;
  createSession(
    userId: string,
    clientType: 'web' | 'nod_desktop',
    ttlDays?: number,
  ): Promise<{ token: string; expiresAt: string }>;
  resolveSession(token: string): Promise<PlatformUserSummary | null>;
  revokeSession(token: string): Promise<void>;
  createModelRoute(input: {
    name: string;
    provider: 'openai-compatible' | 'built-in-demo';
    baseUrl: string;
    apiKey: string;
    upstreamModelId: string;
  }): Promise<PlatformModelRoute>;
  listModelRoutes(): Promise<PlatformModelRoute[]>;
  getDefaultCoordinatorRoute(): Promise<PlatformModelRouteSecret | null>;
  createAssistant(input: CreateAssistantInput): Promise<PlatformAssistantAdmin>;
  updateAssistantStatus(
    assistantId: string,
    status: 'draft' | 'published' | 'archived',
  ): Promise<PlatformAssistantAdmin>;
  publishVersion(input: PublishVersionInput): Promise<PlatformAssistantAdmin>;
  listAssistantsAdmin(): Promise<PlatformAssistantAdmin[]>;
  listPublishedCatalog(): Promise<PlatformAssistantCatalogItem[]>;
  grantSubscription(input: CreateSubscriptionInput): Promise<PlatformSubscriptionRecord>;
  updateSubscription(
    subscriptionId: string,
    patch: {
      status?: PlatformSubscriptionStatus;
      tokenQuotaMonthly?: number;
      expiresAt?: string | null;
      planName?: string;
    },
  ): Promise<PlatformSubscriptionRecord>;
  listSubscriptionsAdmin(): Promise<PlatformSubscriptionRecord[]>;
  listUserSubscriptions(
    userId: string,
    platformBaseUrl: string,
  ): Promise<PlatformSubscribedAssistant[]>;
  resolveActiveSubscriptionContext(
    subscriptionId: string,
    userId: string,
  ): Promise<{
    subscription: PlatformSubscriptionRecord;
    version: PlatformAssistantVersionSecret;
  } | null>;
  getSubscriptionById(subscriptionId: string): Promise<PlatformSubscriptionRecord | null>;
  recordUsage(input: {
    subscriptionId: string | null;
    userId: string;
    assistantVersionId: string | null;
    kind: 'llm' | 'mcp';
    toolName?: string | null;
    inputTokens?: number;
    outputTokens?: number;
    statusCode: number;
  }): Promise<void>;
  listUsageLogs(limit?: number): Promise<PlatformUsageLog[]>;
}

export function effectiveSubscriptionStatus(
  status: PlatformSubscriptionStatus,
  expiresAt: string | null,
): PlatformSubscriptionStatus {
  if (status === 'active' && expiresAt && new Date(expiresAt).getTime() <= Date.now()) {
    return 'expired';
  }
  return status;
}

function toSubscribedAssistant(
  sub: PlatformSubscriptionRecord,
  assistant: {
    slug: string;
    name: string;
    avatar: string;
    job: string;
  },
  version: {
    version: number;
    greeting: string;
    quickActions: PlatformQuickAction[];
    defaultPanelTitle: string | null;
    defaultPanelHtml: string | null;
    mcpToolsCount: number;
  },
  platformBaseUrl: string,
): PlatformSubscribedAssistant {
  const base = platformBaseUrl.replace(/\/+$/, '');
  return {
    subscriptionId: sub.id,
    assistantId: sub.assistantId,
    slug: assistant.slug,
    name: assistant.name,
    avatar: assistant.avatar,
    job: assistant.job,
    greeting: version.greeting,
    version: version.version,
    status: effectiveSubscriptionStatus(sub.status, sub.expiresAt),
    expiresAt: sub.expiresAt,
    modelId: `assistant:${sub.id}`,
    mcpEndpoint: `${base}/api/v1/mcp/${sub.id}`,
    mcpToolsCount: version.mcpToolsCount,
    quickActions: version.quickActions,
    ...(version.defaultPanelTitle ? { defaultPanelTitle: version.defaultPanelTitle } : {}),
    ...(version.defaultPanelHtml ? { defaultPanelHtml: version.defaultPanelHtml } : {}),
  };
}

export function createMemoryPlatformStore(secretKey: string): PlatformStore {
  interface UserRow extends PlatformUserSummary {
    passwordHash: string;
  }
  interface SessionRow {
    tokenHash: string;
    userId: string;
    expiresAt: string;
    revokedAt: string | null;
  }
  interface RouteRow extends PlatformModelRoute {
    apiKeyEncrypted: string;
  }
  interface VersionRow {
    id: string;
    assistantId: string;
    version: number;
    systemPromptEncrypted: string;
    skillsEncrypted: string;
    modelRouteId: string;
    greeting: string;
    quickActions: PlatformQuickAction[];
    defaultPanelTitle: string | null;
    defaultPanelHtml: string | null;
    mcpBindingsEncrypted: string;
    createdAt: string;
  }
  interface AssistantRow {
    id: string;
    slug: string;
    name: string;
    avatar: string;
    category: string;
    job: string;
    summary: string;
    status: 'draft' | 'published' | 'archived';
    currentVersionId: string | null;
    createdAt: string;
    updatedAt: string;
  }

  const users = new Map<string, UserRow>();
  const usersByEmail = new Map<string, string>();
  const sessions = new Map<string, SessionRow>();
  const routes = new Map<string, RouteRow>();
  const assistants = new Map<string, AssistantRow>();
  const versions = new Map<string, VersionRow>();
  const subscriptions = new Map<string, PlatformSubscriptionRecord>();
  const usageLogs: PlatformUsageLog[] = [];

  function publicUser(row: UserRow): PlatformUserSummary {
    return { id: row.id, email: row.email, name: row.name, role: row.role };
  }

  function decodeBindings(sealed: string): PlatformMcpBinding[] {
    return JSON.parse(openPlatformSecret(sealed, secretKey)) as PlatformMcpBinding[];
  }

  function decodeSkills(sealed: string): PlatformSkill[] {
    return JSON.parse(openPlatformSecret(sealed, secretKey)) as PlatformSkill[];
  }

  function versionAdmin(row: VersionRow): PlatformAssistantVersionAdmin {
    const bindings = decodeBindings(row.mcpBindingsEncrypted);
    return {
      id: row.id,
      assistantId: row.assistantId,
      version: row.version,
      systemPrompt: openPlatformSecret(row.systemPromptEncrypted, secretKey),
      skills: decodeSkills(row.skillsEncrypted),
      modelRouteId: row.modelRouteId,
      greeting: row.greeting,
      quickActions: row.quickActions,
      defaultPanelTitle: row.defaultPanelTitle,
      defaultPanelHtml: row.defaultPanelHtml,
      mcpBindings: bindings.map((binding) => ({
        id: binding.id,
        namespace: binding.namespace,
        upstreamUrl: binding.upstreamUrl,
        authHeader: binding.authHeader,
        hasSecret: Boolean(binding.secretToken),
        allowedTools: binding.allowedTools,
      })),
      createdAt: row.createdAt,
    };
  }

  function assistantAdmin(row: AssistantRow): PlatformAssistantAdmin {
    const current = row.currentVersionId ? versions.get(row.currentVersionId) : undefined;
    return {
      ...row,
      currentVersion: current ? versionAdmin(current) : null,
    };
  }

  function refreshSubscriptionMeta(sub: PlatformSubscriptionRecord): PlatformSubscriptionRecord {
    return {
      ...sub,
      status: effectiveSubscriptionStatus(sub.status, sub.expiresAt),
    };
  }

  return {
    async createUser(input) {
      const email = input.email.trim().toLowerCase();
      if (usersByEmail.has(email)) {
        throw Object.assign(new Error('An account with this email already exists.'), {
          statusCode: 409,
        });
      }
      const row: UserRow = {
        id: randomUUID(),
        email,
        name: input.name.trim(),
        role: input.role ?? 'customer',
        passwordHash: hashPassword(input.password),
      };
      users.set(row.id, row);
      usersByEmail.set(email, row.id);
      return publicUser(row);
    },
    async authenticateUser(email, password) {
      const id = usersByEmail.get(email.trim().toLowerCase());
      const row = id ? users.get(id) : undefined;
      if (!row || !verifyPassword(password, row.passwordHash)) return null;
      return publicUser(row);
    },
    async findUserByEmail(email) {
      const id = usersByEmail.get(email.trim().toLowerCase());
      const row = id ? users.get(id) : undefined;
      return row ? publicUser(row) : null;
    },
    async listUsers() {
      return [...users.values()].map(publicUser);
    },
    async createSession(userId, _clientType, ttlDays = 30) {
      const token = createSessionToken();
      const expiresAt = new Date(Date.now() + ttlDays * 86_400_000).toISOString();
      sessions.set(hashSessionToken(token), {
        tokenHash: hashSessionToken(token),
        userId,
        expiresAt,
        revokedAt: null,
      });
      return { token, expiresAt };
    },
    async resolveSession(token) {
      const session = sessions.get(hashSessionToken(token));
      if (!session || session.revokedAt) return null;
      if (new Date(session.expiresAt).getTime() <= Date.now()) return null;
      const user = users.get(session.userId);
      return user ? publicUser(user) : null;
    },
    async revokeSession(token) {
      const session = sessions.get(hashSessionToken(token));
      if (session) session.revokedAt = new Date().toISOString();
    },
    async createModelRoute(input) {
      const row: RouteRow = {
        id: randomUUID(),
        name: input.name.trim(),
        provider: input.provider,
        baseUrl: input.baseUrl.trim().replace(/\/+$/, ''),
        upstreamModelId: input.upstreamModelId.trim(),
        apiKeyEncrypted: sealPlatformSecret(input.apiKey, secretKey),
        createdAt: new Date().toISOString(),
      };
      routes.set(row.id, row);
      return {
        id: row.id,
        name: row.name,
        provider: row.provider,
        baseUrl: row.baseUrl,
        upstreamModelId: row.upstreamModelId,
        createdAt: row.createdAt,
      };
    },
    async listModelRoutes() {
      return [...routes.values()].map(({ apiKeyEncrypted: _ignored, ...rest }) => rest);
    },
    async getDefaultCoordinatorRoute() {
      const first = [...routes.values()][0];
      if (!first) return null;
      return {
        id: first.id,
        name: first.name,
        provider: first.provider,
        baseUrl: first.baseUrl,
        upstreamModelId: first.upstreamModelId,
        createdAt: first.createdAt,
        apiKey: openPlatformSecret(first.apiKeyEncrypted, secretKey),
      };
    },
    async createAssistant(input) {
      const slug = input.slug.trim().toLowerCase();
      if ([...assistants.values()].some((item) => item.slug === slug)) {
        throw Object.assign(new Error(`Assistant slug "${slug}" already exists.`), {
          statusCode: 409,
        });
      }
      const now = new Date().toISOString();
      const row: AssistantRow = {
        id: randomUUID(),
        slug,
        name: input.name.trim(),
        avatar: input.avatar?.trim() ?? '',
        category: input.category.trim(),
        job: input.job.trim(),
        summary: input.summary.trim(),
        status: input.status ?? 'draft',
        currentVersionId: null,
        createdAt: now,
        updatedAt: now,
      };
      assistants.set(row.id, row);
      return assistantAdmin(row);
    },
    async updateAssistantStatus(assistantId, status) {
      const row = assistants.get(assistantId);
      if (!row) throw Object.assign(new Error('Assistant not found.'), { statusCode: 404 });
      row.status = status;
      row.updatedAt = new Date().toISOString();
      return assistantAdmin(row);
    },
    async publishVersion(input) {
      const assistant = assistants.get(input.assistantId);
      if (!assistant) throw Object.assign(new Error('Assistant not found.'), { statusCode: 404 });
      if (!routes.has(input.modelRouteId)) {
        throw Object.assign(new Error('Model route not found.'), { statusCode: 404 });
      }
      const existing = [...versions.values()].filter((v) => v.assistantId === input.assistantId);
      const nextVersion = existing.reduce((max, item) => Math.max(max, item.version), 0) + 1;
      const previousBindings = assistant.currentVersionId
        ? decodeBindings(versions.get(assistant.currentVersionId)!.mcpBindingsEncrypted)
        : [];
      const bindings: PlatformMcpBinding[] = input.mcpBindings.map((item) => {
        const prior = item.id ? previousBindings.find((prev) => prev.id === item.id) : undefined;
        return {
          id: item.id ?? randomUUID(),
          namespace: item.namespace.trim(),
          upstreamUrl: item.upstreamUrl.trim(),
          authHeader: item.authHeader?.trim() || 'Authorization',
          secretToken: item.secretToken || prior?.secretToken || '',
          allowedTools: item.allowedTools ?? [],
        };
      });
      const versionRow: VersionRow = {
        id: randomUUID(),
        assistantId: input.assistantId,
        version: nextVersion,
        systemPromptEncrypted: sealPlatformSecret(input.systemPrompt, secretKey),
        skillsEncrypted: sealPlatformSecret(JSON.stringify(input.skills), secretKey),
        modelRouteId: input.modelRouteId,
        greeting: input.greeting.trim(),
        quickActions: input.quickActions ?? [],
        defaultPanelTitle: input.defaultPanelTitle ?? null,
        defaultPanelHtml: input.defaultPanelHtml ?? null,
        mcpBindingsEncrypted: sealPlatformSecret(JSON.stringify(bindings), secretKey),
        createdAt: new Date().toISOString(),
      };
      versions.set(versionRow.id, versionRow);
      assistant.currentVersionId = versionRow.id;
      assistant.status = 'published';
      assistant.updatedAt = new Date().toISOString();
      return assistantAdmin(assistant);
    },
    async listAssistantsAdmin() {
      return [...assistants.values()].map(assistantAdmin);
    },
    async listPublishedCatalog() {
      return [...assistants.values()]
        .filter((item) => item.status === 'published' && item.currentVersionId)
        .map((item) => {
          const version = versions.get(item.currentVersionId!)!;
          return {
            id: item.id,
            slug: item.slug,
            name: item.name,
            avatar: item.avatar,
            category: item.category,
            job: item.job,
            summary: item.summary,
            version: version.version,
            quickActions: version.quickActions,
            hasWorkspacePanel: Boolean(version.defaultPanelHtml),
          };
        });
    },
    async grantSubscription(input) {
      const user = users.get(input.userId);
      const assistant = assistants.get(input.assistantId);
      if (!user) throw Object.assign(new Error('Customer not found.'), { statusCode: 404 });
      if (!assistant) throw Object.assign(new Error('Assistant not found.'), { statusCode: 404 });
      const existing = [...subscriptions.values()].find(
        (item) => item.userId === user.id && item.assistantId === assistant.id,
      );
      const now = new Date().toISOString();
      if (existing) {
        existing.status = input.status ?? 'active';
        existing.planName = input.planName ?? existing.planName;
        existing.tokenQuotaMonthly = input.tokenQuotaMonthly ?? existing.tokenQuotaMonthly;
        existing.expiresAt = input.expiresAt === undefined ? existing.expiresAt : input.expiresAt;
        existing.updatedAt = now;
        return refreshSubscriptionMeta(existing);
      }
      const created: PlatformSubscriptionRecord = {
        id: randomUUID(),
        userId: user.id,
        userEmail: user.email,
        userName: user.name,
        assistantId: assistant.id,
        assistantSlug: assistant.slug,
        assistantName: assistant.name,
        planName: input.planName ?? 'standard',
        status: input.status ?? 'active',
        tokenQuotaMonthly: input.tokenQuotaMonthly ?? 500_000,
        tokensUsed: 0,
        expiresAt: input.expiresAt ?? null,
        grantedBy: input.grantedBy ?? null,
        createdAt: now,
        updatedAt: now,
      };
      subscriptions.set(created.id, created);
      return refreshSubscriptionMeta(created);
    },
    async updateSubscription(subscriptionId, patch) {
      const sub = subscriptions.get(subscriptionId);
      if (!sub) throw Object.assign(new Error('Subscription not found.'), { statusCode: 404 });
      if (patch.status !== undefined) sub.status = patch.status;
      if (patch.tokenQuotaMonthly !== undefined) sub.tokenQuotaMonthly = patch.tokenQuotaMonthly;
      if (patch.expiresAt !== undefined) sub.expiresAt = patch.expiresAt;
      if (patch.planName !== undefined) sub.planName = patch.planName;
      sub.updatedAt = new Date().toISOString();
      return refreshSubscriptionMeta(sub);
    },
    async listSubscriptionsAdmin() {
      return [...subscriptions.values()].map(refreshSubscriptionMeta);
    },
    async listUserSubscriptions(userId, platformBaseUrl) {
      const rows: PlatformSubscribedAssistant[] = [];
      for (const sub of subscriptions.values()) {
        if (sub.userId !== userId) continue;
        const assistant = assistants.get(sub.assistantId);
        const version = assistant?.currentVersionId
          ? versions.get(assistant.currentVersionId)
          : undefined;
        if (!assistant || !version) continue;
        const bindings = decodeBindings(version.mcpBindingsEncrypted);
        const toolsCount = bindings.reduce(
          (sum, binding) => sum + (binding.allowedTools.length || 4),
          0,
        );
        rows.push(
          toSubscribedAssistant(
            sub,
            assistant,
            {
              version: version.version,
              greeting: version.greeting,
              quickActions: version.quickActions,
              defaultPanelTitle: version.defaultPanelTitle,
              defaultPanelHtml: version.defaultPanelHtml,
              mcpToolsCount: toolsCount,
            },
            platformBaseUrl,
          ),
        );
      }
      return rows;
    },
    async resolveActiveSubscriptionContext(subscriptionId, userId) {
      const sub = subscriptions.get(subscriptionId);
      if (!sub || sub.userId !== userId) return null;
      const effective = refreshSubscriptionMeta(sub);
      if (effective.status !== 'active') return null;
      const assistant = assistants.get(sub.assistantId);
      const version = assistant?.currentVersionId
        ? versions.get(assistant.currentVersionId)
        : undefined;
      const route = version ? routes.get(version.modelRouteId) : undefined;
      if (!assistant || !version || !route) return null;
      return {
        subscription: effective,
        version: {
          id: version.id,
          assistantId: assistant.id,
          assistantSlug: assistant.slug,
          assistantName: assistant.name,
          version: version.version,
          systemPrompt: openPlatformSecret(version.systemPromptEncrypted, secretKey),
          skills: decodeSkills(version.skillsEncrypted),
          modelRoute: {
            id: route.id,
            name: route.name,
            provider: route.provider,
            baseUrl: route.baseUrl,
            upstreamModelId: route.upstreamModelId,
            createdAt: route.createdAt,
            apiKey: openPlatformSecret(route.apiKeyEncrypted, secretKey),
          },
          greeting: version.greeting,
          quickActions: version.quickActions,
          defaultPanelTitle: version.defaultPanelTitle,
          defaultPanelHtml: version.defaultPanelHtml,
          mcpBindings: decodeBindings(version.mcpBindingsEncrypted),
        },
      };
    },
    async getSubscriptionById(subscriptionId) {
      const sub = subscriptions.get(subscriptionId);
      return sub ? refreshSubscriptionMeta(sub) : null;
    },
    async recordUsage(input) {
      const inputTokens = Math.max(0, Math.round(input.inputTokens ?? 0));
      const outputTokens = Math.max(0, Math.round(input.outputTokens ?? 0));
      usageLogs.unshift({
        id: randomUUID(),
        subscriptionId: input.subscriptionId,
        userId: input.userId,
        assistantVersionId: input.assistantVersionId,
        kind: input.kind,
        toolName: input.toolName ?? null,
        inputTokens,
        outputTokens,
        statusCode: input.statusCode,
        createdAt: new Date().toISOString(),
      });
      if (usageLogs.length > 1000) usageLogs.length = 1000;
      if (input.subscriptionId && input.kind === 'llm') {
        const sub = subscriptions.get(input.subscriptionId);
        if (sub) {
          sub.tokensUsed += inputTokens + outputTokens;
          sub.updatedAt = new Date().toISOString();
        }
      }
    },
    async listUsageLogs(limit = 100) {
      return usageLogs.slice(0, Math.max(1, Math.min(limit, 500)));
    },
  };
}

export async function createPostgresPlatformStore(
  pool: Pool,
  secretKey: string,
): Promise<PlatformStore> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS platform_users (
      id uuid PRIMARY KEY,
      email text NOT NULL UNIQUE,
      password_hash text NOT NULL,
      name text NOT NULL,
      role text NOT NULL DEFAULT 'customer' CHECK (role IN ('admin', 'customer')),
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS platform_sessions (
      token_hash text PRIMARY KEY,
      user_id uuid NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
      client_type text NOT NULL CHECK (client_type IN ('web', 'nod_desktop')),
      expires_at timestamptz NOT NULL,
      revoked_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS platform_model_routes (
      id uuid PRIMARY KEY,
      name text NOT NULL,
      provider text NOT NULL CHECK (provider IN ('openai-compatible', 'built-in-demo')),
      base_url text NOT NULL,
      api_key_encrypted text NOT NULL,
      upstream_model_id text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS platform_assistants (
      id uuid PRIMARY KEY,
      slug text NOT NULL UNIQUE,
      name text NOT NULL,
      avatar text NOT NULL DEFAULT '',
      category text NOT NULL,
      job text NOT NULL,
      summary text NOT NULL,
      status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
      current_version_id uuid,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS platform_assistant_versions (
      id uuid PRIMARY KEY,
      assistant_id uuid NOT NULL REFERENCES platform_assistants(id) ON DELETE CASCADE,
      version integer NOT NULL,
      system_prompt_encrypted text NOT NULL,
      skills_encrypted text NOT NULL,
      model_route_id uuid NOT NULL REFERENCES platform_model_routes(id),
      greeting text NOT NULL,
      quick_actions jsonb NOT NULL DEFAULT '[]',
      default_panel_title text,
      default_panel_html text,
      mcp_bindings_encrypted text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (assistant_id, version)
    );
    CREATE TABLE IF NOT EXISTS platform_subscriptions (
      id uuid PRIMARY KEY,
      user_id uuid NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
      assistant_id uuid NOT NULL REFERENCES platform_assistants(id) ON DELETE CASCADE,
      plan_name text NOT NULL DEFAULT 'standard',
      status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'expired')),
      token_quota_monthly integer NOT NULL DEFAULT 500000,
      tokens_used integer NOT NULL DEFAULT 0,
      expires_at timestamptz,
      granted_by text,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (user_id, assistant_id)
    );
    CREATE TABLE IF NOT EXISTS platform_usage_logs (
      id uuid PRIMARY KEY,
      subscription_id uuid REFERENCES platform_subscriptions(id) ON DELETE SET NULL,
      user_id uuid NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
      assistant_version_id uuid REFERENCES platform_assistant_versions(id) ON DELETE SET NULL,
      kind text NOT NULL CHECK (kind IN ('llm', 'mcp')),
      tool_name text,
      input_tokens integer NOT NULL DEFAULT 0,
      output_tokens integer NOT NULL DEFAULT 0,
      status_code integer NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
  `);

  function decodeBindings(sealed: string): PlatformMcpBinding[] {
    return JSON.parse(openPlatformSecret(sealed, secretKey)) as PlatformMcpBinding[];
  }

  function decodeSkills(sealed: string): PlatformSkill[] {
    return JSON.parse(openPlatformSecret(sealed, secretKey)) as PlatformSkill[];
  }

  function mapSubscription(row: {
    id: string;
    user_id: string;
    user_email: string;
    user_name: string;
    assistant_id: string;
    assistant_slug: string;
    assistant_name: string;
    plan_name: string;
    status: PlatformSubscriptionStatus;
    token_quota_monthly: number;
    tokens_used: number;
    expires_at: Date | null;
    granted_by: string | null;
    created_at: Date;
    updated_at: Date;
  }): PlatformSubscriptionRecord {
    const expiresAt = row.expires_at ? row.expires_at.toISOString() : null;
    return {
      id: row.id,
      userId: row.user_id,
      userEmail: row.user_email,
      userName: row.user_name,
      assistantId: row.assistant_id,
      assistantSlug: row.assistant_slug,
      assistantName: row.assistant_name,
      planName: row.plan_name,
      status: effectiveSubscriptionStatus(row.status, expiresAt),
      tokenQuotaMonthly: row.token_quota_monthly,
      tokensUsed: row.tokens_used,
      expiresAt,
      grantedBy: row.granted_by,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
    };
  }

  const subscriptionSelect = `
    SELECT s.id, s.user_id, u.email AS user_email, u.name AS user_name,
           s.assistant_id, a.slug AS assistant_slug, a.name AS assistant_name,
           s.plan_name, s.status, s.token_quota_monthly, s.tokens_used,
           s.expires_at, s.granted_by, s.created_at, s.updated_at
    FROM platform_subscriptions s
    JOIN platform_users u ON u.id = s.user_id
    JOIN platform_assistants a ON a.id = s.assistant_id`;

  async function loadAssistantAdmin(id?: string): Promise<PlatformAssistantAdmin[]> {
    const result = await pool.query<{
      id: string;
      slug: string;
      name: string;
      avatar: string;
      category: string;
      job: string;
      summary: string;
      status: 'draft' | 'published' | 'archived';
      current_version_id: string | null;
      created_at: Date;
      updated_at: Date;
      v_id: string | null;
      v_version: number | null;
      v_prompt: string | null;
      v_skills: string | null;
      v_route: string | null;
      v_greeting: string | null;
      v_quick_actions: PlatformQuickAction[] | null;
      v_panel_title: string | null;
      v_panel_html: string | null;
      v_bindings: string | null;
      v_created_at: Date | null;
    }>(
      `SELECT a.*, v.id AS v_id, v.version AS v_version,
              v.system_prompt_encrypted AS v_prompt, v.skills_encrypted AS v_skills,
              v.model_route_id AS v_route, v.greeting AS v_greeting,
              v.quick_actions AS v_quick_actions, v.default_panel_title AS v_panel_title,
              v.default_panel_html AS v_panel_html, v.mcp_bindings_encrypted AS v_bindings,
              v.created_at AS v_created_at
       FROM platform_assistants a
       LEFT JOIN platform_assistant_versions v ON v.id = a.current_version_id
       WHERE ($1::uuid IS NULL OR a.id = $1)
       ORDER BY a.created_at ASC`,
      [id ?? null],
    );
    return result.rows.map((row) => ({
      id: row.id,
      slug: row.slug,
      name: row.name,
      avatar: row.avatar,
      category: row.category,
      job: row.job,
      summary: row.summary,
      status: row.status,
      currentVersionId: row.current_version_id,
      currentVersion:
        row.v_id && row.v_version !== null
          ? {
              id: row.v_id,
              assistantId: row.id,
              version: row.v_version,
              systemPrompt: openPlatformSecret(row.v_prompt!, secretKey),
              skills: decodeSkills(row.v_skills!),
              modelRouteId: row.v_route!,
              greeting: row.v_greeting!,
              quickActions: row.v_quick_actions ?? [],
              defaultPanelTitle: row.v_panel_title,
              defaultPanelHtml: row.v_panel_html,
              mcpBindings: decodeBindings(row.v_bindings!).map((binding) => ({
                id: binding.id,
                namespace: binding.namespace,
                upstreamUrl: binding.upstreamUrl,
                authHeader: binding.authHeader,
                hasSecret: Boolean(binding.secretToken),
                allowedTools: binding.allowedTools,
              })),
              createdAt: row.v_created_at!.toISOString(),
            }
          : null,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
    }));
  }

  async function getSubscriptionById(subscriptionId: string) {
    const res = await pool.query(`${subscriptionSelect} WHERE s.id = $1`, [subscriptionId]);
    return res.rows[0] ? mapSubscription(res.rows[0]) : null;
  }

  return {
    async createUser(input) {
      const email = input.email.trim().toLowerCase();
      const id = randomUUID();
      try {
        const res = await pool.query<PlatformUserSummary>(
          `INSERT INTO platform_users(id, email, password_hash, name, role)
           VALUES($1, $2, $3, $4, $5)
           RETURNING id, email, name, role`,
          [id, email, hashPassword(input.password), input.name.trim(), input.role ?? 'customer'],
        );
        return res.rows[0];
      } catch (error) {
        if ((error as { code?: string }).code === '23505') {
          throw Object.assign(new Error('An account with this email already exists.'), {
            statusCode: 409,
          });
        }
        throw error;
      }
    },
    async authenticateUser(email, password) {
      const res = await pool.query<PlatformUserSummary & { password_hash: string }>(
        'SELECT id, email, name, role, password_hash FROM platform_users WHERE email = $1',
        [email.trim().toLowerCase()],
      );
      const row = res.rows[0];
      if (!row || !verifyPassword(password, row.password_hash)) return null;
      return { id: row.id, email: row.email, name: row.name, role: row.role };
    },
    async findUserByEmail(email) {
      const res = await pool.query<PlatformUserSummary>(
        'SELECT id, email, name, role FROM platform_users WHERE email = $1',
        [email.trim().toLowerCase()],
      );
      return res.rows[0] ?? null;
    },
    async listUsers() {
      const res = await pool.query<PlatformUserSummary>(
        'SELECT id, email, name, role FROM platform_users ORDER BY created_at ASC',
      );
      return res.rows;
    },
    async createSession(userId, clientType, ttlDays = 30) {
      const token = createSessionToken();
      const expiresAt = new Date(Date.now() + ttlDays * 86_400_000);
      await pool.query(
        `INSERT INTO platform_sessions(token_hash, user_id, client_type, expires_at)
         VALUES($1, $2, $3, $4)`,
        [hashSessionToken(token), userId, clientType, expiresAt],
      );
      return { token, expiresAt: expiresAt.toISOString() };
    },
    async resolveSession(token) {
      const res = await pool.query<PlatformUserSummary>(
        `SELECT u.id, u.email, u.name, u.role
         FROM platform_sessions s
         JOIN platform_users u ON u.id = s.user_id
         WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now()`,
        [hashSessionToken(token)],
      );
      return res.rows[0] ?? null;
    },
    async revokeSession(token) {
      await pool.query('UPDATE platform_sessions SET revoked_at = now() WHERE token_hash = $1', [
        hashSessionToken(token),
      ]);
    },
    async createModelRoute(input) {
      const id = randomUUID();
      const res = await pool.query<{
        id: string;
        name: string;
        provider: 'openai-compatible' | 'built-in-demo';
        base_url: string;
        upstream_model_id: string;
        created_at: Date;
      }>(
        `INSERT INTO platform_model_routes(id, name, provider, base_url, api_key_encrypted, upstream_model_id)
         VALUES($1, $2, $3, $4, $5, $6)
         RETURNING id, name, provider, base_url, upstream_model_id, created_at`,
        [
          id,
          input.name.trim(),
          input.provider,
          input.baseUrl.trim().replace(/\/+$/, ''),
          sealPlatformSecret(input.apiKey, secretKey),
          input.upstreamModelId.trim(),
        ],
      );
      const row = res.rows[0];
      return {
        id: row.id,
        name: row.name,
        provider: row.provider,
        baseUrl: row.base_url,
        upstreamModelId: row.upstream_model_id,
        createdAt: row.created_at.toISOString(),
      };
    },
    async listModelRoutes() {
      const res = await pool.query<{
        id: string;
        name: string;
        provider: 'openai-compatible' | 'built-in-demo';
        base_url: string;
        upstream_model_id: string;
        created_at: Date;
      }>(
        'SELECT id, name, provider, base_url, upstream_model_id, created_at FROM platform_model_routes ORDER BY created_at ASC',
      );
      return res.rows.map((row) => ({
        id: row.id,
        name: row.name,
        provider: row.provider,
        baseUrl: row.base_url,
        upstreamModelId: row.upstream_model_id,
        createdAt: row.created_at.toISOString(),
      }));
    },
    async getDefaultCoordinatorRoute() {
      const res = await pool.query<{
        id: string;
        name: string;
        provider: 'openai-compatible' | 'built-in-demo';
        base_url: string;
        api_key_encrypted: string;
        upstream_model_id: string;
        created_at: Date;
      }>('SELECT * FROM platform_model_routes ORDER BY created_at ASC LIMIT 1');
      const row = res.rows[0];
      if (!row) return null;
      return {
        id: row.id,
        name: row.name,
        provider: row.provider,
        baseUrl: row.base_url,
        upstreamModelId: row.upstream_model_id,
        createdAt: row.created_at.toISOString(),
        apiKey: openPlatformSecret(row.api_key_encrypted, secretKey),
      };
    },
    async createAssistant(input) {
      const id = randomUUID();
      try {
        await pool.query(
          `INSERT INTO platform_assistants(id, slug, name, avatar, category, job, summary, status)
           VALUES($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            id,
            input.slug.trim().toLowerCase(),
            input.name.trim(),
            input.avatar?.trim() ?? '',
            input.category.trim(),
            input.job.trim(),
            input.summary.trim(),
            input.status ?? 'draft',
          ],
        );
      } catch (error) {
        if ((error as { code?: string }).code === '23505') {
          throw Object.assign(new Error(`Assistant slug "${input.slug}" already exists.`), {
            statusCode: 409,
          });
        }
        throw error;
      }
      return (await loadAssistantAdmin(id))[0];
    },
    async updateAssistantStatus(assistantId, status) {
      const res = await pool.query(
        'UPDATE platform_assistants SET status = $2, updated_at = now() WHERE id = $1',
        [assistantId, status],
      );
      if (!res.rowCount)
        throw Object.assign(new Error('Assistant not found.'), { statusCode: 404 });
      return (await loadAssistantAdmin(assistantId))[0];
    },
    async publishVersion(input) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const assistantRes = await client.query<{ current_version_id: string | null }>(
          'SELECT current_version_id FROM platform_assistants WHERE id = $1 FOR UPDATE',
          [input.assistantId],
        );
        if (!assistantRes.rowCount) {
          throw Object.assign(new Error('Assistant not found.'), { statusCode: 404 });
        }
        const routeCheck = await client.query('SELECT 1 FROM platform_model_routes WHERE id = $1', [
          input.modelRouteId,
        ]);
        if (!routeCheck.rowCount) {
          throw Object.assign(new Error('Model route not found.'), { statusCode: 404 });
        }
        let previousBindings: PlatformMcpBinding[] = [];
        const currentId = assistantRes.rows[0].current_version_id;
        if (currentId) {
          const prevRes = await client.query<{ mcp_bindings_encrypted: string }>(
            'SELECT mcp_bindings_encrypted FROM platform_assistant_versions WHERE id = $1',
            [currentId],
          );
          if (prevRes.rows[0]) {
            previousBindings = decodeBindings(prevRes.rows[0].mcp_bindings_encrypted);
          }
        }
        const nextVerRes = await client.query<{ next_ver: number }>(
          'SELECT COALESCE(MAX(version), 0)::int + 1 AS next_ver FROM platform_assistant_versions WHERE assistant_id = $1',
          [input.assistantId],
        );
        const bindings: PlatformMcpBinding[] = input.mcpBindings.map((item) => {
          const prior = item.id ? previousBindings.find((prev) => prev.id === item.id) : undefined;
          return {
            id: item.id ?? randomUUID(),
            namespace: item.namespace.trim(),
            upstreamUrl: item.upstreamUrl.trim(),
            authHeader: item.authHeader?.trim() || 'Authorization',
            secretToken: item.secretToken || prior?.secretToken || '',
            allowedTools: item.allowedTools ?? [],
          };
        });
        const versionId = randomUUID();
        await client.query(
          `INSERT INTO platform_assistant_versions(
             id, assistant_id, version, system_prompt_encrypted, skills_encrypted,
             model_route_id, greeting, quick_actions, default_panel_title,
             default_panel_html, mcp_bindings_encrypted
           ) VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11)`,
          [
            versionId,
            input.assistantId,
            nextVerRes.rows[0].next_ver,
            sealPlatformSecret(input.systemPrompt, secretKey),
            sealPlatformSecret(JSON.stringify(input.skills), secretKey),
            input.modelRouteId,
            input.greeting.trim(),
            JSON.stringify(input.quickActions ?? []),
            input.defaultPanelTitle ?? null,
            input.defaultPanelHtml ?? null,
            sealPlatformSecret(JSON.stringify(bindings), secretKey),
          ],
        );
        await client.query(
          `UPDATE platform_assistants
           SET current_version_id = $2, status = 'published', updated_at = now()
           WHERE id = $1`,
          [input.assistantId, versionId],
        );
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
      return (await loadAssistantAdmin(input.assistantId))[0];
    },
    async listAssistantsAdmin() {
      return loadAssistantAdmin();
    },
    async listPublishedCatalog() {
      const res = await pool.query<{
        id: string;
        slug: string;
        name: string;
        avatar: string;
        category: string;
        job: string;
        summary: string;
        version: number;
        quick_actions: PlatformQuickAction[];
        has_panel: boolean;
      }>(
        `SELECT a.id, a.slug, a.name, a.avatar, a.category, a.job, a.summary,
                v.version, v.quick_actions, (v.default_panel_html IS NOT NULL) AS has_panel
         FROM platform_assistants a
         JOIN platform_assistant_versions v ON v.id = a.current_version_id
         WHERE a.status = 'published'
         ORDER BY a.created_at ASC`,
      );
      return res.rows.map((row) => ({
        id: row.id,
        slug: row.slug,
        name: row.name,
        avatar: row.avatar,
        category: row.category,
        job: row.job,
        summary: row.summary,
        version: row.version,
        quickActions: row.quick_actions ?? [],
        hasWorkspacePanel: row.has_panel,
      }));
    },
    async grantSubscription(input) {
      const id = randomUUID();
      const res = await pool.query<{ id: string }>(
        `INSERT INTO platform_subscriptions(
           id, user_id, assistant_id, plan_name, status, token_quota_monthly, expires_at, granted_by
         ) VALUES($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (user_id, assistant_id) DO UPDATE SET
           plan_name = EXCLUDED.plan_name,
           status = EXCLUDED.status,
           token_quota_monthly = EXCLUDED.token_quota_monthly,
           expires_at = EXCLUDED.expires_at,
           updated_at = now()
         RETURNING id`,
        [
          id,
          input.userId,
          input.assistantId,
          input.planName ?? 'standard',
          input.status ?? 'active',
          input.tokenQuotaMonthly ?? 500_000,
          input.expiresAt ? new Date(input.expiresAt) : null,
          input.grantedBy ?? null,
        ],
      );
      return (await getSubscriptionById(res.rows[0].id))!;
    },
    async updateSubscription(subscriptionId, patch) {
      const res = await pool.query(
        `UPDATE platform_subscriptions
         SET status = COALESCE($2, status),
             token_quota_monthly = COALESCE($3, token_quota_monthly),
             expires_at = CASE WHEN $4::boolean THEN $5::timestamptz ELSE expires_at END,
             plan_name = COALESCE($6, plan_name),
             updated_at = now()
         WHERE id = $1`,
        [
          subscriptionId,
          patch.status ?? null,
          patch.tokenQuotaMonthly ?? null,
          patch.expiresAt !== undefined,
          patch.expiresAt ? new Date(patch.expiresAt) : null,
          patch.planName ?? null,
        ],
      );
      if (!res.rowCount) {
        throw Object.assign(new Error('Subscription not found.'), { statusCode: 404 });
      }
      return (await getSubscriptionById(subscriptionId))!;
    },
    async listSubscriptionsAdmin() {
      const res = await pool.query(`${subscriptionSelect} ORDER BY s.created_at DESC`);
      return res.rows.map(mapSubscription);
    },
    async listUserSubscriptions(userId, platformBaseUrl) {
      const res = await pool.query<{
        id: string;
        user_id: string;
        user_email: string;
        user_name: string;
        assistant_id: string;
        assistant_slug: string;
        assistant_name: string;
        plan_name: string;
        status: PlatformSubscriptionStatus;
        token_quota_monthly: number;
        tokens_used: number;
        expires_at: Date | null;
        granted_by: string | null;
        created_at: Date;
        updated_at: Date;
        avatar: string;
        job: string;
        version: number;
        greeting: string;
        quick_actions: PlatformQuickAction[];
        default_panel_title: string | null;
        default_panel_html: string | null;
        mcp_bindings_encrypted: string;
      }>(
        `SELECT s.id, s.user_id, u.email AS user_email, u.name AS user_name,
                s.assistant_id, a.slug AS assistant_slug, a.name AS assistant_name,
                s.plan_name, s.status, s.token_quota_monthly, s.tokens_used,
                s.expires_at, s.granted_by, s.created_at, s.updated_at,
                a.avatar, a.job, v.version, v.greeting, v.quick_actions,
                v.default_panel_title, v.default_panel_html, v.mcp_bindings_encrypted
         FROM platform_subscriptions s
         JOIN platform_users u ON u.id = s.user_id
         JOIN platform_assistants a ON a.id = s.assistant_id
         JOIN platform_assistant_versions v ON v.id = a.current_version_id
         WHERE s.user_id = $1
         ORDER BY s.created_at ASC`,
        [userId],
      );
      return res.rows.map((row) => {
        const sub = mapSubscription(row);
        const bindings = decodeBindings(row.mcp_bindings_encrypted);
        const toolsCount = bindings.reduce(
          (sum, binding) => sum + (binding.allowedTools.length || 4),
          0,
        );
        return toSubscribedAssistant(
          sub,
          { slug: row.assistant_slug, name: row.assistant_name, avatar: row.avatar, job: row.job },
          {
            version: row.version,
            greeting: row.greeting,
            quickActions: row.quick_actions ?? [],
            defaultPanelTitle: row.default_panel_title,
            defaultPanelHtml: row.default_panel_html,
            mcpToolsCount: toolsCount,
          },
          platformBaseUrl,
        );
      });
    },
    async resolveActiveSubscriptionContext(subscriptionId, userId) {
      const res = await pool.query<{
        id: string;
        user_id: string;
        user_email: string;
        user_name: string;
        assistant_id: string;
        assistant_slug: string;
        assistant_name: string;
        plan_name: string;
        status: PlatformSubscriptionStatus;
        token_quota_monthly: number;
        tokens_used: number;
        expires_at: Date | null;
        granted_by: string | null;
        created_at: Date;
        updated_at: Date;
        v_id: string;
        v_version: number;
        v_prompt: string;
        v_skills: string;
        v_greeting: string;
        v_quick_actions: PlatformQuickAction[];
        v_panel_title: string | null;
        v_panel_html: string | null;
        v_bindings: string;
        r_id: string;
        r_name: string;
        r_provider: 'openai-compatible' | 'built-in-demo';
        r_base_url: string;
        r_api_key: string;
        r_model_id: string;
        r_created_at: Date;
      }>(
        `SELECT s.id, s.user_id, u.email AS user_email, u.name AS user_name,
                s.assistant_id, a.slug AS assistant_slug, a.name AS assistant_name,
                s.plan_name, s.status, s.token_quota_monthly, s.tokens_used,
                s.expires_at, s.granted_by, s.created_at, s.updated_at,
                v.id AS v_id, v.version AS v_version, v.system_prompt_encrypted AS v_prompt,
                v.skills_encrypted AS v_skills, v.greeting AS v_greeting,
                v.quick_actions AS v_quick_actions, v.default_panel_title AS v_panel_title,
                v.default_panel_html AS v_panel_html, v.mcp_bindings_encrypted AS v_bindings,
                r.id AS r_id, r.name AS r_name, r.provider AS r_provider, r.base_url AS r_base_url,
                r.api_key_encrypted AS r_api_key, r.upstream_model_id AS r_model_id,
                r.created_at AS r_created_at
         FROM platform_subscriptions s
         JOIN platform_users u ON u.id = s.user_id
         JOIN platform_assistants a ON a.id = s.assistant_id
         JOIN platform_assistant_versions v ON v.id = a.current_version_id
         JOIN platform_model_routes r ON r.id = v.model_route_id
         WHERE s.id = $1 AND s.user_id = $2`,
        [subscriptionId, userId],
      );
      const row = res.rows[0];
      if (!row) return null;
      const sub = mapSubscription(row);
      if (sub.status !== 'active') return null;
      return {
        subscription: sub,
        version: {
          id: row.v_id,
          assistantId: row.assistant_id,
          assistantSlug: row.assistant_slug,
          assistantName: row.assistant_name,
          version: row.v_version,
          systemPrompt: openPlatformSecret(row.v_prompt, secretKey),
          skills: decodeSkills(row.v_skills),
          modelRoute: {
            id: row.r_id,
            name: row.r_name,
            provider: row.r_provider,
            baseUrl: row.r_base_url,
            upstreamModelId: row.r_model_id,
            createdAt: row.r_created_at.toISOString(),
            apiKey: openPlatformSecret(row.r_api_key, secretKey),
          },
          greeting: row.v_greeting,
          quickActions: row.v_quick_actions ?? [],
          defaultPanelTitle: row.v_panel_title,
          defaultPanelHtml: row.v_panel_html,
          mcpBindings: decodeBindings(row.v_bindings),
        },
      };
    },
    getSubscriptionById,
    async recordUsage(input) {
      const inputTokens = Math.max(0, Math.round(input.inputTokens ?? 0));
      const outputTokens = Math.max(0, Math.round(input.outputTokens ?? 0));
      await pool.query(
        `INSERT INTO platform_usage_logs(
           id, subscription_id, user_id, assistant_version_id, kind,
           tool_name, input_tokens, output_tokens, status_code
         ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          randomUUID(),
          input.subscriptionId,
          input.userId,
          input.assistantVersionId,
          input.kind,
          input.toolName ?? null,
          inputTokens,
          outputTokens,
          input.statusCode,
        ],
      );
      if (input.subscriptionId && input.kind === 'llm') {
        await pool.query(
          `UPDATE platform_subscriptions
           SET tokens_used = tokens_used + $2, updated_at = now()
           WHERE id = $1`,
          [input.subscriptionId, inputTokens + outputTokens],
        );
      }
    },
    async listUsageLogs(limit = 100) {
      const res = await pool.query<{
        id: string;
        subscription_id: string | null;
        user_id: string;
        assistant_version_id: string | null;
        kind: 'llm' | 'mcp';
        tool_name: string | null;
        input_tokens: number;
        output_tokens: number;
        status_code: number;
        created_at: Date;
      }>(
        `SELECT * FROM platform_usage_logs
         ORDER BY created_at DESC
         LIMIT $1`,
        [Math.max(1, Math.min(limit, 500))],
      );
      return res.rows.map((row) => ({
        id: row.id,
        subscriptionId: row.subscription_id,
        userId: row.user_id,
        assistantVersionId: row.assistant_version_id,
        kind: row.kind,
        toolName: row.tool_name,
        inputTokens: row.input_tokens,
        outputTokens: row.output_tokens,
        statusCode: row.status_code,
        createdAt: row.created_at.toISOString(),
      }));
    },
  };
}
