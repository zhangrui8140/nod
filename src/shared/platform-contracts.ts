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

export const platformUserSummarySchema = z
  .object({
    id: z.uuid(),
    email: z.string().min(1).max(320),
    name: z.string().min(1).max(120),
    role: platformUserRoleSchema,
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
  })
  .strict();

export type PlatformAssistantCatalogItem = z.infer<typeof platformAssistantCatalogItemSchema>;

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
    mcpEndpoint: z.string().min(1).max(2000),
    mcpToolsCount: z.number().int().nonnegative(),
    quickActions: z.array(platformQuickActionSchema),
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
    subscriptions: z.array(platformSubscribedAssistantSchema),
  })
  .strict();

export type PlatformSyncResponse = z.infer<typeof platformSyncResponseSchema>;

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
