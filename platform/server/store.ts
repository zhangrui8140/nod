import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import type {
  PlatformActivationCodeKind,
  PlatformAssistantCapability,
  PlatformAssistantCatalogItem,
  PlatformConnectorMode,
  PlatformInboxFeedResponse,
  PlatformInboxItem,
  PlatformInboxStatus,
  PlatformOutcomeEvent,
  PlatformOutcomeKind,
  PlatformOutcomeSummary,
  PlatformQuickAction,
  PlatformQuotaPoolSummary,
  PlatformSeatRole,
  PlatformSeatStatus,
  PlatformSubscribedAssistant,
  PlatformSubscriptionStatus,
  PlatformTenantConnectorStatus,
  PlatformTenantConnectorSummary,
  PlatformTenantPolicyProfile,
  PlatformTenantStatus,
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
  mode?: PlatformConnectorMode;
  roleAllowedTools?: Partial<Record<PlatformSeatRole, string[]>>;
}

export interface PlatformModelRoute {
  id: string;
  name: string;
  provider: 'openai-compatible' | 'built-in-demo';
  baseUrl: string;
  upstreamModelId: string;
  supportsVision: boolean;
  createdAt: string;
}

export interface PlatformTenantRecord {
  id: string;
  name: string;
  status: PlatformTenantStatus;
  seatLimit: number;
  tokenQuotaMonthly: number;
  quotaCustomized: boolean;
  tokensUsed: number;
  createdAt: string;
  updatedAt: string;
}

export interface PlatformActivationCodeRecord {
  id: string;
  code: string;
  kind: PlatformActivationCodeKind;
  tenantId: string | null;
  tenantNameHint: string | null;
  seatRole: PlatformSeatRole;
  planName: string;
  assistantIds: string[];
  seatLimit: number;
  tokenQuotaMonthly: number;
  maxRedemptions: number;
  redeemedCount: number;
  expiresAt: string | null;
  createdBy: string;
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
    mode?: PlatformConnectorMode;
    roleAllowedTools?: Partial<Record<PlatformSeatRole, string[]>>;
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
  capabilities: PlatformAssistantCapability[];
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
  tenantId: string | null;
  tenantName: string | null;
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
  capabilities?: PlatformAssistantCapability[];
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
    mode?: PlatformConnectorMode;
    roleAllowedTools?: Partial<Record<PlatformSeatRole, string[]>>;
  }>;
}

export interface CreateSubscriptionInput {
  userId?: string;
  tenantId?: string;
  assistantId: string;
  planName?: string;
  status?: PlatformSubscriptionStatus;
  tokenQuotaMonthly?: number;
  expiresAt?: string | null;
  grantedBy?: string | null;
}

export function summarizeQuotaPool(
  tokenQuotaMonthly: number,
  tokensUsed: number,
): PlatformQuotaPoolSummary {
  const quota = Math.max(0, Math.round(tokenQuotaMonthly));
  const used = Math.max(0, Math.round(tokensUsed));
  return {
    tokenQuotaMonthly: quota,
    tokensUsed: used,
    graceLimitTokens: Math.ceil(quota * 1.05),
    warning80: quota > 0 && used >= Math.ceil(quota * 0.8),
  };
}

function generateActivationCode(): string {
  const raw = randomUUID().replaceAll('-', '').toUpperCase();
  return `NOD-${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
}

export interface PlatformStore {
  createTenant(input: {
    name: string;
    seatLimit?: number;
    tokenQuotaMonthly?: number;
    quotaCustomized?: boolean;
  }): Promise<PlatformTenantRecord>;
  getTenantById(tenantId: string): Promise<PlatformTenantRecord | null>;
  listTenants(): Promise<PlatformTenantRecord[]>;
  updateTenant(
    tenantId: string,
    patch: {
      name?: string;
      status?: PlatformTenantStatus;
      seatLimit?: number;
      tokenQuotaMonthly?: number;
    },
  ): Promise<PlatformTenantRecord>;
  listTenantSeats(tenantId: string): Promise<PlatformUserSummary[]>;
  updateSeat(
    seatId: string,
    patch: { seatRole?: PlatformSeatRole; seatStatus?: PlatformSeatStatus },
  ): Promise<PlatformUserSummary>;
  createActivationCode(input: {
    code?: string;
    kind: PlatformActivationCodeKind;
    tenantId?: string | null;
    tenantNameHint?: string | null;
    seatRole?: PlatformSeatRole;
    planName?: string;
    assistantIds?: string[];
    seatLimit?: number;
    tokenQuotaMonthly?: number;
    maxRedemptions?: number;
    expiresAt?: string | null;
    createdBy: string;
  }): Promise<PlatformActivationCodeRecord>;
  listActivationCodes(tenantId?: string): Promise<PlatformActivationCodeRecord[]>;
  redeemActivationCode(input: {
    code: string;
    email: string;
    password: string;
    name: string;
    tenantName?: string;
  }): Promise<PlatformUserSummary>;
  createUser(input: {
    email: string;
    password: string;
    name: string;
    role?: PlatformUserRole;
    tenantId?: string | null;
    seatRole?: PlatformSeatRole;
    seatStatus?: PlatformSeatStatus;
    tokenQuotaMonthly?: number;
  }): Promise<PlatformUserSummary>;
  authenticateUser(email: string, password: string): Promise<PlatformUserSummary | null>;
  findUserByEmail(email: string): Promise<PlatformUserSummary | null>;
  getUserById(userId: string): Promise<PlatformUserSummary | null>;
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
    supportsVision?: boolean;
  }): Promise<PlatformModelRoute>;
  listModelRoutes(): Promise<PlatformModelRoute[]>;
  getDefaultCoordinatorRoute(): Promise<PlatformModelRouteSecret | null>;
  createAssistant(input: CreateAssistantInput): Promise<PlatformAssistantAdmin>;
  updateAssistantStatus(
    assistantId: string,
    status: 'draft' | 'published' | 'archived',
  ): Promise<PlatformAssistantAdmin>;
  updateAssistantCapabilities(
    assistantId: string,
    capabilities: PlatformAssistantCapability[],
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
    tenantId?: string | null;
    userId: string;
    assistantVersionId: string | null;
    kind: 'llm' | 'mcp';
    toolName?: string | null;
    inputTokens?: number;
    outputTokens?: number;
    statusCode: number;
  }): Promise<void>;
  listUsageLogs(limit?: number): Promise<PlatformUsageLog[]>;
  upsertTenantConnector(input: {
    tenantId: string;
    assistantId: string;
    namespace: string;
    upstreamUrl?: string | null;
    authHeader?: string;
    secretToken?: string;
  }): Promise<PlatformTenantConnectorSummary>;
  listTenantConnectors(tenantId: string): Promise<PlatformTenantConnectorSummary[]>;
  deleteTenantConnector(tenantId: string, assistantId: string, namespace: string): Promise<void>;
  resolveTenantConnectorSecret(
    tenantId: string,
    assistantId: string,
    namespace: string,
  ): Promise<{ summary: PlatformTenantConnectorSummary; secretToken: string } | null>;
  markTenantConnectorStatus(
    tenantId: string,
    assistantId: string,
    namespace: string,
    status: PlatformTenantConnectorStatus,
    lastError?: string | null,
  ): Promise<void>;
  upsertTenantPolicyProfile(input: {
    tenantId: string;
    assistantId: string;
    approvalThresholdCny: number;
    enforceApprovedSuppliers: boolean;
    approvedSuppliers: string[];
    extraNotes?: string;
  }): Promise<PlatformTenantPolicyProfile>;
  getTenantPolicyProfile(
    tenantId: string,
    assistantId: string,
  ): Promise<PlatformTenantPolicyProfile | null>;
  listTenantPolicyProfiles(tenantId: string): Promise<PlatformTenantPolicyProfile[]>;
  upsertTenantInboxItem(input: {
    tenantId: string;
    assistantId: string;
    subscriptionId?: string | null;
    dedupeKey: string;
    targetRoles?: PlatformSeatRole[];
    title: string;
    summary: string;
  }): Promise<PlatformInboxItem>;
  resolveTenantInboxItem(input: {
    tenantId: string;
    assistantId: string;
    dedupeKey: string;
    resolvedByUserId: string;
    resolvedByName: string;
    decision: string;
  }): Promise<PlatformInboxItem | null>;
  countSeatUnacknowledgedInbox(userId: string): Promise<number>;
  listSeatPendingInbox(userId: string): Promise<PlatformInboxFeedResponse>;
  ackSeatInboxItems(userId: string, itemIds: string[]): Promise<void>;
  recordOutcome(input: {
    tenantId: string;
    subscriptionId?: string | null;
    assistantId: string;
    seatId: string;
    kind: PlatformOutcomeKind;
    referenceNo?: string | null;
    summary: string;
  }): Promise<PlatformOutcomeEvent>;
  summarizeOutcomes(tenantId?: string): Promise<PlatformOutcomeSummary>;
  listOutcomes(options?: { tenantId?: string; limit?: number }): Promise<PlatformOutcomeEvent[]>;
}

function emptyOutcomeSummary(): PlatformOutcomeSummary {
  return {
    ordersCreated: 0,
    ordersApproved: 0,
    ordersRejected: 0,
    complianceIntercepted: 0,
    exportsGenerated: 0,
    activeSeats: 0,
    totalOutcomes: 0,
  };
}

function countToolsForRole(bindings: PlatformMcpBinding[], seatRole: PlatformSeatRole): number {
  return bindings.reduce((sum, binding) => {
    const roleTools = binding.roleAllowedTools?.[seatRole];
    if (roleTools) {
      if (!binding.allowedTools.length) return sum + roleTools.length;
      return sum + roleTools.filter((name) => binding.allowedTools.includes(name)).length;
    }
    return sum + (binding.allowedTools.length || 4);
  }, 0);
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
    capabilities?: PlatformAssistantCapability[];
  },
  version: {
    version: number;
    greeting: string;
    quickActions: PlatformQuickAction[];
    defaultPanelTitle: string | null;
    defaultPanelHtml: string | null;
    mcpToolsCount: number;
    supportsVision: boolean;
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
    supportsVision: version.supportsVision,
    mcpEndpoint: `${base}/api/v1/mcp/${sub.id}`,
    mcpToolsCount: version.mcpToolsCount,
    quickActions: version.quickActions,
    capabilities: assistant.capabilities ?? [],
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
    capabilities: PlatformAssistantCapability[];
    status: 'draft' | 'published' | 'archived';
    currentVersionId: string | null;
    createdAt: string;
    updatedAt: string;
  }

  interface ConnectorRow extends PlatformTenantConnectorSummary {
    secretEncrypted: string;
  }
  interface InboxRow extends PlatformInboxItem {
    resolvedByUserId: string | null;
    acknowledgedSeatIds: string[];
  }

  const users = new Map<string, UserRow>();
  const usersByEmail = new Map<string, string>();
  const tenants = new Map<string, PlatformTenantRecord>();
  const activationCodes = new Map<string, PlatformActivationCodeRecord>();
  const sessions = new Map<string, SessionRow>();
  const routes = new Map<string, RouteRow>();
  const assistants = new Map<string, AssistantRow>();
  const versions = new Map<string, VersionRow>();
  const subscriptions = new Map<string, PlatformSubscriptionRecord>();
  const tenantConnectors = new Map<string, ConnectorRow>();
  const tenantPolicies = new Map<string, PlatformTenantPolicyProfile>();
  const tenantInbox = new Map<string, InboxRow>();
  const outcomes: PlatformOutcomeEvent[] = [];
  const usageLogs: PlatformUsageLog[] = [];

  const connectorKey = (tenantId: string, assistantId: string, namespace: string) =>
    `${tenantId}:${assistantId}:${namespace.trim().toLowerCase()}`;
  const policyKey = (tenantId: string, assistantId: string) => `${tenantId}:${assistantId}`;
  const inboxKey = (tenantId: string, assistantId: string, dedupeKey: string) =>
    `${tenantId}:${assistantId}:${dedupeKey}`;

  function publicConnector(row: ConnectorRow): PlatformTenantConnectorSummary {
    const { secretEncrypted: _ignored, ...rest } = row;
    return { ...rest };
  }

  function publicInbox(row: InboxRow): PlatformInboxItem {
    const { resolvedByUserId: _ignoredUser, acknowledgedSeatIds: _ignoredAck, ...rest } = row;
    return { ...rest, targetRoles: [...rest.targetRoles] };
  }

  function publicUser(row: UserRow): PlatformUserSummary {
    const tenant = row.tenantId ? tenants.get(row.tenantId) : undefined;
    return {
      id: row.id,
      email: row.email,
      name: row.name,
      role: row.role,
      tenantId: row.tenantId ?? null,
      tenantName: tenant?.name ?? null,
      seatRole: row.seatRole ?? 'member',
      seatStatus: row.seatStatus ?? 'active',
    };
  }

  function syncTenantQuotaIfAutomatic(tenantId: string | null | undefined) {
    if (!tenantId) return;
    const tenant = tenants.get(tenantId);
    if (!tenant || tenant.quotaCustomized) return;
    let sum = 0;
    for (const sub of subscriptions.values()) {
      if (
        sub.tenantId === tenantId &&
        effectiveSubscriptionStatus(sub.status, sub.expiresAt) === 'active'
      ) {
        sum += sub.tokenQuotaMonthly;
      }
    }
    if (sum > 0) {
      tenant.tokenQuotaMonthly = sum;
      tenant.updatedAt = new Date().toISOString();
    }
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
        ...(binding.mode ? { mode: binding.mode } : {}),
        ...(binding.roleAllowedTools ? { roleAllowedTools: binding.roleAllowedTools } : {}),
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
    async createTenant(input) {
      const now = new Date().toISOString();
      const row: PlatformTenantRecord = {
        id: randomUUID(),
        name: input.name.trim(),
        status: 'active',
        seatLimit: Math.max(1, input.seatLimit ?? 5),
        tokenQuotaMonthly: Math.max(1, input.tokenQuotaMonthly ?? 500_000),
        quotaCustomized: Boolean(input.quotaCustomized),
        tokensUsed: 0,
        createdAt: now,
        updatedAt: now,
      };
      tenants.set(row.id, row);
      return { ...row };
    },
    async getTenantById(tenantId) {
      const row = tenants.get(tenantId);
      return row ? { ...row } : null;
    },
    async listTenants() {
      return [...tenants.values()].map((item) => ({ ...item }));
    },
    async updateTenant(tenantId, patch) {
      const row = tenants.get(tenantId);
      if (!row) throw Object.assign(new Error('Tenant not found.'), { statusCode: 404 });
      if (patch.name !== undefined) row.name = patch.name.trim();
      if (patch.status !== undefined) row.status = patch.status;
      if (patch.seatLimit !== undefined) row.seatLimit = Math.max(1, patch.seatLimit);
      if (patch.tokenQuotaMonthly !== undefined) {
        row.tokenQuotaMonthly = Math.max(1, patch.tokenQuotaMonthly);
        row.quotaCustomized = true;
      }
      row.updatedAt = new Date().toISOString();
      return { ...row };
    },
    async listTenantSeats(tenantId) {
      return [...users.values()].filter((u) => u.tenantId === tenantId).map(publicUser);
    },
    async updateSeat(seatId, patch) {
      const row = users.get(seatId);
      if (!row) throw Object.assign(new Error('Seat not found.'), { statusCode: 404 });
      if (patch.seatRole !== undefined) row.seatRole = patch.seatRole;
      if (patch.seatStatus !== undefined) row.seatStatus = patch.seatStatus;
      return publicUser(row);
    },
    async createActivationCode(input) {
      const code = (input.code?.trim() || generateActivationCode()).toUpperCase();
      if ([...activationCodes.values()].some((item) => item.code === code)) {
        throw Object.assign(new Error('Activation code already exists.'), { statusCode: 409 });
      }
      if (input.kind === 'join_tenant') {
        if (!input.tenantId || !tenants.has(input.tenantId)) {
          throw Object.assign(new Error('Target tenant not found for invite code.'), {
            statusCode: 404,
          });
        }
      }
      const row: PlatformActivationCodeRecord = {
        id: randomUUID(),
        code,
        kind: input.kind,
        tenantId: input.kind === 'join_tenant' ? (input.tenantId ?? null) : null,
        tenantNameHint: input.tenantNameHint?.trim() || null,
        seatRole: input.seatRole ?? (input.kind === 'new_tenant' ? 'admin' : 'member'),
        planName: input.planName?.trim() || 'standard',
        assistantIds: [...new Set(input.assistantIds ?? [])],
        seatLimit: Math.max(1, input.seatLimit ?? 5),
        tokenQuotaMonthly: Math.max(1, input.tokenQuotaMonthly ?? 500_000),
        maxRedemptions: Math.max(1, input.maxRedemptions ?? 1),
        redeemedCount: 0,
        expiresAt: input.expiresAt ?? null,
        createdBy: input.createdBy,
        createdAt: new Date().toISOString(),
      };
      activationCodes.set(row.id, row);
      return { ...row, assistantIds: [...row.assistantIds] };
    },
    async listActivationCodes(tenantId) {
      return [...activationCodes.values()]
        .filter((item) => !tenantId || item.tenantId === tenantId)
        .map((item) => ({ ...item, assistantIds: [...item.assistantIds] }));
    },
    async redeemActivationCode(input) {
      const normalized = input.code.trim().toUpperCase();
      const email = input.email.trim().toLowerCase();
      if (usersByEmail.has(email)) {
        throw Object.assign(new Error('An account with this email already exists.'), {
          statusCode: 409,
        });
      }
      const record = [...activationCodes.values()].find((item) => item.code === normalized);
      if (!record) {
        throw Object.assign(new Error('Activation code not found.'), { statusCode: 404 });
      }
      if (record.expiresAt && new Date(record.expiresAt).getTime() <= Date.now()) {
        throw Object.assign(new Error('Activation code has expired.'), { statusCode: 400 });
      }
      if (record.redeemedCount >= record.maxRedemptions) {
        throw Object.assign(new Error('Activation code has reached its redemption limit.'), {
          statusCode: 400,
        });
      }
      if (record.kind === 'join_tenant') {
        const tenant = record.tenantId ? tenants.get(record.tenantId) : undefined;
        if (!tenant || tenant.status !== 'active') {
          throw Object.assign(new Error('Target tenant is unavailable.'), { statusCode: 403 });
        }
        const activeSeats = [...users.values()].filter(
          (u) => u.tenantId === tenant.id && (u.seatStatus ?? 'active') === 'active',
        ).length;
        if (activeSeats >= tenant.seatLimit) {
          throw Object.assign(new Error('Tenant seat limit reached.'), { statusCode: 403 });
        }
        const userRow: UserRow = {
          id: randomUUID(),
          email,
          name: input.name.trim(),
          role: 'customer',
          tenantId: tenant.id,
          seatRole: record.seatRole,
          seatStatus: 'active',
          passwordHash: hashPassword(input.password),
        };
        users.set(userRow.id, userRow);
        usersByEmail.set(email, userRow.id);
        record.redeemedCount += 1;
        return publicUser(userRow);
      }
      const now = new Date().toISOString();
      const tenant: PlatformTenantRecord = {
        id: randomUUID(),
        name: input.tenantName?.trim() || record.tenantNameHint || `${input.name.trim()}团队`,
        status: 'active',
        seatLimit: record.seatLimit,
        tokenQuotaMonthly: record.tokenQuotaMonthly,
        quotaCustomized: true,
        tokensUsed: 0,
        createdAt: now,
        updatedAt: now,
      };
      tenants.set(tenant.id, tenant);
      const userRow: UserRow = {
        id: randomUUID(),
        email,
        name: input.name.trim(),
        role: 'customer',
        tenantId: tenant.id,
        seatRole: 'admin',
        seatStatus: 'active',
        passwordHash: hashPassword(input.password),
      };
      users.set(userRow.id, userRow);
      usersByEmail.set(email, userRow.id);
      for (const assistantId of record.assistantIds) {
        const assistant = assistants.get(assistantId);
        if (!assistant) continue;
        const createdSub: PlatformSubscriptionRecord = {
          id: randomUUID(),
          tenantId: tenant.id,
          tenantName: tenant.name,
          userId: userRow.id,
          userEmail: userRow.email,
          userName: userRow.name,
          assistantId: assistant.id,
          assistantSlug: assistant.slug,
          assistantName: assistant.name,
          planName: record.planName,
          status: 'active',
          tokenQuotaMonthly: record.tokenQuotaMonthly,
          tokensUsed: 0,
          expiresAt: null,
          grantedBy: `code:${record.code}`,
          createdAt: now,
          updatedAt: now,
        };
        subscriptions.set(createdSub.id, createdSub);
      }
      record.redeemedCount += 1;
      return publicUser(userRow);
    },
    async createUser(input) {
      const email = input.email.trim().toLowerCase();
      if (usersByEmail.has(email)) {
        throw Object.assign(new Error('An account with this email already exists.'), {
          statusCode: 409,
        });
      }
      const role = input.role ?? 'customer';
      let tenantId = input.tenantId ?? null;
      if (role === 'customer' && !tenantId) {
        const now = new Date().toISOString();
        const tenant: PlatformTenantRecord = {
          id: randomUUID(),
          name: `${input.name.trim()}团队`,
          status: 'active',
          seatLimit: 5,
          tokenQuotaMonthly: Math.max(1, input.tokenQuotaMonthly ?? 500_000),
          quotaCustomized: Boolean(input.tokenQuotaMonthly),
          tokensUsed: 0,
          createdAt: now,
          updatedAt: now,
        };
        tenants.set(tenant.id, tenant);
        tenantId = tenant.id;
      }
      const row: UserRow = {
        id: randomUUID(),
        email,
        name: input.name.trim(),
        role,
        tenantId,
        seatRole: input.seatRole ?? (role === 'admin' ? 'admin' : 'admin'),
        seatStatus: input.seatStatus ?? 'active',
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
      if ((row.seatStatus ?? 'active') === 'revoked') {
        throw Object.assign(new Error('This seat has been revoked by your administrator.'), {
          statusCode: 403,
          code: 'seat_revoked',
        });
      }
      return publicUser(row);
    },
    async findUserByEmail(email) {
      const id = usersByEmail.get(email.trim().toLowerCase());
      const row = id ? users.get(id) : undefined;
      return row ? publicUser(row) : null;
    },
    async getUserById(userId) {
      const row = users.get(userId);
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
        supportsVision: Boolean(input.supportsVision),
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
        supportsVision: row.supportsVision,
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
        supportsVision: first.supportsVision,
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
        capabilities: [...new Set(input.capabilities ?? [])],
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
    async updateAssistantCapabilities(assistantId, capabilities) {
      const row = assistants.get(assistantId);
      if (!row) throw Object.assign(new Error('Assistant not found.'), { statusCode: 404 });
      row.capabilities = [...new Set(capabilities)];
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
          ...(item.mode ? { mode: item.mode } : {}),
          ...(item.roleAllowedTools ? { roleAllowedTools: item.roleAllowedTools } : {}),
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
            capabilities: item.capabilities ?? [],
          };
        });
    },
    async grantSubscription(input) {
      const assistant = assistants.get(input.assistantId);
      if (!assistant) throw Object.assign(new Error('Assistant not found.'), { statusCode: 404 });
      const user = input.userId ? users.get(input.userId) : undefined;
      const resolvedTenantId = input.tenantId ?? user?.tenantId ?? null;
      const tenant = resolvedTenantId ? tenants.get(resolvedTenantId) : undefined;
      const ownerSeat =
        user ?? [...users.values()].find((item) => item.tenantId === resolvedTenantId);
      if (!ownerSeat && !tenant) {
        throw Object.assign(new Error('Customer or tenant not found.'), { statusCode: 404 });
      }
      const existing = [...subscriptions.values()].find((item) =>
        resolvedTenantId
          ? item.tenantId === resolvedTenantId && item.assistantId === assistant.id
          : item.userId === ownerSeat!.id && item.assistantId === assistant.id,
      );
      const now = new Date().toISOString();
      if (existing) {
        existing.status = input.status ?? 'active';
        existing.planName = input.planName ?? existing.planName;
        existing.tokenQuotaMonthly = input.tokenQuotaMonthly ?? existing.tokenQuotaMonthly;
        existing.expiresAt = input.expiresAt === undefined ? existing.expiresAt : input.expiresAt;
        existing.updatedAt = now;
        syncTenantQuotaIfAutomatic(existing.tenantId);
        return refreshSubscriptionMeta(existing);
      }
      const created: PlatformSubscriptionRecord = {
        id: randomUUID(),
        tenantId: resolvedTenantId,
        tenantName: tenant?.name ?? null,
        userId: ownerSeat?.id ?? '',
        userEmail: ownerSeat?.email ?? '',
        userName: ownerSeat?.name ?? tenant?.name ?? '',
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
      syncTenantQuotaIfAutomatic(created.tenantId);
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
      syncTenantQuotaIfAutomatic(sub.tenantId);
      return refreshSubscriptionMeta(sub);
    },
    async listSubscriptionsAdmin() {
      return [...subscriptions.values()].map(refreshSubscriptionMeta);
    },
    async listUserSubscriptions(userId, platformBaseUrl) {
      const user = users.get(userId);
      if (!user || (user.seatStatus ?? 'active') === 'revoked') return [];
      const rows: PlatformSubscribedAssistant[] = [];
      for (const sub of subscriptions.values()) {
        const match = user.tenantId ? sub.tenantId === user.tenantId : sub.userId === userId;
        if (!match) continue;
        const assistant = assistants.get(sub.assistantId);
        const version = assistant?.currentVersionId
          ? versions.get(assistant.currentVersionId)
          : undefined;
        const route = version ? routes.get(version.modelRouteId) : undefined;
        if (!assistant || !version) continue;
        const bindings = decodeBindings(version.mcpBindingsEncrypted);
        const toolsCount = countToolsForRole(bindings, user.seatRole ?? 'member');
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
              supportsVision: Boolean(route?.supportsVision),
            },
            platformBaseUrl,
          ),
        );
      }
      return rows;
    },
    async resolveActiveSubscriptionContext(subscriptionId, userId) {
      const user = users.get(userId);
      if (!user || (user.seatStatus ?? 'active') === 'revoked') return null;
      const sub = subscriptions.get(subscriptionId);
      if (!sub) return null;
      const matchesOwner = user.tenantId ? sub.tenantId === user.tenantId : sub.userId === userId;
      if (!matchesOwner) return null;
      if (user.tenantId) {
        const tenant = tenants.get(user.tenantId);
        if (!tenant || tenant.status !== 'active') return null;
      }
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
            supportsVision: route.supportsVision,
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
      const total = inputTokens + outputTokens;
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
      if (input.kind === 'llm' && total > 0) {
        if (input.subscriptionId) {
          const sub = subscriptions.get(input.subscriptionId);
          if (sub) {
            sub.tokensUsed += total;
            sub.updatedAt = new Date().toISOString();
          }
        }
        const tenantId = input.tenantId ?? users.get(input.userId)?.tenantId ?? null;
        if (tenantId) {
          const tenant = tenants.get(tenantId);
          if (tenant) {
            tenant.tokensUsed += total;
            tenant.updatedAt = new Date().toISOString();
          }
        }
      }
    },
    async listUsageLogs(limit = 100) {
      return usageLogs.slice(0, Math.max(1, Math.min(limit, 500)));
    },
    async upsertTenantConnector(input) {
      const namespace = input.namespace.trim().toLowerCase();
      const key = connectorKey(input.tenantId, input.assistantId, namespace);
      const existing = tenantConnectors.get(key);
      const nextSecret =
        input.secretToken && input.secretToken.trim().length > 0
          ? sealPlatformSecret(input.secretToken.trim(), secretKey)
          : (existing?.secretEncrypted ?? '');
      const row: ConnectorRow = {
        id: existing?.id ?? randomUUID(),
        tenantId: input.tenantId,
        assistantId: input.assistantId,
        namespace,
        upstreamUrl:
          input.upstreamUrl === undefined
            ? (existing?.upstreamUrl ?? null)
            : input.upstreamUrl?.trim() || null,
        authHeader: input.authHeader?.trim() || existing?.authHeader || 'Authorization',
        hasSecret: Boolean(nextSecret),
        status: 'connected',
        lastError: null,
        updatedAt: new Date().toISOString(),
        secretEncrypted: nextSecret,
      };
      tenantConnectors.set(key, row);
      return publicConnector(row);
    },
    async listTenantConnectors(tenantId) {
      return [...tenantConnectors.values()]
        .filter((row) => row.tenantId === tenantId)
        .map(publicConnector);
    },
    async deleteTenantConnector(tenantId, assistantId, namespace) {
      tenantConnectors.delete(connectorKey(tenantId, assistantId, namespace));
    },
    async resolveTenantConnectorSecret(tenantId, assistantId, namespace) {
      const row = tenantConnectors.get(connectorKey(tenantId, assistantId, namespace));
      if (!row) return null;
      return {
        summary: publicConnector(row),
        secretToken: row.secretEncrypted ? openPlatformSecret(row.secretEncrypted, secretKey) : '',
      };
    },
    async markTenantConnectorStatus(tenantId, assistantId, namespace, status, lastError) {
      const row = tenantConnectors.get(connectorKey(tenantId, assistantId, namespace));
      if (!row) return;
      row.status = status;
      row.lastError = lastError ?? null;
      row.updatedAt = new Date().toISOString();
    },
    async upsertTenantPolicyProfile(input) {
      const key = policyKey(input.tenantId, input.assistantId);
      const normalizedSuppliers = [
        ...new Set(input.approvedSuppliers.map((item) => item.trim()).filter(Boolean)),
      ];
      const profile: PlatformTenantPolicyProfile = {
        tenantId: input.tenantId,
        assistantId: input.assistantId,
        approvalThresholdCny: Math.max(0, Number(input.approvalThresholdCny)),
        enforceApprovedSuppliers: Boolean(input.enforceApprovedSuppliers),
        approvedSuppliers: normalizedSuppliers,
        extraNotes: (input.extraNotes ?? '').trim(),
        updatedAt: new Date().toISOString(),
      };
      tenantPolicies.set(key, profile);
      return { ...profile, approvedSuppliers: [...profile.approvedSuppliers] };
    },
    async getTenantPolicyProfile(tenantId, assistantId) {
      const profile = tenantPolicies.get(policyKey(tenantId, assistantId));
      return profile ? { ...profile, approvedSuppliers: [...profile.approvedSuppliers] } : null;
    },
    async listTenantPolicyProfiles(tenantId) {
      return [...tenantPolicies.values()]
        .filter((item) => item.tenantId === tenantId)
        .map((item) => ({ ...item, approvedSuppliers: [...item.approvedSuppliers] }));
    },
    async upsertTenantInboxItem(input) {
      const key = inboxKey(input.tenantId, input.assistantId, input.dedupeKey);
      const existing = tenantInbox.get(key);
      const now = new Date().toISOString();
      const roles: PlatformSeatRole[] = input.targetRoles?.length
        ? [...new Set(input.targetRoles)]
        : ['admin', 'approver'];
      if (existing) {
        existing.subscriptionId = input.subscriptionId ?? existing.subscriptionId;
        existing.targetRoles = roles;
        existing.title = input.title.trim();
        existing.summary = input.summary.trim();
        existing.updatedAt = now;
        if (existing.status === 'resolved') {
          existing.status = 'pending';
          existing.resolvedByUserId = null;
          existing.resolvedByName = null;
          existing.decision = null;
          existing.acknowledgedSeatIds = [];
        }
        return publicInbox(existing);
      }
      const created: InboxRow = {
        id: randomUUID(),
        tenantId: input.tenantId,
        assistantId: input.assistantId,
        subscriptionId: input.subscriptionId ?? null,
        dedupeKey: input.dedupeKey.trim(),
        targetRoles: roles,
        title: input.title.trim(),
        summary: input.summary.trim(),
        status: 'pending',
        resolvedByUserId: null,
        resolvedByName: null,
        decision: null,
        acknowledgedSeatIds: [],
        createdAt: now,
        updatedAt: now,
      };
      tenantInbox.set(key, created);
      return publicInbox(created);
    },
    async resolveTenantInboxItem(input) {
      const row = tenantInbox.get(inboxKey(input.tenantId, input.assistantId, input.dedupeKey));
      if (!row) return null;
      row.status = 'resolved';
      row.resolvedByUserId = input.resolvedByUserId;
      row.resolvedByName = input.resolvedByName;
      row.decision = input.decision;
      row.updatedAt = new Date().toISOString();
      return publicInbox(row);
    },
    async countSeatUnacknowledgedInbox(userId) {
      const user = users.get(userId);
      if (!user || !user.tenantId || (user.seatStatus ?? 'active') === 'revoked') return 0;
      const role = user.seatRole ?? 'member';
      let count = 0;
      for (const row of tenantInbox.values()) {
        if (
          row.tenantId === user.tenantId &&
          row.status === 'pending' &&
          row.targetRoles.includes(role) &&
          !row.acknowledgedSeatIds.includes(user.id)
        ) {
          count += 1;
        }
      }
      return count;
    },
    async listSeatPendingInbox(userId) {
      const user = users.get(userId);
      if (!user || !user.tenantId || (user.seatStatus ?? 'active') === 'revoked') {
        return { unacknowledgedItems: [], allPendingItems: [] };
      }
      const role = user.seatRole ?? 'member';
      const pending = [...tenantInbox.values()]
        .filter(
          (row) =>
            row.tenantId === user.tenantId &&
            row.status === 'pending' &&
            row.targetRoles.includes(role),
        )
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      return {
        unacknowledgedItems: pending
          .filter((row) => !row.acknowledgedSeatIds.includes(user.id))
          .map(publicInbox),
        allPendingItems: pending.map(publicInbox),
      };
    },
    async ackSeatInboxItems(userId, itemIds) {
      const user = users.get(userId);
      if (!user || !user.tenantId || !itemIds.length) return;
      const idSet = new Set(itemIds);
      for (const row of tenantInbox.values()) {
        if (row.tenantId === user.tenantId && idSet.has(row.id)) {
          if (!row.acknowledgedSeatIds.includes(user.id)) {
            row.acknowledgedSeatIds.push(user.id);
          }
        }
      }
    },
    async recordOutcome(input) {
      const event: PlatformOutcomeEvent = {
        id: randomUUID(),
        tenantId: input.tenantId,
        subscriptionId: input.subscriptionId ?? null,
        assistantId: input.assistantId,
        seatId: input.seatId,
        kind: input.kind,
        referenceNo: input.referenceNo ?? null,
        summary: input.summary.trim(),
        createdAt: new Date().toISOString(),
      };
      outcomes.unshift(event);
      if (outcomes.length > 5000) outcomes.length = 5000;
      return { ...event };
    },
    async summarizeOutcomes(tenantId) {
      const summary = emptyOutcomeSummary();
      const seats = new Set<string>();
      for (const event of outcomes) {
        if (tenantId && event.tenantId !== tenantId) continue;
        summary.totalOutcomes += 1;
        seats.add(event.seatId);
        if (event.kind === 'order_created') summary.ordersCreated += 1;
        else if (event.kind === 'order_approved') summary.ordersApproved += 1;
        else if (event.kind === 'order_rejected') summary.ordersRejected += 1;
        else if (event.kind === 'compliance_blocked') summary.complianceIntercepted += 1;
        else if (event.kind === 'report_exported') summary.exportsGenerated += 1;
      }
      summary.activeSeats = seats.size;
      return summary;
    },
    async listOutcomes(options = {}) {
      const limit = Math.max(1, Math.min(options.limit ?? 50, 500));
      return outcomes
        .filter((event) => !options.tenantId || event.tenantId === options.tenantId)
        .slice(0, limit)
        .map((event) => ({ ...event }));
    },
  };
}

export async function createPostgresPlatformStore(
  pool: Pool,
  secretKey: string,
): Promise<PlatformStore> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS platform_tenants (
      id uuid PRIMARY KEY,
      name text NOT NULL,
      status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
      seat_limit integer NOT NULL DEFAULT 5,
      token_quota_monthly integer NOT NULL DEFAULT 500000,
      quota_customized boolean NOT NULL DEFAULT false,
      tokens_used integer NOT NULL DEFAULT 0,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS platform_users (
      id uuid PRIMARY KEY,
      email text NOT NULL UNIQUE,
      password_hash text NOT NULL,
      name text NOT NULL,
      role text NOT NULL DEFAULT 'customer' CHECK (role IN ('admin', 'customer')),
      tenant_id uuid REFERENCES platform_tenants(id) ON DELETE SET NULL,
      seat_role text NOT NULL DEFAULT 'admin' CHECK (seat_role IN ('admin', 'approver', 'member')),
      seat_status text NOT NULL DEFAULT 'active' CHECK (seat_status IN ('active', 'revoked')),
      created_at timestamptz NOT NULL DEFAULT now()
    );
    ALTER TABLE platform_users ADD COLUMN IF NOT EXISTS tenant_id uuid REFERENCES platform_tenants(id) ON DELETE SET NULL;
    ALTER TABLE platform_users ADD COLUMN IF NOT EXISTS seat_role text NOT NULL DEFAULT 'admin';
    ALTER TABLE platform_users ADD COLUMN IF NOT EXISTS seat_status text NOT NULL DEFAULT 'active';
    CREATE TABLE IF NOT EXISTS platform_activation_codes (
      id uuid PRIMARY KEY,
      code text NOT NULL UNIQUE,
      kind text NOT NULL CHECK (kind IN ('new_tenant', 'join_tenant')),
      tenant_id uuid REFERENCES platform_tenants(id) ON DELETE CASCADE,
      tenant_name_hint text,
      seat_role text NOT NULL DEFAULT 'member' CHECK (seat_role IN ('admin', 'approver', 'member')),
      plan_name text NOT NULL DEFAULT 'standard',
      assistant_ids jsonb NOT NULL DEFAULT '[]',
      seat_limit integer NOT NULL DEFAULT 5,
      token_quota_monthly integer NOT NULL DEFAULT 500000,
      max_redemptions integer NOT NULL DEFAULT 1,
      redeemed_count integer NOT NULL DEFAULT 0,
      expires_at timestamptz,
      created_by text NOT NULL,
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
      supports_vision boolean NOT NULL DEFAULT false,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    ALTER TABLE platform_model_routes ADD COLUMN IF NOT EXISTS supports_vision boolean NOT NULL DEFAULT false;
    CREATE TABLE IF NOT EXISTS platform_assistants (
      id uuid PRIMARY KEY,
      slug text NOT NULL UNIQUE,
      name text NOT NULL,
      avatar text NOT NULL DEFAULT '',
      category text NOT NULL,
      job text NOT NULL,
      summary text NOT NULL,
      capabilities jsonb NOT NULL DEFAULT '[]',
      status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
      current_version_id uuid,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    ALTER TABLE platform_assistants ADD COLUMN IF NOT EXISTS capabilities jsonb NOT NULL DEFAULT '[]';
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
      tenant_id uuid REFERENCES platform_tenants(id) ON DELETE CASCADE,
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
    ALTER TABLE platform_subscriptions ADD COLUMN IF NOT EXISTS tenant_id uuid REFERENCES platform_tenants(id) ON DELETE CASCADE;
    CREATE UNIQUE INDEX IF NOT EXISTS platform_subscriptions_tenant_assistant
      ON platform_subscriptions(tenant_id, assistant_id) WHERE tenant_id IS NOT NULL;
    CREATE TABLE IF NOT EXISTS platform_usage_logs (
      id uuid PRIMARY KEY,
      subscription_id uuid REFERENCES platform_subscriptions(id) ON DELETE SET NULL,
      tenant_id uuid REFERENCES platform_tenants(id) ON DELETE SET NULL,
      user_id uuid NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
      assistant_version_id uuid REFERENCES platform_assistant_versions(id) ON DELETE SET NULL,
      kind text NOT NULL CHECK (kind IN ('llm', 'mcp')),
      tool_name text,
      input_tokens integer NOT NULL DEFAULT 0,
      output_tokens integer NOT NULL DEFAULT 0,
      status_code integer NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    ALTER TABLE platform_usage_logs ADD COLUMN IF NOT EXISTS tenant_id uuid REFERENCES platform_tenants(id) ON DELETE SET NULL;
    CREATE TABLE IF NOT EXISTS platform_tenant_connectors (
      id uuid PRIMARY KEY,
      tenant_id uuid NOT NULL REFERENCES platform_tenants(id) ON DELETE CASCADE,
      assistant_id uuid NOT NULL REFERENCES platform_assistants(id) ON DELETE CASCADE,
      namespace text NOT NULL,
      upstream_url text,
      auth_header text NOT NULL DEFAULT 'Authorization',
      secret_encrypted text NOT NULL DEFAULT '',
      status text NOT NULL DEFAULT 'connected' CHECK (status IN ('connected', 'auth_required')),
      last_error text,
      updated_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (tenant_id, assistant_id, namespace)
    );
    CREATE TABLE IF NOT EXISTS platform_tenant_policies (
      tenant_id uuid NOT NULL REFERENCES platform_tenants(id) ON DELETE CASCADE,
      assistant_id uuid NOT NULL REFERENCES platform_assistants(id) ON DELETE CASCADE,
      approval_threshold_cny numeric(14, 2) NOT NULL DEFAULT 50000,
      enforce_approved_suppliers boolean NOT NULL DEFAULT false,
      approved_suppliers jsonb NOT NULL DEFAULT '[]',
      extra_notes text NOT NULL DEFAULT '',
      updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (tenant_id, assistant_id)
    );
    CREATE TABLE IF NOT EXISTS platform_tenant_inbox (
      id uuid PRIMARY KEY,
      tenant_id uuid NOT NULL REFERENCES platform_tenants(id) ON DELETE CASCADE,
      assistant_id uuid NOT NULL REFERENCES platform_assistants(id) ON DELETE CASCADE,
      subscription_id uuid REFERENCES platform_subscriptions(id) ON DELETE SET NULL,
      dedupe_key text NOT NULL,
      target_roles jsonb NOT NULL DEFAULT '["admin","approver"]',
      title text NOT NULL,
      summary text NOT NULL DEFAULT '',
      status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'resolved')),
      resolved_by_user_id uuid REFERENCES platform_users(id) ON DELETE SET NULL,
      resolved_by_name text,
      decision text,
      acknowledged_seat_ids jsonb NOT NULL DEFAULT '[]',
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (tenant_id, assistant_id, dedupe_key)
    );
    CREATE INDEX IF NOT EXISTS platform_tenant_inbox_pending
      ON platform_tenant_inbox(tenant_id, status, created_at ASC);
    CREATE TABLE IF NOT EXISTS platform_outcome_ledger (
      id uuid PRIMARY KEY,
      tenant_id uuid NOT NULL REFERENCES platform_tenants(id) ON DELETE CASCADE,
      subscription_id uuid REFERENCES platform_subscriptions(id) ON DELETE SET NULL,
      assistant_id uuid NOT NULL REFERENCES platform_assistants(id) ON DELETE CASCADE,
      seat_id uuid NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
      kind text NOT NULL CHECK (kind IN ('order_created', 'order_approved', 'order_rejected', 'compliance_blocked', 'report_exported')),
      reference_no text,
      summary text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS platform_outcome_ledger_tenant_time
      ON platform_outcome_ledger(tenant_id, created_at DESC);
  `);

  function decodeBindings(sealed: string): PlatformMcpBinding[] {
    return JSON.parse(openPlatformSecret(sealed, secretKey)) as PlatformMcpBinding[];
  }

  function decodeSkills(sealed: string): PlatformSkill[] {
    return JSON.parse(openPlatformSecret(sealed, secretKey)) as PlatformSkill[];
  }

  function mapTenant(row: {
    id: string;
    name: string;
    status: PlatformTenantStatus;
    seat_limit: number;
    token_quota_monthly: number;
    quota_customized: boolean;
    tokens_used: number;
    created_at: Date;
    updated_at: Date;
  }): PlatformTenantRecord {
    return {
      id: row.id,
      name: row.name,
      status: row.status,
      seatLimit: row.seat_limit,
      tokenQuotaMonthly: row.token_quota_monthly,
      quotaCustomized: row.quota_customized,
      tokensUsed: row.tokens_used,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
    };
  }

  function mapActivationCode(row: {
    id: string;
    code: string;
    kind: PlatformActivationCodeKind;
    tenant_id: string | null;
    tenant_name_hint: string | null;
    seat_role: PlatformSeatRole;
    plan_name: string;
    assistant_ids: string[] | null;
    seat_limit: number;
    token_quota_monthly: number;
    max_redemptions: number;
    redeemed_count: number;
    expires_at: Date | null;
    created_by: string;
    created_at: Date;
  }): PlatformActivationCodeRecord {
    return {
      id: row.id,
      code: row.code,
      kind: row.kind,
      tenantId: row.tenant_id,
      tenantNameHint: row.tenant_name_hint,
      seatRole: row.seat_role,
      planName: row.plan_name,
      assistantIds: row.assistant_ids ?? [],
      seatLimit: row.seat_limit,
      tokenQuotaMonthly: row.token_quota_monthly,
      maxRedemptions: row.max_redemptions,
      redeemedCount: row.redeemed_count,
      expiresAt: row.expires_at ? row.expires_at.toISOString() : null,
      createdBy: row.created_by,
      createdAt: row.created_at.toISOString(),
    };
  }

  function mapUser(row: {
    id: string;
    email: string;
    name: string;
    role: PlatformUserRole;
    tenant_id: string | null;
    tenant_name: string | null;
    seat_role: PlatformSeatRole;
    seat_status: PlatformSeatStatus;
  }): PlatformUserSummary {
    return {
      id: row.id,
      email: row.email,
      name: row.name,
      role: row.role,
      tenantId: row.tenant_id,
      tenantName: row.tenant_name,
      seatRole: row.seat_role,
      seatStatus: row.seat_status,
    };
  }

  const userSelect = `
    SELECT u.id, u.email, u.name, u.role, u.tenant_id, t.name AS tenant_name, u.seat_role, u.seat_status
    FROM platform_users u
    LEFT JOIN platform_tenants t ON t.id = u.tenant_id`;

  function mapSubscription(row: {
    id: string;
    tenant_id: string | null;
    tenant_name: string | null;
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
      tenantId: row.tenant_id,
      tenantName: row.tenant_name,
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
    SELECT s.id, s.tenant_id, t.name AS tenant_name, s.user_id, u.email AS user_email, u.name AS user_name,
           s.assistant_id, a.slug AS assistant_slug, a.name AS assistant_name,
           s.plan_name, s.status, s.token_quota_monthly, s.tokens_used,
           s.expires_at, s.granted_by, s.created_at, s.updated_at
    FROM platform_subscriptions s
    JOIN platform_users u ON u.id = s.user_id
    LEFT JOIN platform_tenants t ON t.id = s.tenant_id
    JOIN platform_assistants a ON a.id = s.assistant_id`;

  async function syncPgTenantQuotaIfAutomatic(tenantId: string | null | undefined) {
    if (!tenantId) return;
    await pool.query(
      `UPDATE platform_tenants t
       SET token_quota_monthly = sub.total_quota, updated_at = now()
       FROM (
         SELECT COALESCE(SUM(token_quota_monthly), 0)::int AS total_quota
         FROM platform_subscriptions
         WHERE tenant_id = $1 AND status = 'active'
           AND (expires_at IS NULL OR expires_at > now())
       ) sub
       WHERE t.id = $1 AND t.quota_customized = false AND sub.total_quota > 0`,
      [tenantId],
    );
  }

  async function loadAssistantAdmin(id?: string): Promise<PlatformAssistantAdmin[]> {
    const result = await pool.query<{
      id: string;
      slug: string;
      name: string;
      avatar: string;
      category: string;
      job: string;
      summary: string;
      capabilities: PlatformAssistantCapability[] | null;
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
      capabilities: Array.isArray(row.capabilities) ? row.capabilities : [],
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
                ...(binding.mode ? { mode: binding.mode } : {}),
                ...(binding.roleAllowedTools ? { roleAllowedTools: binding.roleAllowedTools } : {}),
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
    async createTenant(input) {
      const res = await pool.query(
        `INSERT INTO platform_tenants(id, name, seat_limit, token_quota_monthly, quota_customized)
         VALUES($1, $2, $3, $4, $5)
         RETURNING *`,
        [
          randomUUID(),
          input.name.trim(),
          Math.max(1, input.seatLimit ?? 5),
          Math.max(1, input.tokenQuotaMonthly ?? 500_000),
          Boolean(input.quotaCustomized),
        ],
      );
      return mapTenant(res.rows[0]);
    },
    async getTenantById(tenantId) {
      const res = await pool.query('SELECT * FROM platform_tenants WHERE id = $1', [tenantId]);
      return res.rows[0] ? mapTenant(res.rows[0]) : null;
    },
    async listTenants() {
      const res = await pool.query('SELECT * FROM platform_tenants ORDER BY created_at DESC');
      return res.rows.map(mapTenant);
    },
    async updateTenant(tenantId, patch) {
      const res = await pool.query(
        `UPDATE platform_tenants
         SET name = COALESCE($2, name),
             status = COALESCE($3, status),
             seat_limit = COALESCE($4, seat_limit),
             token_quota_monthly = COALESCE($5, token_quota_monthly),
             quota_customized = CASE WHEN $5::integer IS NOT NULL THEN true ELSE quota_customized END,
             updated_at = now()
         WHERE id = $1
         RETURNING *`,
        [
          tenantId,
          patch.name?.trim() ?? null,
          patch.status ?? null,
          patch.seatLimit !== undefined ? Math.max(1, patch.seatLimit) : null,
          patch.tokenQuotaMonthly !== undefined ? Math.max(1, patch.tokenQuotaMonthly) : null,
        ],
      );
      if (!res.rowCount) throw Object.assign(new Error('Tenant not found.'), { statusCode: 404 });
      return mapTenant(res.rows[0]);
    },
    async listTenantSeats(tenantId) {
      const res = await pool.query(
        `${userSelect} WHERE u.tenant_id = $1 ORDER BY u.created_at ASC`,
        [tenantId],
      );
      return res.rows.map(mapUser);
    },
    async updateSeat(seatId, patch) {
      const updated = await pool.query(
        `UPDATE platform_users
         SET seat_role = COALESCE($2, seat_role),
             seat_status = COALESCE($3, seat_status)
         WHERE id = $1`,
        [seatId, patch.seatRole ?? null, patch.seatStatus ?? null],
      );
      if (!updated.rowCount) throw Object.assign(new Error('Seat not found.'), { statusCode: 404 });
      const res = await pool.query(`${userSelect} WHERE u.id = $1`, [seatId]);
      return mapUser(res.rows[0]);
    },
    async createActivationCode(input) {
      const code = (input.code?.trim() || generateActivationCode()).toUpperCase();
      if (input.kind === 'join_tenant') {
        if (!input.tenantId) {
          throw Object.assign(new Error('Target tenant is required for invite code.'), {
            statusCode: 400,
          });
        }
        const t = await pool.query('SELECT 1 FROM platform_tenants WHERE id = $1', [
          input.tenantId,
        ]);
        if (!t.rowCount) {
          throw Object.assign(new Error('Target tenant not found for invite code.'), {
            statusCode: 404,
          });
        }
      }
      try {
        const res = await pool.query(
          `INSERT INTO platform_activation_codes(
             id, code, kind, tenant_id, tenant_name_hint, seat_role, plan_name,
             assistant_ids, seat_limit, token_quota_monthly, max_redemptions, expires_at, created_by
           ) VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13)
           RETURNING *`,
          [
            randomUUID(),
            code,
            input.kind,
            input.kind === 'join_tenant' ? (input.tenantId ?? null) : null,
            input.tenantNameHint?.trim() || null,
            input.seatRole ?? (input.kind === 'new_tenant' ? 'admin' : 'member'),
            input.planName?.trim() || 'standard',
            JSON.stringify([...new Set(input.assistantIds ?? [])]),
            Math.max(1, input.seatLimit ?? 5),
            Math.max(1, input.tokenQuotaMonthly ?? 500_000),
            Math.max(1, input.maxRedemptions ?? 1),
            input.expiresAt ? new Date(input.expiresAt) : null,
            input.createdBy,
          ],
        );
        return mapActivationCode(res.rows[0]);
      } catch (error) {
        if ((error as { code?: string }).code === '23505') {
          throw Object.assign(new Error('Activation code already exists.'), { statusCode: 409 });
        }
        throw error;
      }
    },
    async listActivationCodes(tenantId) {
      const res = await pool.query(
        `SELECT * FROM platform_activation_codes
         WHERE ($1::uuid IS NULL OR tenant_id = $1)
         ORDER BY created_at DESC`,
        [tenantId ?? null],
      );
      return res.rows.map(mapActivationCode);
    },
    async redeemActivationCode(input) {
      const normalized = input.code.trim().toUpperCase();
      const email = input.email.trim().toLowerCase();
      const client = await pool.connect();
      let createdUserId = '';
      try {
        await client.query('BEGIN');
        const emailExists = await client.query('SELECT 1 FROM platform_users WHERE email = $1', [
          email,
        ]);
        if (emailExists.rowCount) {
          throw Object.assign(new Error('An account with this email already exists.'), {
            statusCode: 409,
          });
        }
        const codeRes = await client.query(
          'SELECT * FROM platform_activation_codes WHERE code = $1 FOR UPDATE',
          [normalized],
        );
        const codeRow = codeRes.rows[0];
        if (!codeRow) {
          throw Object.assign(new Error('Activation code not found.'), { statusCode: 404 });
        }
        const record = mapActivationCode(codeRow);
        if (record.expiresAt && new Date(record.expiresAt).getTime() <= Date.now()) {
          throw Object.assign(new Error('Activation code has expired.'), { statusCode: 400 });
        }
        if (record.redeemedCount >= record.maxRedemptions) {
          throw Object.assign(new Error('Activation code has reached its redemption limit.'), {
            statusCode: 400,
          });
        }
        createdUserId = randomUUID();
        if (record.kind === 'join_tenant') {
          const tenantRes = await client.query(
            'SELECT * FROM platform_tenants WHERE id = $1 FOR UPDATE',
            [record.tenantId],
          );
          const tenantRow = tenantRes.rows[0];
          if (!tenantRow || tenantRow.status !== 'active') {
            throw Object.assign(new Error('Target tenant is unavailable.'), { statusCode: 403 });
          }
          const seatCountRes = await client.query<{ n: number }>(
            `SELECT count(*)::int AS n FROM platform_users
             WHERE tenant_id = $1 AND seat_status = 'active'`,
            [record.tenantId],
          );
          if ((seatCountRes.rows[0]?.n ?? 0) >= tenantRow.seat_limit) {
            throw Object.assign(new Error('Tenant seat limit reached.'), { statusCode: 403 });
          }
          await client.query(
            `INSERT INTO platform_users(id, email, password_hash, name, role, tenant_id, seat_role, seat_status)
             VALUES($1, $2, $3, $4, 'customer', $5, $6, 'active')`,
            [
              createdUserId,
              email,
              hashPassword(input.password),
              input.name.trim(),
              record.tenantId,
              record.seatRole,
            ],
          );
        } else {
          const tenantId = randomUUID();
          await client.query(
            `INSERT INTO platform_tenants(id, name, status, seat_limit, token_quota_monthly, quota_customized)
             VALUES($1, $2, 'active', $3, $4, true)`,
            [
              tenantId,
              input.tenantName?.trim() || record.tenantNameHint || `${input.name.trim()}团队`,
              record.seatLimit,
              record.tokenQuotaMonthly,
            ],
          );
          await client.query(
            `INSERT INTO platform_users(id, email, password_hash, name, role, tenant_id, seat_role, seat_status)
             VALUES($1, $2, $3, $4, 'customer', $5, 'admin', 'active')`,
            [createdUserId, email, hashPassword(input.password), input.name.trim(), tenantId],
          );
          for (const assistantId of record.assistantIds) {
            const exists = await client.query('SELECT 1 FROM platform_assistants WHERE id = $1', [
              assistantId,
            ]);
            if (!exists.rowCount) continue;
            await client.query(
              `INSERT INTO platform_subscriptions(
                 id, tenant_id, user_id, assistant_id, plan_name, status, token_quota_monthly, granted_by
               ) VALUES($1, $2, $3, $4, $5, 'active', $6, $7)`,
              [
                randomUUID(),
                tenantId,
                createdUserId,
                assistantId,
                record.planName,
                record.tokenQuotaMonthly,
                `code:${record.code}`,
              ],
            );
          }
        }
        await client.query(
          'UPDATE platform_activation_codes SET redeemed_count = redeemed_count + 1 WHERE id = $1',
          [record.id],
        );
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
      const fetched = await pool.query(`${userSelect} WHERE u.id = $1`, [createdUserId]);
      return mapUser(fetched.rows[0]);
    },
    async createUser(input) {
      const email = input.email.trim().toLowerCase();
      const id = randomUUID();
      const role = input.role ?? 'customer';
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        let tenantId = input.tenantId ?? null;
        if (role === 'customer' && !tenantId) {
          tenantId = randomUUID();
          await client.query(
            `INSERT INTO platform_tenants(id, name, seat_limit, token_quota_monthly, quota_customized)
             VALUES($1, $2, 5, $3, $4)`,
            [
              tenantId,
              `${input.name.trim()}团队`,
              Math.max(1, input.tokenQuotaMonthly ?? 500_000),
              Boolean(input.tokenQuotaMonthly),
            ],
          );
        }
        await client.query(
          `INSERT INTO platform_users(id, email, password_hash, name, role, tenant_id, seat_role, seat_status)
           VALUES($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            id,
            email,
            hashPassword(input.password),
            input.name.trim(),
            role,
            tenantId,
            input.seatRole ?? 'admin',
            input.seatStatus ?? 'active',
          ],
        );
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        if ((error as { code?: string }).code === '23505') {
          throw Object.assign(new Error('An account with this email already exists.'), {
            statusCode: 409,
          });
        }
        throw error;
      } finally {
        client.release();
      }
      const fetched = await pool.query(`${userSelect} WHERE u.id = $1`, [id]);
      return mapUser(fetched.rows[0]);
    },
    async authenticateUser(email, password) {
      const res = await pool.query(
        `SELECT u.id, u.email, u.name, u.role, u.tenant_id, t.name AS tenant_name,
                u.seat_role, u.seat_status, u.password_hash
         FROM platform_users u
         LEFT JOIN platform_tenants t ON t.id = u.tenant_id
         WHERE u.email = $1`,
        [email.trim().toLowerCase()],
      );
      const row = res.rows[0];
      if (!row || !verifyPassword(password, row.password_hash)) return null;
      if (row.seat_status === 'revoked') {
        throw Object.assign(new Error('This seat has been revoked by your administrator.'), {
          statusCode: 403,
          code: 'seat_revoked',
        });
      }
      return mapUser(row);
    },
    async findUserByEmail(email) {
      const res = await pool.query(`${userSelect} WHERE u.email = $1`, [
        email.trim().toLowerCase(),
      ]);
      return res.rows[0] ? mapUser(res.rows[0]) : null;
    },
    async getUserById(userId) {
      const res = await pool.query(`${userSelect} WHERE u.id = $1`, [userId]);
      return res.rows[0] ? mapUser(res.rows[0]) : null;
    },
    async listUsers() {
      const res = await pool.query(`${userSelect} ORDER BY u.created_at ASC`);
      return res.rows.map(mapUser);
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
      const res = await pool.query(
        `SELECT u.id, u.email, u.name, u.role, u.tenant_id, t.name AS tenant_name,
                u.seat_role, u.seat_status
         FROM platform_sessions s
         JOIN platform_users u ON u.id = s.user_id
         LEFT JOIN platform_tenants t ON t.id = u.tenant_id
         WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now()`,
        [hashSessionToken(token)],
      );
      return res.rows[0] ? mapUser(res.rows[0]) : null;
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
        supports_vision: boolean;
        created_at: Date;
      }>(
        `INSERT INTO platform_model_routes(id, name, provider, base_url, api_key_encrypted, upstream_model_id, supports_vision)
         VALUES($1, $2, $3, $4, $5, $6, $7)
         RETURNING id, name, provider, base_url, upstream_model_id, supports_vision, created_at`,
        [
          id,
          input.name.trim(),
          input.provider,
          input.baseUrl.trim().replace(/\/+$/, ''),
          sealPlatformSecret(input.apiKey, secretKey),
          input.upstreamModelId.trim(),
          Boolean(input.supportsVision),
        ],
      );
      const row = res.rows[0];
      return {
        id: row.id,
        name: row.name,
        provider: row.provider,
        baseUrl: row.base_url,
        upstreamModelId: row.upstream_model_id,
        supportsVision: row.supports_vision,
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
        supports_vision: boolean;
        created_at: Date;
      }>(
        'SELECT id, name, provider, base_url, upstream_model_id, supports_vision, created_at FROM platform_model_routes ORDER BY created_at ASC',
      );
      return res.rows.map((row) => ({
        id: row.id,
        name: row.name,
        provider: row.provider,
        baseUrl: row.base_url,
        upstreamModelId: row.upstream_model_id,
        supportsVision: row.supports_vision,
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
        supports_vision: boolean;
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
        supportsVision: row.supports_vision,
        createdAt: row.created_at.toISOString(),
        apiKey: openPlatformSecret(row.api_key_encrypted, secretKey),
      };
    },
    async createAssistant(input) {
      const id = randomUUID();
      try {
        await pool.query(
          `INSERT INTO platform_assistants(id, slug, name, avatar, category, job, summary, capabilities, status)
           VALUES($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9)`,
          [
            id,
            input.slug.trim().toLowerCase(),
            input.name.trim(),
            input.avatar?.trim() ?? '',
            input.category.trim(),
            input.job.trim(),
            input.summary.trim(),
            JSON.stringify([...new Set(input.capabilities ?? [])]),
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
    async updateAssistantCapabilities(assistantId, capabilities) {
      const res = await pool.query(
        'UPDATE platform_assistants SET capabilities = $2::jsonb, updated_at = now() WHERE id = $1',
        [assistantId, JSON.stringify([...new Set(capabilities)])],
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
            ...(item.mode ? { mode: item.mode } : {}),
            ...(item.roleAllowedTools ? { roleAllowedTools: item.roleAllowedTools } : {}),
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
        capabilities: PlatformAssistantCapability[] | null;
      }>(
        `SELECT a.id, a.slug, a.name, a.avatar, a.category, a.job, a.summary,
                v.version, v.quick_actions, (v.default_panel_html IS NOT NULL) AS has_panel,
                a.capabilities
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
        capabilities: Array.isArray(row.capabilities) ? row.capabilities : [],
      }));
    },
    async grantSubscription(input) {
      const id = randomUUID();
      let ownerUserId = input.userId ?? null;
      let tenantId = input.tenantId ?? null;
      if (ownerUserId && !tenantId) {
        const u = await pool.query<{ tenant_id: string | null }>(
          'SELECT tenant_id FROM platform_users WHERE id = $1',
          [ownerUserId],
        );
        tenantId = u.rows[0]?.tenant_id ?? null;
      }
      if (!ownerUserId && tenantId) {
        const u = await pool.query<{ id: string }>(
          'SELECT id FROM platform_users WHERE tenant_id = $1 ORDER BY created_at ASC LIMIT 1',
          [tenantId],
        );
        ownerUserId = u.rows[0]?.id ?? null;
      }
      if (!ownerUserId) {
        throw Object.assign(new Error('Customer or tenant owner seat not found.'), {
          statusCode: 404,
        });
      }
      const existing = tenantId
        ? await pool.query<{ id: string }>(
            'SELECT id FROM platform_subscriptions WHERE tenant_id = $1 AND assistant_id = $2',
            [tenantId, input.assistantId],
          )
        : await pool.query<{ id: string }>(
            'SELECT id FROM platform_subscriptions WHERE user_id = $1 AND assistant_id = $2',
            [ownerUserId, input.assistantId],
          );
      let subId: string = id;
      if (existing.rows[0]) {
        subId = existing.rows[0].id;
        await pool.query(
          `UPDATE platform_subscriptions
           SET plan_name = COALESCE($2, plan_name),
               status = COALESCE($3, status),
               token_quota_monthly = COALESCE($4, token_quota_monthly),
               expires_at = CASE WHEN $5::boolean THEN $6::timestamptz ELSE expires_at END,
               updated_at = now()
           WHERE id = $1`,
          [
            subId,
            input.planName ?? null,
            input.status ?? 'active',
            input.tokenQuotaMonthly ?? null,
            input.expiresAt !== undefined,
            input.expiresAt ? new Date(input.expiresAt) : null,
          ],
        );
      } else {
        await pool.query(
          `INSERT INTO platform_subscriptions(
             id, tenant_id, user_id, assistant_id, plan_name, status, token_quota_monthly, expires_at, granted_by
           ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [
            id,
            tenantId,
            ownerUserId,
            input.assistantId,
            input.planName ?? 'standard',
            input.status ?? 'active',
            input.tokenQuotaMonthly ?? 500_000,
            input.expiresAt ? new Date(input.expiresAt) : null,
            input.grantedBy ?? null,
          ],
        );
      }
      await syncPgTenantQuotaIfAutomatic(tenantId);
      return (await getSubscriptionById(subId))!;
    },
    async updateSubscription(subscriptionId, patch) {
      const res = await pool.query<{ tenant_id: string | null }>(
        `UPDATE platform_subscriptions
         SET status = COALESCE($2, status),
             token_quota_monthly = COALESCE($3, token_quota_monthly),
             expires_at = CASE WHEN $4::boolean THEN $5::timestamptz ELSE expires_at END,
             plan_name = COALESCE($6, plan_name),
             updated_at = now()
         WHERE id = $1
         RETURNING tenant_id`,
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
      await syncPgTenantQuotaIfAutomatic(res.rows[0].tenant_id);
      return (await getSubscriptionById(subscriptionId))!;
    },
    async listSubscriptionsAdmin() {
      const res = await pool.query(`${subscriptionSelect} ORDER BY s.created_at DESC`);
      return res.rows.map(mapSubscription);
    },
    async listUserSubscriptions(userId, platformBaseUrl) {
      const userRes = await pool.query<{
        tenant_id: string | null;
        seat_role: PlatformSeatRole;
        seat_status: PlatformSeatStatus;
      }>('SELECT tenant_id, seat_role, seat_status FROM platform_users WHERE id = $1', [userId]);
      const user = userRes.rows[0];
      if (!user || user.seat_status === 'revoked') return [];
      const res = await pool.query<{
        id: string;
        tenant_id: string | null;
        tenant_name: string | null;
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
        capabilities: PlatformAssistantCapability[] | null;
        version: number;
        greeting: string;
        quick_actions: PlatformQuickAction[];
        default_panel_title: string | null;
        default_panel_html: string | null;
        mcp_bindings_encrypted: string;
        supports_vision: boolean;
      }>(
        `SELECT s.id, s.tenant_id, t.name AS tenant_name, s.user_id, u.email AS user_email, u.name AS user_name,
                s.assistant_id, a.slug AS assistant_slug, a.name AS assistant_name,
                s.plan_name, s.status, s.token_quota_monthly, s.tokens_used,
                s.expires_at, s.granted_by, s.created_at, s.updated_at,
                a.avatar, a.job, a.capabilities, v.version, v.greeting, v.quick_actions,
                v.default_panel_title, v.default_panel_html, v.mcp_bindings_encrypted,
                r.supports_vision
         FROM platform_subscriptions s
         JOIN platform_users u ON u.id = s.user_id
         LEFT JOIN platform_tenants t ON t.id = s.tenant_id
         JOIN platform_assistants a ON a.id = s.assistant_id
         JOIN platform_assistant_versions v ON v.id = a.current_version_id
         JOIN platform_model_routes r ON r.id = v.model_route_id
         WHERE ($1::uuid IS NOT NULL AND s.tenant_id = $1) OR ($1::uuid IS NULL AND s.user_id = $2)
         ORDER BY s.created_at ASC`,
        [user.tenant_id, userId],
      );
      return res.rows.map((row) => {
        const sub = mapSubscription(row);
        const bindings = decodeBindings(row.mcp_bindings_encrypted);
        const toolsCount = countToolsForRole(bindings, user.seat_role ?? 'member');
        return toSubscribedAssistant(
          sub,
          {
            slug: row.assistant_slug,
            name: row.assistant_name,
            avatar: row.avatar,
            job: row.job,
            capabilities: Array.isArray(row.capabilities) ? row.capabilities : [],
          },
          {
            version: row.version,
            greeting: row.greeting,
            quickActions: row.quick_actions ?? [],
            defaultPanelTitle: row.default_panel_title,
            defaultPanelHtml: row.default_panel_html,
            mcpToolsCount: toolsCount,
            supportsVision: row.supports_vision,
          },
          platformBaseUrl,
        );
      });
    },
    async resolveActiveSubscriptionContext(subscriptionId, userId) {
      const userRes = await pool.query<{
        tenant_id: string | null;
        seat_status: PlatformSeatStatus;
      }>('SELECT tenant_id, seat_status FROM platform_users WHERE id = $1', [userId]);
      const user = userRes.rows[0];
      if (!user || user.seat_status === 'revoked') return null;
      const res = await pool.query<{
        id: string;
        tenant_id: string | null;
        tenant_name: string | null;
        tenant_status: PlatformTenantStatus | null;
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
        r_supports_vision: boolean;
        r_created_at: Date;
      }>(
        `SELECT s.id, s.tenant_id, t.name AS tenant_name, t.status AS tenant_status,
                s.user_id, u.email AS user_email, u.name AS user_name,
                s.assistant_id, a.slug AS assistant_slug, a.name AS assistant_name,
                s.plan_name, s.status, s.token_quota_monthly, s.tokens_used,
                s.expires_at, s.granted_by, s.created_at, s.updated_at,
                v.id AS v_id, v.version AS v_version, v.system_prompt_encrypted AS v_prompt,
                v.skills_encrypted AS v_skills, v.greeting AS v_greeting,
                v.quick_actions AS v_quick_actions, v.default_panel_title AS v_panel_title,
                v.default_panel_html AS v_panel_html, v.mcp_bindings_encrypted AS v_bindings,
                r.id AS r_id, r.name AS r_name, r.provider AS r_provider, r.base_url AS r_base_url,
                r.api_key_encrypted AS r_api_key, r.upstream_model_id AS r_model_id,
                r.supports_vision AS r_supports_vision,
                r.created_at AS r_created_at
         FROM platform_subscriptions s
         JOIN platform_users u ON u.id = s.user_id
         LEFT JOIN platform_tenants t ON t.id = s.tenant_id
         JOIN platform_assistants a ON a.id = s.assistant_id
         JOIN platform_assistant_versions v ON v.id = a.current_version_id
         JOIN platform_model_routes r ON r.id = v.model_route_id
         WHERE s.id = $1
           AND (($2::uuid IS NOT NULL AND s.tenant_id = $2) OR ($2::uuid IS NULL AND s.user_id = $3))`,
        [subscriptionId, user.tenant_id, userId],
      );
      const row = res.rows[0];
      if (!row) return null;
      if (row.tenant_id && row.tenant_status !== 'active') return null;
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
            supportsVision: row.r_supports_vision,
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
      const total = inputTokens + outputTokens;
      let tenantId = input.tenantId ?? null;
      if (!tenantId) {
        const u = await pool.query<{ tenant_id: string | null }>(
          'SELECT tenant_id FROM platform_users WHERE id = $1',
          [input.userId],
        );
        tenantId = u.rows[0]?.tenant_id ?? null;
      }
      await pool.query(
        `INSERT INTO platform_usage_logs(
           id, subscription_id, tenant_id, user_id, assistant_version_id, kind,
           tool_name, input_tokens, output_tokens, status_code
         ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [
          randomUUID(),
          input.subscriptionId,
          tenantId,
          input.userId,
          input.assistantVersionId,
          input.kind,
          input.toolName ?? null,
          inputTokens,
          outputTokens,
          input.statusCode,
        ],
      );
      if (input.kind === 'llm' && total > 0) {
        if (input.subscriptionId) {
          await pool.query(
            `UPDATE platform_subscriptions
             SET tokens_used = tokens_used + $2, updated_at = now()
             WHERE id = $1`,
            [input.subscriptionId, total],
          );
        }
        if (tenantId) {
          await pool.query(
            `UPDATE platform_tenants
             SET tokens_used = tokens_used + $2, updated_at = now()
             WHERE id = $1`,
            [tenantId, total],
          );
        }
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
    async upsertTenantConnector(input) {
      const namespace = input.namespace.trim().toLowerCase();
      const existing = await pool.query<{
        id: string;
        upstream_url: string | null;
        auth_header: string;
        secret_encrypted: string;
      }>(
        `SELECT id, upstream_url, auth_header, secret_encrypted
         FROM platform_tenant_connectors
         WHERE tenant_id = $1 AND assistant_id = $2 AND namespace = $3`,
        [input.tenantId, input.assistantId, namespace],
      );
      const prev = existing.rows[0];
      const nextSecret =
        input.secretToken && input.secretToken.trim().length > 0
          ? sealPlatformSecret(input.secretToken.trim(), secretKey)
          : (prev?.secret_encrypted ?? '');
      const nextUrl =
        input.upstreamUrl === undefined
          ? (prev?.upstream_url ?? null)
          : input.upstreamUrl?.trim() || null;
      const nextHeader = input.authHeader?.trim() || prev?.auth_header || 'Authorization';
      const res = await pool.query<{
        id: string;
        tenant_id: string;
        assistant_id: string;
        namespace: string;
        upstream_url: string | null;
        auth_header: string;
        secret_encrypted: string;
        status: PlatformTenantConnectorStatus;
        last_error: string | null;
        updated_at: Date;
      }>(
        `INSERT INTO platform_tenant_connectors(
           id, tenant_id, assistant_id, namespace, upstream_url, auth_header,
           secret_encrypted, status, last_error, updated_at
         ) VALUES($1,$2,$3,$4,$5,$6,$7,'connected',NULL,now())
         ON CONFLICT (tenant_id, assistant_id, namespace) DO UPDATE SET
           upstream_url = EXCLUDED.upstream_url,
           auth_header = EXCLUDED.auth_header,
           secret_encrypted = EXCLUDED.secret_encrypted,
           status = 'connected',
           last_error = NULL,
           updated_at = now()
         RETURNING *`,
        [
          prev?.id ?? randomUUID(),
          input.tenantId,
          input.assistantId,
          namespace,
          nextUrl,
          nextHeader,
          nextSecret,
        ],
      );
      const row = res.rows[0];
      return {
        id: row.id,
        tenantId: row.tenant_id,
        assistantId: row.assistant_id,
        namespace: row.namespace,
        upstreamUrl: row.upstream_url,
        authHeader: row.auth_header,
        hasSecret: Boolean(row.secret_encrypted),
        status: row.status,
        lastError: row.last_error,
        updatedAt: row.updated_at.toISOString(),
      };
    },
    async listTenantConnectors(tenantId) {
      const res = await pool.query<{
        id: string;
        tenant_id: string;
        assistant_id: string;
        namespace: string;
        upstream_url: string | null;
        auth_header: string;
        secret_encrypted: string;
        status: PlatformTenantConnectorStatus;
        last_error: string | null;
        updated_at: Date;
      }>(`SELECT * FROM platform_tenant_connectors WHERE tenant_id = $1 ORDER BY updated_at DESC`, [
        tenantId,
      ]);
      return res.rows.map((row) => ({
        id: row.id,
        tenantId: row.tenant_id,
        assistantId: row.assistant_id,
        namespace: row.namespace,
        upstreamUrl: row.upstream_url,
        authHeader: row.auth_header,
        hasSecret: Boolean(row.secret_encrypted),
        status: row.status,
        lastError: row.last_error,
        updatedAt: row.updated_at.toISOString(),
      }));
    },
    async deleteTenantConnector(tenantId, assistantId, namespace) {
      await pool.query(
        `DELETE FROM platform_tenant_connectors
         WHERE tenant_id = $1 AND assistant_id = $2 AND namespace = $3`,
        [tenantId, assistantId, namespace.trim().toLowerCase()],
      );
    },
    async resolveTenantConnectorSecret(tenantId, assistantId, namespace) {
      const res = await pool.query<{
        id: string;
        tenant_id: string;
        assistant_id: string;
        namespace: string;
        upstream_url: string | null;
        auth_header: string;
        secret_encrypted: string;
        status: PlatformTenantConnectorStatus;
        last_error: string | null;
        updated_at: Date;
      }>(
        `SELECT * FROM platform_tenant_connectors
         WHERE tenant_id = $1 AND assistant_id = $2 AND namespace = $3`,
        [tenantId, assistantId, namespace.trim().toLowerCase()],
      );
      const row = res.rows[0];
      if (!row) return null;
      return {
        summary: {
          id: row.id,
          tenantId: row.tenant_id,
          assistantId: row.assistant_id,
          namespace: row.namespace,
          upstreamUrl: row.upstream_url,
          authHeader: row.auth_header,
          hasSecret: Boolean(row.secret_encrypted),
          status: row.status,
          lastError: row.last_error,
          updatedAt: row.updated_at.toISOString(),
        },
        secretToken: row.secret_encrypted
          ? openPlatformSecret(row.secret_encrypted, secretKey)
          : '',
      };
    },
    async markTenantConnectorStatus(tenantId, assistantId, namespace, status, lastError) {
      await pool.query(
        `UPDATE platform_tenant_connectors
         SET status = $4, last_error = $5, updated_at = now()
         WHERE tenant_id = $1 AND assistant_id = $2 AND namespace = $3`,
        [tenantId, assistantId, namespace.trim().toLowerCase(), status, lastError ?? null],
      );
    },
    async upsertTenantPolicyProfile(input) {
      const normalizedSuppliers = [
        ...new Set(input.approvedSuppliers.map((item) => item.trim()).filter(Boolean)),
      ];
      const res = await pool.query<{
        tenant_id: string;
        assistant_id: string;
        approval_threshold_cny: string | number;
        enforce_approved_suppliers: boolean;
        approved_suppliers: string[] | null;
        extra_notes: string;
        updated_at: Date;
      }>(
        `INSERT INTO platform_tenant_policies(
           tenant_id, assistant_id, approval_threshold_cny, enforce_approved_suppliers,
           approved_suppliers, extra_notes, updated_at
         ) VALUES($1,$2,$3,$4,$5::jsonb,$6,now())
         ON CONFLICT (tenant_id, assistant_id) DO UPDATE SET
           approval_threshold_cny = EXCLUDED.approval_threshold_cny,
           enforce_approved_suppliers = EXCLUDED.enforce_approved_suppliers,
           approved_suppliers = EXCLUDED.approved_suppliers,
           extra_notes = EXCLUDED.extra_notes,
           updated_at = now()
         RETURNING *`,
        [
          input.tenantId,
          input.assistantId,
          Math.max(0, Number(input.approvalThresholdCny)),
          Boolean(input.enforceApprovedSuppliers),
          JSON.stringify(normalizedSuppliers),
          (input.extraNotes ?? '').trim(),
        ],
      );
      const row = res.rows[0];
      return {
        tenantId: row.tenant_id,
        assistantId: row.assistant_id,
        approvalThresholdCny: Number(row.approval_threshold_cny),
        enforceApprovedSuppliers: row.enforce_approved_suppliers,
        approvedSuppliers: row.approved_suppliers ?? [],
        extraNotes: row.extra_notes,
        updatedAt: row.updated_at.toISOString(),
      };
    },
    async getTenantPolicyProfile(tenantId, assistantId) {
      const res = await pool.query<{
        tenant_id: string;
        assistant_id: string;
        approval_threshold_cny: string | number;
        enforce_approved_suppliers: boolean;
        approved_suppliers: string[] | null;
        extra_notes: string;
        updated_at: Date;
      }>(`SELECT * FROM platform_tenant_policies WHERE tenant_id = $1 AND assistant_id = $2`, [
        tenantId,
        assistantId,
      ]);
      const row = res.rows[0];
      if (!row) return null;
      return {
        tenantId: row.tenant_id,
        assistantId: row.assistant_id,
        approvalThresholdCny: Number(row.approval_threshold_cny),
        enforceApprovedSuppliers: row.enforce_approved_suppliers,
        approvedSuppliers: row.approved_suppliers ?? [],
        extraNotes: row.extra_notes,
        updatedAt: row.updated_at.toISOString(),
      };
    },
    async listTenantPolicyProfiles(tenantId) {
      const res = await pool.query<{
        tenant_id: string;
        assistant_id: string;
        approval_threshold_cny: string | number;
        enforce_approved_suppliers: boolean;
        approved_suppliers: string[] | null;
        extra_notes: string;
        updated_at: Date;
      }>(`SELECT * FROM platform_tenant_policies WHERE tenant_id = $1 ORDER BY updated_at DESC`, [
        tenantId,
      ]);
      return res.rows.map((row) => ({
        tenantId: row.tenant_id,
        assistantId: row.assistant_id,
        approvalThresholdCny: Number(row.approval_threshold_cny),
        enforceApprovedSuppliers: row.enforce_approved_suppliers,
        approvedSuppliers: row.approved_suppliers ?? [],
        extraNotes: row.extra_notes,
        updatedAt: row.updated_at.toISOString(),
      }));
    },
    async upsertTenantInboxItem(input) {
      const roles: PlatformSeatRole[] = input.targetRoles?.length
        ? [...new Set(input.targetRoles)]
        : ['admin', 'approver'];
      const res = await pool.query<{
        id: string;
        tenant_id: string;
        assistant_id: string;
        subscription_id: string | null;
        dedupe_key: string;
        target_roles: PlatformSeatRole[] | null;
        title: string;
        summary: string;
        status: PlatformInboxStatus;
        resolved_by_name: string | null;
        decision: string | null;
        created_at: Date;
        updated_at: Date;
      }>(
        `INSERT INTO platform_tenant_inbox(
           id, tenant_id, assistant_id, subscription_id, dedupe_key, target_roles,
           title, summary, status, acknowledged_seat_ids, created_at, updated_at
         ) VALUES($1,$2,$3,$4,$5,$6::jsonb,$7,$8,'pending','[]'::jsonb,now(),now())
         ON CONFLICT (tenant_id, assistant_id, dedupe_key) DO UPDATE SET
           subscription_id = COALESCE(EXCLUDED.subscription_id, platform_tenant_inbox.subscription_id),
           target_roles = EXCLUDED.target_roles,
           title = EXCLUDED.title,
           summary = EXCLUDED.summary,
           status = 'pending',
           resolved_by_user_id = CASE WHEN platform_tenant_inbox.status = 'resolved' THEN NULL ELSE platform_tenant_inbox.resolved_by_user_id END,
           resolved_by_name = CASE WHEN platform_tenant_inbox.status = 'resolved' THEN NULL ELSE platform_tenant_inbox.resolved_by_name END,
           decision = CASE WHEN platform_tenant_inbox.status = 'resolved' THEN NULL ELSE platform_tenant_inbox.decision END,
           acknowledged_seat_ids = CASE WHEN platform_tenant_inbox.status = 'resolved' THEN '[]'::jsonb ELSE platform_tenant_inbox.acknowledged_seat_ids END,
           updated_at = now()
         RETURNING *`,
        [
          randomUUID(),
          input.tenantId,
          input.assistantId,
          input.subscriptionId ?? null,
          input.dedupeKey.trim(),
          JSON.stringify(roles),
          input.title.trim(),
          input.summary.trim(),
        ],
      );
      const row = res.rows[0];
      return {
        id: row.id,
        tenantId: row.tenant_id,
        assistantId: row.assistant_id,
        subscriptionId: row.subscription_id,
        dedupeKey: row.dedupe_key,
        targetRoles: row.target_roles ?? ['admin', 'approver'],
        title: row.title,
        summary: row.summary,
        status: row.status,
        resolvedByName: row.resolved_by_name,
        decision: row.decision,
        createdAt: row.created_at.toISOString(),
        updatedAt: row.updated_at.toISOString(),
      };
    },
    async resolveTenantInboxItem(input) {
      const res = await pool.query<{
        id: string;
        tenant_id: string;
        assistant_id: string;
        subscription_id: string | null;
        dedupe_key: string;
        target_roles: PlatformSeatRole[] | null;
        title: string;
        summary: string;
        status: PlatformInboxStatus;
        resolved_by_name: string | null;
        decision: string | null;
        created_at: Date;
        updated_at: Date;
      }>(
        `UPDATE platform_tenant_inbox
         SET status = 'resolved',
             resolved_by_user_id = $4,
             resolved_by_name = $5,
             decision = $6,
             updated_at = now()
         WHERE tenant_id = $1 AND assistant_id = $2 AND dedupe_key = $3
         RETURNING *`,
        [
          input.tenantId,
          input.assistantId,
          input.dedupeKey.trim(),
          input.resolvedByUserId,
          input.resolvedByName,
          input.decision,
        ],
      );
      const row = res.rows[0];
      if (!row) return null;
      return {
        id: row.id,
        tenantId: row.tenant_id,
        assistantId: row.assistant_id,
        subscriptionId: row.subscription_id,
        dedupeKey: row.dedupe_key,
        targetRoles: row.target_roles ?? ['admin', 'approver'],
        title: row.title,
        summary: row.summary,
        status: row.status,
        resolvedByName: row.resolved_by_name,
        decision: row.decision,
        createdAt: row.created_at.toISOString(),
        updatedAt: row.updated_at.toISOString(),
      };
    },
    async countSeatUnacknowledgedInbox(userId) {
      const userRes = await pool.query<{
        tenant_id: string | null;
        seat_role: PlatformSeatRole;
        seat_status: PlatformSeatStatus;
      }>('SELECT tenant_id, seat_role, seat_status FROM platform_users WHERE id = $1', [userId]);
      const user = userRes.rows[0];
      if (!user || !user.tenant_id || user.seat_status === 'revoked') return 0;
      const res = await pool.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM platform_tenant_inbox
         WHERE tenant_id = $1 AND status = 'pending'
           AND target_roles ? $2
           AND NOT (acknowledged_seat_ids ? $3)`,
        [user.tenant_id, user.seat_role ?? 'member', userId],
      );
      return res.rows[0]?.n ?? 0;
    },
    async listSeatPendingInbox(userId) {
      const userRes = await pool.query<{
        tenant_id: string | null;
        seat_role: PlatformSeatRole;
        seat_status: PlatformSeatStatus;
      }>('SELECT tenant_id, seat_role, seat_status FROM platform_users WHERE id = $1', [userId]);
      const user = userRes.rows[0];
      if (!user || !user.tenant_id || user.seat_status === 'revoked') {
        return { unacknowledgedItems: [], allPendingItems: [] };
      }
      const res = await pool.query<{
        id: string;
        tenant_id: string;
        assistant_id: string;
        subscription_id: string | null;
        dedupe_key: string;
        target_roles: PlatformSeatRole[] | null;
        title: string;
        summary: string;
        status: PlatformInboxStatus;
        resolved_by_name: string | null;
        decision: string | null;
        acknowledged_seat_ids: string[] | null;
        created_at: Date;
        updated_at: Date;
      }>(
        `SELECT * FROM platform_tenant_inbox
         WHERE tenant_id = $1 AND status = 'pending' AND target_roles ? $2
         ORDER BY created_at ASC`,
        [user.tenant_id, user.seat_role ?? 'member'],
      );
      const mapItem = (row: (typeof res.rows)[number]): PlatformInboxItem => ({
        id: row.id,
        tenantId: row.tenant_id,
        assistantId: row.assistant_id,
        subscriptionId: row.subscription_id,
        dedupeKey: row.dedupe_key,
        targetRoles: row.target_roles ?? ['admin', 'approver'],
        title: row.title,
        summary: row.summary,
        status: row.status,
        resolvedByName: row.resolved_by_name,
        decision: row.decision,
        createdAt: row.created_at.toISOString(),
        updatedAt: row.updated_at.toISOString(),
      });
      return {
        unacknowledgedItems: res.rows
          .filter((row) => !(row.acknowledged_seat_ids ?? []).includes(userId))
          .map(mapItem),
        allPendingItems: res.rows.map(mapItem),
      };
    },
    async ackSeatInboxItems(userId, itemIds) {
      if (!itemIds.length) return;
      const userRes = await pool.query<{ tenant_id: string | null }>(
        'SELECT tenant_id FROM platform_users WHERE id = $1',
        [userId],
      );
      const tenantId = userRes.rows[0]?.tenant_id;
      if (!tenantId) return;
      await pool.query(
        `UPDATE platform_tenant_inbox
         SET acknowledged_seat_ids = CASE
           WHEN acknowledged_seat_ids ? $2 THEN acknowledged_seat_ids
           ELSE acknowledged_seat_ids || jsonb_build_array($2::text)
         END
         WHERE tenant_id = $1 AND id = ANY($3::uuid[])`,
        [tenantId, userId, itemIds],
      );
    },
    async recordOutcome(input) {
      const id = randomUUID();
      const res = await pool.query<{
        id: string;
        tenant_id: string;
        subscription_id: string | null;
        assistant_id: string;
        seat_id: string;
        kind: PlatformOutcomeKind;
        reference_no: string | null;
        summary: string;
        created_at: Date;
      }>(
        `INSERT INTO platform_outcome_ledger(
           id, tenant_id, subscription_id, assistant_id, seat_id, kind, reference_no, summary
         ) VALUES($1,$2,$3,$4,$5,$6,$7,$8)
         RETURNING *`,
        [
          id,
          input.tenantId,
          input.subscriptionId ?? null,
          input.assistantId,
          input.seatId,
          input.kind,
          input.referenceNo ?? null,
          input.summary.trim(),
        ],
      );
      const row = res.rows[0];
      return {
        id: row.id,
        tenantId: row.tenant_id,
        subscriptionId: row.subscription_id,
        assistantId: row.assistant_id,
        seatId: row.seat_id,
        kind: row.kind,
        referenceNo: row.reference_no,
        summary: row.summary,
        createdAt: row.created_at.toISOString(),
      };
    },
    async summarizeOutcomes(tenantId) {
      const res = await pool.query<{
        orders_created: number;
        orders_approved: number;
        orders_rejected: number;
        compliance_blocked: number;
        report_exported: number;
        active_seats: number;
        total_outcomes: number;
      }>(
        `SELECT
           count(*) FILTER (WHERE kind = 'order_created')::int AS orders_created,
           count(*) FILTER (WHERE kind = 'order_approved')::int AS orders_approved,
           count(*) FILTER (WHERE kind = 'order_rejected')::int AS orders_rejected,
           count(*) FILTER (WHERE kind = 'compliance_blocked')::int AS compliance_blocked,
           count(*) FILTER (WHERE kind = 'report_exported')::int AS report_exported,
           count(DISTINCT seat_id)::int AS active_seats,
           count(*)::int AS total_outcomes
         FROM platform_outcome_ledger
         WHERE ($1::uuid IS NULL OR tenant_id = $1)`,
        [tenantId ?? null],
      );
      const row = res.rows[0];
      if (!row) return emptyOutcomeSummary();
      return {
        ordersCreated: row.orders_created,
        ordersApproved: row.orders_approved,
        ordersRejected: row.orders_rejected,
        complianceIntercepted: row.compliance_blocked,
        exportsGenerated: row.report_exported,
        activeSeats: row.active_seats,
        totalOutcomes: row.total_outcomes,
      };
    },
    async listOutcomes(options = {}) {
      const limit = Math.max(1, Math.min(options.limit ?? 50, 500));
      const res = await pool.query<{
        id: string;
        tenant_id: string;
        subscription_id: string | null;
        assistant_id: string;
        seat_id: string;
        kind: PlatformOutcomeKind;
        reference_no: string | null;
        summary: string;
        created_at: Date;
      }>(
        `SELECT * FROM platform_outcome_ledger
         WHERE ($1::uuid IS NULL OR tenant_id = $1)
         ORDER BY created_at DESC
         LIMIT $2`,
        [options.tenantId ?? null, limit],
      );
      return res.rows.map((row) => ({
        id: row.id,
        tenantId: row.tenant_id,
        subscriptionId: row.subscription_id,
        assistantId: row.assistant_id,
        seatId: row.seat_id,
        kind: row.kind,
        referenceNo: row.reference_no,
        summary: row.summary,
        createdAt: row.created_at.toISOString(),
      }));
    },
  };
}
