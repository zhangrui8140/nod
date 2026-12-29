import { z } from 'zod';

export const platformQuickActionSchema = z
  .object({
    id: z.string().trim().min(1).max(64),
    label: z.string().trim().min(1).max(60),
    prompt: z.string().trim().min(1).max(1000),
  })
  .strict();

export type PlatformQuickAction = z.infer<typeof platformQuickActionSchema>;

export const platformSubscriptionStatusSchema = z.enum(['active', 'suspended', 'expired']);

export type PlatformSubscriptionStatus = z.infer<typeof platformSubscriptionStatusSchema>;

export const platformUserRoleSchema = z.enum(['admin', 'customer']);

export type PlatformUserRole = z.infer<typeof platformUserRoleSchema>;

export const platformSeatRoleSchema = z.enum(['admin', 'approver', 'member']);

export type PlatformSeatRole = z.infer<typeof platformSeatRoleSchema>;

export const platformSeatStatusSchema = z.enum(['active', 'revoked']);

export type PlatformSeatStatus = z.infer<typeof platformSeatStatusSchema>;

export const platformTenantStatusSchema = z.enum(['active', 'suspended']);

export type PlatformTenantStatus = z.infer<typeof platformTenantStatusSchema>;

export const platformActivationCodeKindSchema = z.enum(['new_tenant', 'join_tenant']);

export type PlatformActivationCodeKind = z.infer<typeof platformActivationCodeKindSchema>;

export const platformAssistantCapabilitySchema = z.enum([
  'local_files',
  'office_docs',
  'computer_use',
  'chrome_browser',
  'cloud_mcp',
]);

export type PlatformAssistantCapability = z.infer<typeof platformAssistantCapabilitySchema>;

export const platformConnectorModeSchema = z.enum(['builtin_fallback', 'tenant_required']);

export type PlatformConnectorMode = z.infer<typeof platformConnectorModeSchema>;

export const platformTenantConnectorStatusSchema = z.enum(['connected', 'auth_required']);

export type PlatformTenantConnectorStatus = z.infer<typeof platformTenantConnectorStatusSchema>;

export const platformTenantConnectorSummarySchema = z
  .object({
    id: z.uuid(),
    tenantId: z.uuid(),
    assistantId: z.uuid(),
    namespace: z.string().min(1).max(40),
    upstreamUrl: z.string().max(2000).nullable(),
    authHeader: z.string().min(1).max(80),
    hasSecret: z.boolean(),
    status: platformTenantConnectorStatusSchema,
    lastError: z.string().max(500).nullable(),
    updatedAt: z.string(),
  })
  .strict();

export type PlatformTenantConnectorSummary = z.infer<typeof platformTenantConnectorSummarySchema>;

export const platformTenantPolicyProfileSchema = z
  .object({
    tenantId: z.uuid(),
    assistantId: z.uuid(),
    approvalThresholdCny: z.number().nonnegative().max(100_000_000),
    enforceApprovedSuppliers: z.boolean(),
    approvedSuppliers: z.array(z.string().trim().min(1).max(120)).max(100),
    extraNotes: z.string().max(1000),
    updatedAt: z.string(),
  })
  .strict();

export type PlatformTenantPolicyProfile = z.infer<typeof platformTenantPolicyProfileSchema>;

export const platformInboxStatusSchema = z.enum(['pending', 'resolved']);

export type PlatformInboxStatus = z.infer<typeof platformInboxStatusSchema>;

export const platformInboxItemSchema = z
  .object({
    id: z.uuid(),
    tenantId: z.uuid(),
    assistantId: z.uuid(),
    subscriptionId: z.uuid().nullable(),
    dedupeKey: z.string().min(1).max(120),
    targetRoles: z.array(platformSeatRoleSchema).min(1),
    title: z.string().min(1).max(200),
    summary: z.string().max(1000),
    status: platformInboxStatusSchema,
    resolvedByName: z.string().max(120).nullable(),
    decision: z.string().max(40).nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .strict();

export type PlatformInboxItem = z.infer<typeof platformInboxItemSchema>;

export const platformInboxFeedResponseSchema = z
  .object({
    unacknowledgedItems: z.array(platformInboxItemSchema),
    allPendingItems: z.array(platformInboxItemSchema),
  })
  .strict();

export type PlatformInboxFeedResponse = z.infer<typeof platformInboxFeedResponseSchema>;

export const platformOutcomeKindSchema = z.enum([
  'order_created',
  'order_approved',
  'order_rejected',
  'compliance_blocked',
  'report_exported',
]);

export type PlatformOutcomeKind = z.infer<typeof platformOutcomeKindSchema>;

export const platformOutcomeEventSchema = z
  .object({
    id: z.uuid(),
    tenantId: z.uuid(),
    subscriptionId: z.uuid().nullable(),
    assistantId: z.uuid(),
    seatId: z.uuid(),
    kind: platformOutcomeKindSchema,
    referenceNo: z.string().max(80).nullable(),
    summary: z.string().max(500),
    createdAt: z.string(),
  })
  .strict();

export type PlatformOutcomeEvent = z.infer<typeof platformOutcomeEventSchema>;

export const platformOutcomeSummarySchema = z
  .object({
    ordersCreated: z.number().int().nonnegative(),
    ordersApproved: z.number().int().nonnegative(),
    ordersRejected: z.number().int().nonnegative(),
    complianceIntercepted: z.number().int().nonnegative(),
    exportsGenerated: z.number().int().nonnegative(),
    activeSeats: z.number().int().nonnegative(),
    totalOutcomes: z.number().int().nonnegative(),
  })
  .strict();

export type PlatformOutcomeSummary = z.infer<typeof platformOutcomeSummarySchema>;

export const platformOutcomesResponseSchema = z
  .object({
    summary: platformOutcomeSummarySchema,
    events: z.array(platformOutcomeEventSchema),
  })
  .strict();

export type PlatformOutcomesResponse = z.infer<typeof platformOutcomesResponseSchema>;

export const platformClientOutcomesStateSchema = z
  .object({
    connected: z.boolean(),
    summary: platformOutcomeSummarySchema.nullable(),
    events: z.array(platformOutcomeEventSchema),
  })
  .strict();

export type PlatformClientOutcomesState = z.infer<typeof platformClientOutcomesStateSchema>;

export const platformQuotaPoolSummarySchema = z
  .object({
    tokenQuotaMonthly: z.number().int().nonnegative(),
    tokensUsed: z.number().int().nonnegative(),
    graceLimitTokens: z.number().int().nonnegative(),
    warning80: z.boolean(),
  })
  .strict();

export type PlatformQuotaPoolSummary = z.infer<typeof platformQuotaPoolSummarySchema>;

export const platformUserSummarySchema = z
  .object({
    id: z.uuid(),
    email: z.string().min(1).max(320),
    name: z.string().min(1).max(120),
    role: platformUserRoleSchema,
    tenantId: z.uuid().nullable().optional(),
    tenantName: z.string().max(160).nullable().optional(),
    seatRole: platformSeatRoleSchema.optional(),
    seatStatus: platformSeatStatusSchema.optional(),
  })
  .strict();

export type PlatformUserSummary = z.infer<typeof platformUserSummarySchema>;

export const platformAssistantCatalogItemSchema = z
  .object({
    id: z.uuid(),
    slug: z.string().min(1).max(80),
    name: z.string().min(1).max(80),
    avatar: z.string().max(200),
    category: z.string().min(1).max(60),
    job: z.string().max(300),
    summary: z.string().max(2000),
    version: z.number().int().positive(),
    quickActions: z.array(platformQuickActionSchema),
    hasWorkspacePanel: z.boolean(),
    capabilities: z.array(platformAssistantCapabilitySchema).default([]),
  })
  .strict();

export type PlatformAssistantCatalogItem = z.infer<typeof platformAssistantCatalogItemSchema>;

export const platformStoreAssistantItemSchema = platformAssistantCatalogItemSchema
  .extend({
    subscribed: z.boolean(),
    subscriptionId: z.uuid().nullable(),
    subscriptionStatus: platformSubscriptionStatusSchema.nullable(),
  })
  .strict();

export type PlatformStoreAssistantItem = z.infer<typeof platformStoreAssistantItemSchema>;

export const platformStoreFeedResponseSchema = z
  .object({
    assistants: z.array(platformStoreAssistantItemSchema),
  })
  .strict();

export type PlatformStoreFeedResponse = z.infer<typeof platformStoreFeedResponseSchema>;

export const platformClientStoreAssistantItemSchema = platformStoreAssistantItemSchema
  .extend({
    localBotId: z.uuid().nullable().optional(),
  })
  .strict();

export type PlatformClientStoreAssistantItem = z.infer<
  typeof platformClientStoreAssistantItemSchema
>;

export const platformClientStoreResponseSchema = z
  .object({
    connected: z.boolean(),
    assistants: z.array(platformClientStoreAssistantItemSchema),
  })
  .strict();

export type PlatformClientStoreResponse = z.infer<typeof platformClientStoreResponseSchema>;

export const platformSubscribedAssistantSchema = z
  .object({
    subscriptionId: z.uuid(),
    assistantId: z.uuid(),
    slug: z.string().min(1).max(80),
    name: z.string().min(1).max(80),
    avatar: z.string().max(200),
    job: z.string().max(300),
    greeting: z.string().min(1).max(2000),
    version: z.number().int().positive(),
    status: platformSubscriptionStatusSchema,
    expiresAt: z.string().nullable(),
    modelId: z.string().min(1).max(200),
    supportsVision: z.boolean().optional(),
    mcpEndpoint: z.string().min(1).max(2000),
    mcpToolsCount: z.number().int().nonnegative(),
    quickActions: z.array(platformQuickActionSchema),
    capabilities: z.array(platformAssistantCapabilitySchema).default([]),
    defaultPanelTitle: z.string().max(160).optional(),
    defaultPanelHtml: z.string().max(200_000).optional(),
  })
  .strict();

export type PlatformSubscribedAssistant = z.infer<typeof platformSubscribedAssistantSchema>;

export const platformSyncResponseSchema = z
  .object({
    user: platformUserSummarySchema,
    gatewayBaseUrl: z.string().min(1).max(2000),
    coordinatorModelId: z.string().min(1).max(200),
    coordinatorSupportsVision: z.boolean().optional(),
    quotaPool: platformQuotaPoolSummarySchema.nullable().optional(),
    subscriptions: z.array(platformSubscribedAssistantSchema),
  })
  .strict();

export type PlatformSyncResponse = z.infer<typeof platformSyncResponseSchema>;

export const platformHeartbeatResponseSchema = z
  .object({
    seatId: z.uuid(),
    tenantId: z.uuid().nullable(),
    seatStatus: platformSeatStatusSchema,
    tenantStatus: platformTenantStatusSchema.nullable(),
    quotaPool: platformQuotaPoolSummarySchema.nullable(),
    pendingInboxCount: z.number().int().nonnegative().optional(),
    versions: z.array(
      z
        .object({
          subscriptionId: z.uuid(),
          version: z.number().int().positive(),
          status: platformSubscriptionStatusSchema,
        })
        .strict(),
    ),
  })
  .strict();

export type PlatformHeartbeatResponse = z.infer<typeof platformHeartbeatResponseSchema>;

export const platformLoginResponseSchema = z
  .object({
    token: z.string().min(16).max(512),
    expiresAt: z.string(),
    sync: platformSyncResponseSchema,
  })
  .strict();

export type PlatformLoginResponse = z.infer<typeof platformLoginResponseSchema>;

export const platformAccountStateSchema = z
  .object({
    connected: z.boolean(),
    platformUrl: z.string().nullable(),
    user: platformUserSummarySchema.nullable(),
    tenantId: z.uuid().nullable().optional(),
    tenantName: z.string().nullable().optional(),
    seatRole: platformSeatRoleSchema.nullable().optional(),
    quotaPool: platformQuotaPoolSummarySchema.nullable().optional(),
    syncedAt: z.string().nullable(),
    subscriptionCount: z.number().int().nonnegative(),
  })
  .strict();

export type PlatformAccountState = z.infer<typeof platformAccountStateSchema>;

export const panelActionSchema = z
  .object({
    type: z.literal('nod:panel-action'),
    action: z.string().trim().min(1).max(80),
    title: z.string().trim().min(1).max(160),
    mode: z.enum(['query', 'submit']),
    params: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();

export { formatPanelActionMessage, type PanelAction } from './panel-action.ts';
