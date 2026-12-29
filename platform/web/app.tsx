import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type {
  PlatformActivationCodeKind,
  PlatformAssistantCapability,
  PlatformAssistantCatalogItem,
  PlatformLoginResponse,
  PlatformOutcomeEvent,
  PlatformOutcomeSummary,
  PlatformQuotaPoolSummary,
  PlatformSeatRole,
  PlatformSeatStatus,
  PlatformSubscriptionStatus,
  PlatformTenantConnectorSummary,
  PlatformTenantPolicyProfile,
  PlatformTenantStatus,
  PlatformUserSummary,
} from '../../src/shared/platform-contracts.ts';

interface SubscriptionAdminRow {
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
}

interface RouteRow {
  id: string;
  name: string;
  provider: 'openai-compatible' | 'built-in-demo';
  baseUrl: string;
  upstreamModelId: string;
  supportsVision: boolean;
}

interface TenantRow {
  id: string;
  name: string;
  status: PlatformTenantStatus;
  seatLimit: number;
  tokenQuotaMonthly: number;
  quotaCustomized: boolean;
  tokensUsed: number;
}

interface ActivationCodeRow {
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
}

const seatRoleLabels: Record<PlatformSeatRole, string> = {
  admin: '管理员',
  approver: '审批人',
  member: '成员',
};

const capabilityLabels: Record<PlatformAssistantCapability, string> = {
  local_files: '本地文件',
  office_docs: 'Office 文档',
  computer_use: '桌面软件操控',
  chrome_browser: 'Chrome 浏览器',
  cloud_mcp: '云端业务 MCP',
};

const allCapabilities: PlatformAssistantCapability[] = [
  'local_files',
  'office_docs',
  'computer_use',
  'chrome_browser',
  'cloud_mcp',
];

interface AssistantAdminRow {
  id: string;
  slug: string;
  name: string;
  avatar: string;
  category: string;
  job: string;
  summary: string;
  capabilities: PlatformAssistantCapability[];
  status: 'draft' | 'published' | 'archived';
  currentVersion: {
    id: string;
    version: number;
    systemPrompt: string;
    skills: Array<{ name: string; description: string; body: string }>;
    modelRouteId: string;
    greeting: string;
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
  } | null;
}

interface UsageLogRow {
  id: string;
  subscriptionId: string | null;
  kind: 'llm' | 'mcp';
  toolName: string | null;
  inputTokens: number;
  outputTokens: number;
  statusCode: number;
  createdAt: string;
}

const tokenStorageKey = 'nod.platform.sessionToken';

async function apiRequest<T>(path: string, token: string | null, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      ...(init?.body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...init?.headers,
    },
  });
  const data = (await response.json().catch(() => ({}))) as { error?: string } & T;
  if (!response.ok) {
    throw new Error(data.error || `请求失败 (${response.status})`);
  }
  return data;
}

function statusTag(status: PlatformSubscriptionStatus) {
  if (status === 'active') return <span className="badge ok">生效中</span>;
  if (status === 'suspended') return <span className="badge warn">已暂停</span>;
  return <span className="badge err">已到期</span>;
}

export function App() {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(tokenStorageKey));
  const [user, setUser] = useState<PlatformUserSummary | null>(null);
  const [tab, setTab] = useState<
    'store' | 'mine' | 'admin-assistants' | 'admin-subs' | 'admin-routes'
  >('store');
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [authMode, setAuthMode] = useState<'login' | 'register' | 'redeem'>('login');
  const [email, setEmail] = useState('admin@nod-platform.local');
  const [password, setPassword] = useState('Admin123456!');
  const [displayName, setDisplayName] = useState('');
  const [redeemCode, setRedeemCode] = useState('');
  const [redeemTenantName, setRedeemTenantName] = useState('');
  const [catalog, setCatalog] = useState<PlatformAssistantCatalogItem[]>([]);
  const [mySubs, setMySubs] = useState<SubscriptionAdminRow[]>([]);
  const [myOutcomes, setMyOutcomes] = useState<{
    summary: PlatformOutcomeSummary;
    events: PlatformOutcomeEvent[];
  } | null>(null);
  const [adminOutcomes, setAdminOutcomes] = useState<{
    summary: PlatformOutcomeSummary;
    events: PlatformOutcomeEvent[];
  } | null>(null);
  const [tenantOverview, setTenantOverview] = useState<{
    tenant: TenantRow | null;
    quotaPool: PlatformQuotaPoolSummary | null;
    seats: PlatformUserSummary[];
    activationCodes: ActivationCodeRow[];
    connectors: PlatformTenantConnectorSummary[];
    policies: PlatformTenantPolicyProfile[];
    outcomeSummary: PlatformOutcomeSummary | null;
  } | null>(null);
  const [policyForm, setPolicyForm] = useState({
    assistantId: '',
    approvalThresholdCny: 50000,
    enforceApprovedSuppliers: false,
    approvedSuppliersText: '',
    extraNotes: '',
  });
  const [connectorForm, setConnectorForm] = useState({
    assistantId: '',
    namespace: 'procurement',
    upstreamUrl: '',
    authHeader: 'Authorization',
    secretToken: '',
  });
  const [inviteForm, setInviteForm] = useState({
    seatRole: 'member' as PlatformSeatRole,
    maxRedemptions: 1,
  });
  const [routes, setRoutes] = useState<RouteRow[]>([]);
  const [assistants, setAssistants] = useState<AssistantAdminRow[]>([]);
  const [users, setUsers] = useState<PlatformUserSummary[]>([]);
  const [tenants, setTenants] = useState<TenantRow[]>([]);
  const [activationCodes, setActivationCodes] = useState<ActivationCodeRow[]>([]);
  const [allSubs, setAllSubs] = useState<SubscriptionAdminRow[]>([]);
  const [usageLogs, setUsageLogs] = useState<UsageLogRow[]>([]);

  const [newRoute, setNewRoute] = useState({
    name: '',
    provider: 'openai-compatible' as 'openai-compatible' | 'built-in-demo',
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    upstreamModelId: 'gpt-4o-mini',
    supportsVision: false,
  });
  const [codeForm, setCodeForm] = useState({
    code: '',
    tenantNameHint: '',
    assistantId: '',
    seatLimit: 5,
    tokenQuotaMonthly: 1000000,
    maxRedemptions: 1,
  });
  const [newAssistant, setNewAssistant] = useState({
    slug: '',
    name: '',
    avatar: '🤖',
    category: '通用办公',
    job: '',
    summary: '',
    capabilities: ['local_files'] as PlatformAssistantCapability[],
  });
  const [versionForm, setVersionForm] = useState({
    assistantId: '',
    modelRouteId: '',
    greeting: '',
    systemPrompt: '',
    skillName: '',
    skillDescription: '',
    skillBody: '',
    mcpNamespace: '',
    mcpUrl: '',
    mcpSecret: '',
    mcpAllowedTools: '',
    defaultPanelTitle: '',
    defaultPanelHtml: '',
  });
  const [newCustomer, setNewCustomer] = useState({ name: '', email: '', password: '' });
  const [grantForm, setGrantForm] = useState({
    userId: '',
    assistantId: '',
    planName: 'standard',
    tokenQuotaMonthly: 500000,
  });

  const loadCatalog = useCallback(async () => {
    const res = await apiRequest<{ assistants: PlatformAssistantCatalogItem[] }>(
      '/api/v1/store/assistants',
      null,
    );
    setCatalog(res.assistants);
  }, []);

  const loadAuthed = useCallback(async (activeToken: string) => {
    const me = await apiRequest<{ user: PlatformUserSummary }>('/api/v1/auth/me', activeToken);
    setUser(me.user);
    const [mine, outcomesRes] = await Promise.all([
      apiRequest<{ subscriptions: SubscriptionAdminRow[] }>(
        '/api/v1/me/subscription-details',
        activeToken,
      ),
      apiRequest<{ summary: PlatformOutcomeSummary; events: PlatformOutcomeEvent[] }>(
        '/api/v1/me/outcomes',
        activeToken,
      ).catch(() => null),
    ]);
    setMySubs(mine.subscriptions);
    setMyOutcomes(outcomesRes);
    const defaultAssistantId = mine.subscriptions[0]?.assistantId || '';
    if (me.user.tenantId && me.user.seatRole === 'admin') {
      const overview = await apiRequest<{
        tenant: TenantRow | null;
        quotaPool: PlatformQuotaPoolSummary | null;
        seats: PlatformUserSummary[];
        activationCodes: ActivationCodeRow[];
        connectors: PlatformTenantConnectorSummary[];
        policies: PlatformTenantPolicyProfile[];
        outcomeSummary: PlatformOutcomeSummary | null;
      }>('/api/v1/tenant/overview', activeToken).catch(() => null);
      setTenantOverview(overview);
      const firstPolicy = overview?.policies[0];
      setPolicyForm((prev) => ({
        assistantId: firstPolicy?.assistantId || prev.assistantId || defaultAssistantId,
        approvalThresholdCny: firstPolicy?.approvalThresholdCny ?? prev.approvalThresholdCny,
        enforceApprovedSuppliers:
          firstPolicy?.enforceApprovedSuppliers ?? prev.enforceApprovedSuppliers,
        approvedSuppliersText: firstPolicy
          ? firstPolicy.approvedSuppliers.join(', ')
          : prev.approvedSuppliersText,
        extraNotes: firstPolicy?.extraNotes ?? prev.extraNotes,
      }));
      setConnectorForm((prev) => ({
        ...prev,
        assistantId: prev.assistantId || defaultAssistantId,
      }));
    } else {
      setTenantOverview(null);
    }
    if (me.user.role === 'admin') {
      const [r, a, u, s, l, t, c, ao] = await Promise.all([
        apiRequest<{ routes: RouteRow[] }>('/api/v1/admin/model-routes', activeToken),
        apiRequest<{ assistants: AssistantAdminRow[] }>('/api/v1/admin/assistants', activeToken),
        apiRequest<{ users: PlatformUserSummary[] }>('/api/v1/admin/users', activeToken),
        apiRequest<{ subscriptions: SubscriptionAdminRow[] }>(
          '/api/v1/admin/subscriptions',
          activeToken,
        ),
        apiRequest<{ logs: UsageLogRow[] }>('/api/v1/admin/usage', activeToken),
        apiRequest<{ tenants: TenantRow[] }>('/api/v1/admin/tenants', activeToken),
        apiRequest<{ activationCodes: ActivationCodeRow[] }>(
          '/api/v1/admin/activation-codes',
          activeToken,
        ),
        apiRequest<{ summary: PlatformOutcomeSummary; events: PlatformOutcomeEvent[] }>(
          '/api/v1/admin/outcomes',
          activeToken,
        ).catch(() => null),
      ]);
      setRoutes(r.routes);
      setAssistants(a.assistants);
      setUsers(u.users);
      setAllSubs(s.subscriptions);
      setUsageLogs(l.logs);
      setTenants(t.tenants);
      setActivationCodes(c.activationCodes);
      setAdminOutcomes(ao);
      setVersionForm((prev) => ({
        ...prev,
        assistantId: prev.assistantId || a.assistants[0]?.id || '',
        modelRouteId: prev.modelRouteId || r.routes[0]?.id || '',
      }));
      setGrantForm((prev) => ({
        ...prev,
        userId: prev.userId || u.users.find((item) => item.role === 'customer')?.id || '',
        assistantId: prev.assistantId || a.assistants[0]?.id || '',
      }));
      setCodeForm((prev) => ({
        ...prev,
        assistantId: prev.assistantId || a.assistants[0]?.id || '',
      }));
    }
  }, []);

  useEffect(() => {
    void loadCatalog().catch(() => {});
  }, [loadCatalog]);

  useEffect(() => {
    if (!token) {
      setUser(null);
      return;
    }
    void loadAuthed(token).catch(() => {
      localStorage.removeItem(tokenStorageKey);
      setToken(null);
      setUser(null);
    });
  }, [token, loadAuthed]);

  async function handleAuth(event: FormEvent) {
    event.preventDefault();
    setNotice(null);
    try {
      const endpoint =
        authMode === 'login'
          ? '/api/v1/auth/login'
          : authMode === 'redeem'
            ? '/api/v1/auth/redeem'
            : '/api/v1/auth/register';
      const body =
        authMode === 'login'
          ? { email, password, clientType: 'web' }
          : authMode === 'redeem'
            ? {
                code: redeemCode.trim(),
                email,
                password,
                name: displayName,
                ...(redeemTenantName.trim() ? { tenantName: redeemTenantName.trim() } : {}),
                clientType: 'web',
              }
            : { email, password, name: displayName };
      const res = await apiRequest<PlatformLoginResponse>(endpoint, null, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      localStorage.setItem(tokenStorageKey, res.token);
      setToken(res.token);
      setNotice({ kind: 'ok', text: `欢迎回来，${res.sync.user.name}` });
    } catch (error) {
      setNotice({ kind: 'err', text: error instanceof Error ? error.message : String(error) });
    }
  }

  async function handleLogout() {
    if (token) {
      await apiRequest('/api/v1/auth/logout', token, { method: 'POST' }).catch(() => {});
    }
    localStorage.removeItem(tokenStorageKey);
    setToken(null);
    setUser(null);
    setTab('store');
  }

  async function handleCreateRoute(event: FormEvent) {
    event.preventDefault();
    if (!token) return;
    setNotice(null);
    try {
      await apiRequest('/api/v1/admin/model-routes', token, {
        method: 'POST',
        body: JSON.stringify(newRoute),
      });
      setNewRoute({
        name: '',
        provider: 'openai-compatible',
        baseUrl: 'https://api.openai.com/v1',
        apiKey: '',
        upstreamModelId: 'gpt-4o-mini',
        supportsVision: false,
      });
      await loadAuthed(token);
      setNotice({ kind: 'ok', text: '上游模型渠道已添加（API Key 已加密存储）。' });
    } catch (error) {
      setNotice({ kind: 'err', text: error instanceof Error ? error.message : String(error) });
    }
  }

  async function handleCreateAssistant(event: FormEvent) {
    event.preventDefault();
    if (!token) return;
    setNotice(null);
    try {
      await apiRequest('/api/v1/admin/assistants', token, {
        method: 'POST',
        body: JSON.stringify(newAssistant),
      });
      setNewAssistant({
        slug: '',
        name: '',
        avatar: '🤖',
        category: '通用办公',
        job: '',
        summary: '',
        capabilities: ['local_files'],
      });
      await Promise.all([loadAuthed(token), loadCatalog()]);
      setNotice({ kind: 'ok', text: '助手草稿已创建，请在下方发布版本后上架。' });
    } catch (error) {
      setNotice({ kind: 'err', text: error instanceof Error ? error.message : String(error) });
    }
  }

  async function handlePublishVersion(event: FormEvent) {
    event.preventDefault();
    if (!token || !versionForm.assistantId) return;
    setNotice(null);
    try {
      const skills =
        versionForm.skillName.trim() && versionForm.skillBody.trim()
          ? [
              {
                name: versionForm.skillName.trim(),
                description: versionForm.skillDescription.trim() || versionForm.skillName.trim(),
                body: versionForm.skillBody.trim(),
              },
            ]
          : [];
      const mcpBindings =
        versionForm.mcpNamespace.trim() && versionForm.mcpUrl.trim()
          ? [
              {
                namespace: versionForm.mcpNamespace.trim(),
                upstreamUrl: versionForm.mcpUrl.trim(),
                authHeader: 'Authorization',
                secretToken: versionForm.mcpSecret.trim() || undefined,
                allowedTools: versionForm.mcpAllowedTools
                  .split(',')
                  .map((item) => item.trim())
                  .filter(Boolean),
              },
            ]
          : [];
      await apiRequest(`/api/v1/admin/assistants/${versionForm.assistantId}/versions`, token, {
        method: 'POST',
        body: JSON.stringify({
          modelRouteId: versionForm.modelRouteId,
          greeting: versionForm.greeting,
          systemPrompt: versionForm.systemPrompt,
          skills,
          mcpBindings,
          defaultPanelTitle: versionForm.defaultPanelTitle.trim() || null,
          defaultPanelHtml: versionForm.defaultPanelHtml.trim() || null,
        }),
      });
      await Promise.all([loadAuthed(token), loadCatalog()]);
      setNotice({ kind: 'ok', text: '新版本已发布，客户端同步后立即生效（黑盒指令零下发）。' });
    } catch (error) {
      setNotice({ kind: 'err', text: error instanceof Error ? error.message : String(error) });
    }
  }

  async function handleStoreSubscribe(assistantId: string) {
    if (!token) return;
    setNotice(null);
    try {
      await apiRequest('/api/v1/me/subscriptions', token, {
        method: 'POST',
        body: JSON.stringify({ assistantId }),
      });
      await loadAuthed(token);
      setNotice({ kind: 'ok', text: '订阅成功，回到 Nod 客户端同步后即可在本地使用。' });
    } catch (error) {
      setNotice({ kind: 'err', text: error instanceof Error ? error.message : String(error) });
    }
  }

  async function handleStoreUnsubscribe(subscriptionId: string) {
    if (!token) return;
    setNotice(null);
    try {
      await apiRequest(`/api/v1/me/subscriptions/${subscriptionId}/unsubscribe`, token, {
        method: 'POST',
      });
      await loadAuthed(token);
      setNotice({ kind: 'ok', text: '已停用该助手订阅。' });
    } catch (error) {
      setNotice({ kind: 'err', text: error instanceof Error ? error.message : String(error) });
    }
  }

  async function handleCreateCustomer(event: FormEvent) {
    event.preventDefault();
    if (!token) return;
    setNotice(null);
    try {
      await apiRequest('/api/v1/admin/users', token, {
        method: 'POST',
        body: JSON.stringify({ ...newCustomer, role: 'customer' }),
      });
      setNewCustomer({ name: '', email: '', password: '' });
      await loadAuthed(token);
      setNotice({ kind: 'ok', text: '客户账号已创建。' });
    } catch (error) {
      setNotice({ kind: 'err', text: error instanceof Error ? error.message : String(error) });
    }
  }

  async function handleGrantSubscription(event: FormEvent) {
    event.preventDefault();
    if (!token) return;
    setNotice(null);
    try {
      await apiRequest('/api/v1/admin/subscriptions', token, {
        method: 'POST',
        body: JSON.stringify({
          userId: grantForm.userId,
          assistantId: grantForm.assistantId,
          planName: grantForm.planName,
          tokenQuotaMonthly: Number(grantForm.tokenQuotaMonthly),
          status: 'active',
        }),
      });
      await loadAuthed(token);
      setNotice({ kind: 'ok', text: '订阅 License 已开通，客户在 Nod 客户端同步即可使用。' });
    } catch (error) {
      setNotice({ kind: 'err', text: error instanceof Error ? error.message : String(error) });
    }
  }

  async function handleUpdateSubStatus(id: string, status: PlatformSubscriptionStatus) {
    if (!token) return;
    setNotice(null);
    try {
      await apiRequest(`/api/v1/admin/subscriptions/${id}`, token, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      await loadAuthed(token);
      setNotice({ kind: 'ok', text: '订阅状态已更新。' });
    } catch (error) {
      setNotice({ kind: 'err', text: error instanceof Error ? error.message : String(error) });
    }
  }

  async function handleCreateActivationCode(event: FormEvent) {
    event.preventDefault();
    if (!token) return;
    setNotice(null);
    try {
      const res = await apiRequest<{ activationCode: ActivationCodeRow }>(
        '/api/v1/admin/activation-codes',
        token,
        {
          method: 'POST',
          body: JSON.stringify({
            ...(codeForm.code.trim() ? { code: codeForm.code.trim() } : {}),
            kind: 'new_tenant',
            tenantNameHint: codeForm.tenantNameHint.trim() || null,
            assistantIds: codeForm.assistantId ? [codeForm.assistantId] : [],
            seatLimit: Number(codeForm.seatLimit),
            tokenQuotaMonthly: Number(codeForm.tokenQuotaMonthly),
            maxRedemptions: Number(codeForm.maxRedemptions),
          }),
        },
      );
      setCodeForm((prev) => ({ ...prev, code: '', tenantNameHint: '' }));
      await loadAuthed(token);
      setNotice({ kind: 'ok', text: `企业激活码已生成：${res.activationCode.code}` });
    } catch (error) {
      setNotice({ kind: 'err', text: error instanceof Error ? error.message : String(error) });
    }
  }

  async function handleCreateInviteCode(event: FormEvent) {
    event.preventDefault();
    if (!token) return;
    setNotice(null);
    try {
      const res = await apiRequest<{ activationCode: ActivationCodeRow }>(
        '/api/v1/tenant/invite-codes',
        token,
        {
          method: 'POST',
          body: JSON.stringify({
            seatRole: inviteForm.seatRole,
            maxRedemptions: Number(inviteForm.maxRedemptions),
          }),
        },
      );
      await loadAuthed(token);
      setNotice({ kind: 'ok', text: `席位邀请码已生成：${res.activationCode.code}` });
    } catch (error) {
      setNotice({ kind: 'err', text: error instanceof Error ? error.message : String(error) });
    }
  }

  async function handleUpdateTenantSeat(
    seatId: string,
    patch: { seatRole?: PlatformSeatRole; seatStatus?: PlatformSeatStatus },
    isAdminScope: boolean,
  ) {
    if (!token) return;
    setNotice(null);
    try {
      await apiRequest(
        isAdminScope ? `/api/v1/admin/seats/${seatId}` : `/api/v1/tenant/seats/${seatId}`,
        token,
        {
          method: 'PATCH',
          body: JSON.stringify(patch),
        },
      );
      await loadAuthed(token);
      setNotice({ kind: 'ok', text: '席位权限状态已更新。' });
    } catch (error) {
      setNotice({ kind: 'err', text: error instanceof Error ? error.message : String(error) });
    }
  }

  async function handleSavePolicyProfile(event: FormEvent) {
    event.preventDefault();
    if (!token || !policyForm.assistantId) return;
    setNotice(null);
    try {
      await apiRequest('/api/v1/tenant/policies', token, {
        method: 'PUT',
        body: JSON.stringify({
          assistantId: policyForm.assistantId,
          approvalThresholdCny: Number(policyForm.approvalThresholdCny),
          enforceApprovedSuppliers: policyForm.enforceApprovedSuppliers,
          approvedSuppliers: policyForm.approvedSuppliersText
            .split(/[,，]/)
            .map((item) => item.trim())
            .filter(Boolean),
          extraNotes: policyForm.extraNotes,
        }),
      });
      await loadAuthed(token);
      setNotice({ kind: 'ok', text: '企业合规策略已保存，网关立即生效。' });
    } catch (error) {
      setNotice({ kind: 'err', text: error instanceof Error ? error.message : String(error) });
    }
  }

  async function handleSaveConnector(event: FormEvent) {
    event.preventDefault();
    if (!token || !connectorForm.assistantId) return;
    setNotice(null);
    try {
      await apiRequest('/api/v1/tenant/connectors', token, {
        method: 'PUT',
        body: JSON.stringify({
          assistantId: connectorForm.assistantId,
          namespace: connectorForm.namespace.trim(),
          upstreamUrl: connectorForm.upstreamUrl.trim() || null,
          authHeader: connectorForm.authHeader.trim() || 'Authorization',
          ...(connectorForm.secretToken.trim()
            ? { secretToken: connectorForm.secretToken.trim() }
            : {}),
        }),
      });
      setConnectorForm((prev) => ({ ...prev, secretToken: '' }));
      await loadAuthed(token);
      setNotice({ kind: 'ok', text: '外部业务连接器凭证已加密托管。' });
    } catch (error) {
      setNotice({ kind: 'err', text: error instanceof Error ? error.message : String(error) });
    }
  }

  async function handleDeleteConnector(assistantId: string, namespace: string) {
    if (!token) return;
    setNotice(null);
    try {
      await apiRequest(`/api/v1/tenant/connectors/${assistantId}/${namespace}`, token, {
        method: 'DELETE',
      });
      await loadAuthed(token);
      setNotice({ kind: 'ok', text: '已移除企业连接器，回退至平台内置多租户台账。' });
    } catch (error) {
      setNotice({ kind: 'err', text: error instanceof Error ? error.message : String(error) });
    }
  }

  if (!user) {
    return (
      <div className="auth-wrap">
        <div className="card">
          <div className="brand" style={{ marginBottom: 12 }}>
            <span className="brand-mark">N</span>
            <span>Nod 助手平台</span>
          </div>
          <p className="muted" style={{ marginTop: 0 }}>
            登录以浏览已上架的领域助手、查看我的订阅或进入运营后台。
          </p>
          {notice && <div className={`notice ${notice.kind}`}>{notice.text}</div>}
          <form className="form" onSubmit={(event) => void handleAuth(event)}>
            {authMode === 'redeem' && (
              <>
                <label>
                  企业激活码 / 席位邀请码
                  <input
                    value={redeemCode}
                    onChange={(event) => setRedeemCode(event.target.value)}
                    required
                    placeholder="NOD-DEMO-2027"
                  />
                </label>
                <label>
                  企业 / 团队名称（可选）
                  <input
                    value={redeemTenantName}
                    onChange={(event) => setRedeemTenantName(event.target.value)}
                    placeholder="加入已有团队可留空"
                  />
                </label>
              </>
            )}
            {(authMode === 'register' || authMode === 'redeem') && (
              <label>
                名称
                <input
                  value={displayName}
                  onChange={(event) => setDisplayName(event.target.value)}
                  required
                  placeholder="企业/个人名称"
                />
              </label>
            )}
            <label>
              邮箱
              <input
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
              />
            </label>
            <label>
              密码
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
              />
            </label>
            <button type="submit" className="btn primary">
              {authMode === 'login'
                ? '登录平台'
                : authMode === 'redeem'
                  ? '激活并进入平台'
                  : '注册客户账号'}
            </button>
          </form>
          <div
            className="row"
            style={{ marginTop: 14, justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}
          >
            <button
              type="button"
              className="btn sm"
              onClick={() => setAuthMode(authMode === 'redeem' ? 'login' : 'redeem')}
            >
              {authMode === 'redeem' ? '已有账号，去登录' : '激活码入驻'}
            </button>
            <button
              type="button"
              className="btn sm"
              onClick={() => setAuthMode(authMode === 'register' ? 'login' : 'register')}
            >
              {authMode === 'register' ? '返回登录' : '注册体验'}
            </button>
            <button
              type="button"
              className="btn sm"
              onClick={() => {
                setAuthMode('login');
                setEmail('demo@customer.local');
                setPassword('Demo123456!');
              }}
            >
              填入演示客户
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="shell">
      <header className="topbar">
        <div className="row">
          <div className="brand">
            <span className="brand-mark">N</span>
            <span>Nod 助手平台</span>
          </div>
          <nav className="nav-tabs">
            <button
              type="button"
              className={`tab-btn${tab === 'store' ? ' active' : ''}`}
              onClick={() => setTab('store')}
            >
              助手商城
            </button>
            <button
              type="button"
              className={`tab-btn${tab === 'mine' ? ' active' : ''}`}
              onClick={() => setTab('mine')}
            >
              我的订阅
            </button>
            {user.role === 'admin' && (
              <>
                <button
                  type="button"
                  className={`tab-btn${tab === 'admin-assistants' ? ' active' : ''}`}
                  onClick={() => setTab('admin-assistants')}
                >
                  助手编排
                </button>
                <button
                  type="button"
                  className={`tab-btn${tab === 'admin-subs' ? ' active' : ''}`}
                  onClick={() => setTab('admin-subs')}
                >
                  客户与 License
                </button>
                <button
                  type="button"
                  className={`tab-btn${tab === 'admin-routes' ? ' active' : ''}`}
                  onClick={() => setTab('admin-routes')}
                >
                  模型渠道
                </button>
              </>
            )}
          </nav>
        </div>
        <div className="user-area">
          <span>
            {user.name} ({user.role === 'admin' ? '管理员' : '客户'})
          </span>
          <button type="button" className="btn sm" onClick={() => void handleLogout()}>
            退出
          </button>
        </div>
      </header>

      <main className="main">
        {notice && <div className={`notice ${notice.kind}`}>{notice.text}</div>}

        {tab === 'store' && (
          <>
            <div className="hero">
              <h1>开箱即用的领域助手市场</h1>
              <p>
                所有助手核心 Prompt、SOP 技能包与上游密钥均托管在云端黑盒网关，订阅后在 Nod
                客户端登录即可直接使用。
              </p>
            </div>
            <div className="grid">
              {catalog.map((item) => {
                const existingSub = mySubs.find((sub) => sub.assistantId === item.id);
                const isActive = existingSub?.status === 'active';
                return (
                  <article className="card" key={item.id}>
                    <div className="assistant-head">
                      <div className="assistant-avatar">{item.avatar || '🤖'}</div>
                      <div>
                        <h3 style={{ margin: 0 }}>{item.name}</h3>
                        <div className="muted">
                          {item.category} · v{item.version}
                        </div>
                      </div>
                    </div>
                    <p style={{ fontSize: 13, margin: '8px 0' }}>{item.summary}</p>
                    <div className="chips">
                      {item.capabilities.map((cap) => (
                        <span className="chip" key={cap}>
                          {capabilityLabels[cap]}
                        </span>
                      ))}
                      {item.hasWorkspacePanel && <span className="chip">右侧可交互工作台</span>}
                      {item.quickActions.map((qa) => (
                        <span className="chip" key={qa.id}>
                          {qa.label}
                        </span>
                      ))}
                    </div>
                    <div style={{ marginTop: 12, display: 'flex', gap: 8 }}>
                      {isActive && existingSub ? (
                        <button
                          type="button"
                          className="btn sm"
                          onClick={() => void handleStoreUnsubscribe(existingSub.id)}
                        >
                          已订阅（停用）
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn sm primary"
                          onClick={() => void handleStoreSubscribe(item.id)}
                        >
                          订阅并启用
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          </>
        )}

        {tab === 'mine' && (
          <div className="stack">
            {myOutcomes && (
              <div className="card">
                <h2>业务价值成果账本（Outcome Ledger）</h2>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
                    gap: 10,
                    marginBottom: myOutcomes.events.length ? 12 : 0,
                  }}
                >
                  <div className="card" style={{ padding: 12 }}>
                    <div className="muted">累计新建单据</div>
                    <strong style={{ fontSize: 20 }}>{myOutcomes.summary.ordersCreated}</strong>
                  </div>
                  <div className="card" style={{ padding: 12 }}>
                    <div className="muted">已完成审批流转</div>
                    <strong style={{ fontSize: 20 }}>
                      {myOutcomes.summary.ordersApproved + myOutcomes.summary.ordersRejected}
                    </strong>
                  </div>
                  <div className="card" style={{ padding: 12 }}>
                    <div className="muted">合规风险拦截</div>
                    <strong style={{ fontSize: 20 }}>
                      {myOutcomes.summary.complianceIntercepted}
                    </strong>
                  </div>
                  <div className="card" style={{ padding: 12 }}>
                    <div className="muted">活跃协同席位</div>
                    <strong style={{ fontSize: 20 }}>{myOutcomes.summary.activeSeats}</strong>
                  </div>
                </div>
                {myOutcomes.events.length > 0 && (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>时间</th>
                          <th>单号</th>
                          <th>业务成果摘要</th>
                        </tr>
                      </thead>
                      <tbody>
                        {myOutcomes.events.slice(0, 10).map((evt) => (
                          <tr key={evt.id}>
                            <td>{new Date(evt.createdAt).toLocaleString('zh-CN')}</td>
                            <td>
                              <code>{evt.referenceNo ?? '-'}</code>
                            </td>
                            <td>{evt.summary}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
            <div className="card">
              <h2>接入 Nod 客户端</h2>
              <p className="muted">
                打开 Nod 客户端 → 首次引导页或侧边栏左下角「助手平台」→ 填入平台地址{' '}
                <code>{window.location.origin}</code> 与你的邮箱密码 <code>{user.email}</code>，
                即可自动同步所有已订阅助手（无需自带大模型 API Key）。
              </p>
            </div>
            <div className="card">
              <h2>我的已开通助手</h2>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>助手</th>
                      <th>套餐</th>
                      <th>状态</th>
                      <th>本月 Token 用量</th>
                    </tr>
                  </thead>
                  <tbody>
                    {mySubs.map((sub) => (
                      <tr key={sub.id}>
                        <td>{sub.assistantName}</td>
                        <td>{sub.planName}</td>
                        <td>{statusTag(sub.status)}</td>
                        <td>
                          {sub.tokensUsed.toLocaleString()} /{' '}
                          {sub.tokenQuotaMonthly.toLocaleString()}
                        </td>
                      </tr>
                    ))}
                    {!mySubs.length && (
                      <tr>
                        <td colSpan={4} className="muted">
                          当前账号暂未开通任何助手订阅，请联系平台管理员开通。
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {tenantOverview?.tenant && (
              <div className="card">
                <h2>
                  租户席位与额度池 · {tenantOverview.tenant.name}
                  <span className="muted" style={{ fontSize: 13, marginLeft: 8 }}>
                    （当前席位：{user.seatRole ? seatRoleLabels[user.seatRole] : '管理员'}）
                  </span>
                </h2>
                {tenantOverview.quotaPool && (
                  <p className="muted" style={{ marginTop: 0 }}>
                    本月共享额度池：{tenantOverview.quotaPool.tokensUsed.toLocaleString()} /{' '}
                    {tenantOverview.quotaPool.tokenQuotaMonthly.toLocaleString()} Tokens（进行中任务
                    5% 缓冲上限：{tenantOverview.quotaPool.graceLimitTokens.toLocaleString()}）
                  </p>
                )}
                <div className="table-wrap" style={{ marginBottom: 14 }}>
                  <table>
                    <thead>
                      <tr>
                        <th>成员</th>
                        <th>角色</th>
                        <th>状态</th>
                        <th>操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {tenantOverview.seats.map((seat) => (
                        <tr key={seat.id}>
                          <td>
                            {seat.name}
                            <div className="muted">{seat.email}</div>
                          </td>
                          <td>
                            <select
                              value={seat.seatRole ?? 'member'}
                              onChange={(event) =>
                                void handleUpdateTenantSeat(
                                  seat.id,
                                  { seatRole: event.target.value as PlatformSeatRole },
                                  false,
                                )
                              }
                            >
                              <option value="admin">管理员</option>
                              <option value="approver">审批人</option>
                              <option value="member">成员</option>
                            </select>
                          </td>
                          <td>{seat.seatStatus === 'revoked' ? '已吊销' : '正常'}</td>
                          <td>
                            {seat.id !== user.id && (
                              <button
                                type="button"
                                className="btn sm"
                                onClick={() =>
                                  void handleUpdateTenantSeat(
                                    seat.id,
                                    {
                                      seatStatus:
                                        seat.seatStatus === 'revoked' ? 'active' : 'revoked',
                                    },
                                    false,
                                  )
                                }
                              >
                                {seat.seatStatus === 'revoked' ? '恢复席位' : '吊销席位'}
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <form
                  className="row"
                  style={{ gap: 8, flexWrap: 'wrap' }}
                  onSubmit={(e) => void handleCreateInviteCode(e)}
                >
                  <select
                    value={inviteForm.seatRole}
                    onChange={(e) =>
                      setInviteForm({
                        ...inviteForm,
                        seatRole: e.target.value as PlatformSeatRole,
                      })
                    }
                  >
                    <option value="member">成员（建单/查单）</option>
                    <option value="approver">审批人（可审批）</option>
                    <option value="admin">管理员</option>
                  </select>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    style={{ width: 90 }}
                    value={inviteForm.maxRedemptions}
                    onChange={(e) =>
                      setInviteForm({ ...inviteForm, maxRedemptions: Number(e.target.value) })
                    }
                  />
                  <button type="submit" className="btn primary sm">
                    生成成员邀请码
                  </button>
                </form>
                {tenantOverview.activationCodes.length > 0 && (
                  <p className="muted" style={{ marginBottom: 0, marginTop: 10 }}>
                    可用邀请码：
                    {tenantOverview.activationCodes
                      .map(
                        (c) =>
                          `${c.code}（${seatRoleLabels[c.seatRole]} ${c.redeemedCount}/${c.maxRedemptions}）`,
                      )
                      .join(' · ')}
                  </p>
                )}
              </div>
            )}

            {tenantOverview?.tenant && mySubs.length > 0 && (
              <div className="card">
                <h2>企业合规策略（Tenant Policy Profile）</h2>
                <form className="form" onSubmit={(e) => void handleSavePolicyProfile(e)}>
                  <div className="form-grid">
                    <label>
                      适用数字员工
                      <select
                        value={policyForm.assistantId}
                        onChange={(e) =>
                          setPolicyForm({ ...policyForm, assistantId: e.target.value })
                        }
                        required
                      >
                        {mySubs.map((sub) => (
                          <option key={sub.assistantId} value={sub.assistantId}>
                            {sub.assistantName}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      需填写预算来源阈值（元）
                      <input
                        type="number"
                        min={0}
                        step={100}
                        value={policyForm.approvalThresholdCny}
                        onChange={(e) =>
                          setPolicyForm({
                            ...policyForm,
                            approvalThresholdCny: Number(e.target.value),
                          })
                        }
                      />
                    </label>
                  </div>
                  <label
                    className="row"
                    style={{ gap: 8, flexDirection: 'row', alignItems: 'center' }}
                  >
                    <input
                      type="checkbox"
                      checked={policyForm.enforceApprovedSuppliers}
                      onChange={(e) =>
                        setPolicyForm({
                          ...policyForm,
                          enforceApprovedSuppliers: e.target.checked,
                        })
                      }
                    />
                    严格校验合格供应商名录（非名录供应商自动拦截建单）
                  </label>
                  <label>
                    合格供应商白名单（逗号分隔）
                    <input
                      value={policyForm.approvedSuppliersText}
                      onChange={(e) =>
                        setPolicyForm({ ...policyForm, approvedSuppliersText: e.target.value })
                      }
                      placeholder="京东企业购, 西昊办公, 飞书企业版"
                    />
                  </label>
                  <label>
                    补充合规备注
                    <input
                      value={policyForm.extraNotes}
                      onChange={(e) => setPolicyForm({ ...policyForm, extraNotes: e.target.value })}
                      placeholder="例如：IT设备采购须优先集采协议价"
                    />
                  </label>
                  <div>
                    <button type="submit" className="btn primary sm">
                      保存合规策略
                    </button>
                  </div>
                </form>
              </div>
            )}

            {tenantOverview?.tenant && mySubs.length > 0 && (
              <div className="card">
                <h2>企业业务连接器（Tenant Connector）</h2>
                <p className="muted" style={{ marginTop: 0 }}>
                  未配置外部连接器时默认使用平台内置多租户台账；绑定自有 ERP/SCM MCP
                  后，凭证加密托管于云端且永不下发客户端。
                </p>
                {tenantOverview.connectors.length > 0 && (
                  <div className="table-wrap" style={{ marginBottom: 12 }}>
                    <table>
                      <thead>
                        <tr>
                          <th>命名空间</th>
                          <th>上游地址</th>
                          <th>状态</th>
                          <th>操作</th>
                        </tr>
                      </thead>
                      <tbody>
                        {tenantOverview.connectors.map((conn) => (
                          <tr key={conn.id}>
                            <td>
                              <code>{conn.namespace}</code>
                            </td>
                            <td>{conn.upstreamUrl ?? '（沿用默认地址）'}</td>
                            <td>
                              {conn.status === 'connected' ? (
                                <span className="badge ok">已连接</span>
                              ) : (
                                <span className="badge err">需重新授权</span>
                              )}
                            </td>
                            <td>
                              <button
                                type="button"
                                className="btn sm"
                                onClick={() =>
                                  void handleDeleteConnector(conn.assistantId, conn.namespace)
                                }
                              >
                                移除并回退内置
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <form className="form" onSubmit={(e) => void handleSaveConnector(e)}>
                  <div className="form-grid">
                    <label>
                      适用数字员工
                      <select
                        value={connectorForm.assistantId}
                        onChange={(e) =>
                          setConnectorForm({ ...connectorForm, assistantId: e.target.value })
                        }
                        required
                      >
                        {mySubs.map((sub) => (
                          <option key={sub.assistantId} value={sub.assistantId}>
                            {sub.assistantName}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      连接器命名空间
                      <input
                        value={connectorForm.namespace}
                        onChange={(e) =>
                          setConnectorForm({ ...connectorForm, namespace: e.target.value })
                        }
                        placeholder="procurement"
                        required
                      />
                    </label>
                    <label>
                      上游 MCP 地址（可选覆盖）
                      <input
                        value={connectorForm.upstreamUrl}
                        onChange={(e) =>
                          setConnectorForm({ ...connectorForm, upstreamUrl: e.target.value })
                        }
                        placeholder="https://erp.company.com/mcp"
                      />
                    </label>
                    <label>
                      认证请求头
                      <input
                        value={connectorForm.authHeader}
                        onChange={(e) =>
                          setConnectorForm({ ...connectorForm, authHeader: e.target.value })
                        }
                      />
                    </label>
                  </div>
                  <label>
                    业务系统访问密钥（加密存储）
                    <input
                      type="password"
                      value={connectorForm.secretToken}
                      onChange={(e) =>
                        setConnectorForm({ ...connectorForm, secretToken: e.target.value })
                      }
                      placeholder="留空则保持原有密钥"
                    />
                  </label>
                  <div>
                    <button type="submit" className="btn primary sm">
                      保存连接器
                    </button>
                  </div>
                </form>
              </div>
            )}
          </div>
        )}

        {tab === 'admin-assistants' && user.role === 'admin' && (
          <div className="stack">
            <div className="card">
              <h2>已注册助手</h2>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>助手</th>
                      <th>Slug</th>
                      <th>状态</th>
                      <th>当前版本</th>
                      <th>绑定 MCP</th>
                    </tr>
                  </thead>
                  <tbody>
                    {assistants.map((item) => (
                      <tr key={item.id}>
                        <td>
                          {item.avatar} {item.name}
                        </td>
                        <td>
                          <code>{item.slug}</code>
                        </td>
                        <td>{item.status}</td>
                        <td>
                          {item.currentVersion ? `v${item.currentVersion.version}` : '未发布'}
                        </td>
                        <td>
                          {item.currentVersion?.mcpBindings.length
                            ? item.currentVersion.mcpBindings.map((b) => b.namespace).join(', ')
                            : '无'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="card">
              <h2>新建助手草稿</h2>
              <form className="form" onSubmit={(event) => void handleCreateAssistant(event)}>
                <div className="form-grid">
                  <label>
                    Slug
                    <input
                      value={newAssistant.slug}
                      onChange={(event) =>
                        setNewAssistant({ ...newAssistant, slug: event.target.value })
                      }
                      placeholder="finance-audit"
                      required
                    />
                  </label>
                  <label>
                    助手名称
                    <input
                      value={newAssistant.name}
                      onChange={(event) =>
                        setNewAssistant({ ...newAssistant, name: event.target.value })
                      }
                      placeholder="财务对账助手"
                      required
                    />
                  </label>
                  <label>
                    图标 Emoji
                    <input
                      value={newAssistant.avatar}
                      onChange={(event) =>
                        setNewAssistant({ ...newAssistant, avatar: event.target.value })
                      }
                    />
                  </label>
                  <label>
                    分类
                    <input
                      value={newAssistant.category}
                      onChange={(event) =>
                        setNewAssistant({ ...newAssistant, category: event.target.value })
                      }
                      required
                    />
                  </label>
                </div>
                <label>
                  一句话职责
                  <input
                    value={newAssistant.job}
                    onChange={(event) =>
                      setNewAssistant({ ...newAssistant, job: event.target.value })
                    }
                    required
                  />
                </label>
                <label>
                  商城简介
                  <input
                    value={newAssistant.summary}
                    onChange={(event) =>
                      setNewAssistant({ ...newAssistant, summary: event.target.value })
                    }
                    required
                  />
                </label>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, fontSize: 13 }}>
                  {allCapabilities.map((cap) => {
                    const checked = newAssistant.capabilities.includes(cap);
                    return (
                      <label
                        key={cap}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setNewAssistant((prev) => ({
                              ...prev,
                              capabilities: checked
                                ? prev.capabilities.filter((item) => item !== cap)
                                : [...prev.capabilities, cap],
                            }))
                          }
                        />
                        {capabilityLabels[cap]}
                      </label>
                    );
                  })}
                </div>
                <div>
                  <button type="submit" className="btn primary">
                    创建助手草稿
                  </button>
                </div>
              </form>
            </div>

            <div className="card">
              <h2>发布助手版本（云端黑盒加密存储）</h2>
              <form className="form" onSubmit={(event) => void handlePublishVersion(event)}>
                <div className="form-grid">
                  <label>
                    目标助手
                    <select
                      value={versionForm.assistantId}
                      onChange={(event) =>
                        setVersionForm({ ...versionForm, assistantId: event.target.value })
                      }
                      required
                    >
                      {assistants.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name} ({item.slug})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    绑定上游模型渠道
                    <select
                      value={versionForm.modelRouteId}
                      onChange={(event) =>
                        setVersionForm({ ...versionForm, modelRouteId: event.target.value })
                      }
                      required
                    >
                      {routes.map((route) => (
                        <option key={route.id} value={route.id}>
                          {route.name} ({route.upstreamModelId})
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <label>
                  公开欢迎语（下发至客户端）
                  <input
                    value={versionForm.greeting}
                    onChange={(event) =>
                      setVersionForm({ ...versionForm, greeting: event.target.value })
                    }
                    required
                    placeholder="你好，我是财务对账助手…"
                  />
                </label>
                <label>
                  保密 System Prompt（仅云端 LLM 网关可见）
                  <textarea
                    value={versionForm.systemPrompt}
                    onChange={(event) =>
                      setVersionForm({ ...versionForm, systemPrompt: event.target.value })
                    }
                    required
                  />
                </label>
                <div className="form-grid">
                  <label>
                    保密 SKILL 名称（可选）
                    <input
                      value={versionForm.skillName}
                      onChange={(event) =>
                        setVersionForm({ ...versionForm, skillName: event.target.value })
                      }
                    />
                  </label>
                  <label>
                    SKILL 描述
                    <input
                      value={versionForm.skillDescription}
                      onChange={(event) =>
                        setVersionForm({ ...versionForm, skillDescription: event.target.value })
                      }
                    />
                  </label>
                </div>
                <label>
                  保密 SKILL 正文
                  <textarea
                    value={versionForm.skillBody}
                    onChange={(event) =>
                      setVersionForm({ ...versionForm, skillBody: event.target.value })
                    }
                  />
                </label>
                <div className="form-grid">
                  <label>
                    外部 MCP 命名空间（可选）
                    <input
                      value={versionForm.mcpNamespace}
                      onChange={(event) =>
                        setVersionForm({ ...versionForm, mcpNamespace: event.target.value })
                      }
                      placeholder="procurement"
                    />
                  </label>
                  <label>
                    外部 MCP URL（保密）
                    <input
                      value={versionForm.mcpUrl}
                      onChange={(event) =>
                        setVersionForm({ ...versionForm, mcpUrl: event.target.value })
                      }
                      placeholder="https://internal-biz.example.com/mcp"
                    />
                  </label>
                  <label>
                    外部 MCP 密钥（保密）
                    <input
                      type="password"
                      value={versionForm.mcpSecret}
                      onChange={(event) =>
                        setVersionForm({ ...versionForm, mcpSecret: event.target.value })
                      }
                    />
                  </label>
                  <label>
                    允许工具白名单（逗号分隔）
                    <input
                      value={versionForm.mcpAllowedTools}
                      onChange={(event) =>
                        setVersionForm({ ...versionForm, mcpAllowedTools: event.target.value })
                      }
                      placeholder="tool_a, tool_b"
                    />
                  </label>
                </div>
                <div className="form-grid">
                  <label>
                    初始右侧工作台标题（可选）
                    <input
                      value={versionForm.defaultPanelTitle}
                      onChange={(event) =>
                        setVersionForm({ ...versionForm, defaultPanelTitle: event.target.value })
                      }
                    />
                  </label>
                </div>
                <label>
                  初始右侧工作台 HTML（可选）
                  <textarea
                    value={versionForm.defaultPanelHtml}
                    onChange={(event) =>
                      setVersionForm({ ...versionForm, defaultPanelHtml: event.target.value })
                    }
                  />
                </label>
                <div>
                  <button type="submit" className="btn primary">
                    发布新版本并上架
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {tab === 'admin-subs' && user.role === 'admin' && (
          <div className="stack">
            {adminOutcomes && (
              <div className="card">
                <h2>全平台业务价值成果总览（Outcome Ledger）</h2>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
                    gap: 10,
                  }}
                >
                  <div className="card" style={{ padding: 12 }}>
                    <div className="muted">新建采购单</div>
                    <strong style={{ fontSize: 20 }}>{adminOutcomes.summary.ordersCreated}</strong>
                  </div>
                  <div className="card" style={{ padding: 12 }}>
                    <div className="muted">审批流转</div>
                    <strong style={{ fontSize: 20 }}>
                      {adminOutcomes.summary.ordersApproved + adminOutcomes.summary.ordersRejected}
                    </strong>
                  </div>
                  <div className="card" style={{ padding: 12 }}>
                    <div className="muted">合规拦截</div>
                    <strong style={{ fontSize: 20 }}>
                      {adminOutcomes.summary.complianceIntercepted}
                    </strong>
                  </div>
                  <div className="card" style={{ padding: 12 }}>
                    <div className="muted">活跃协同席位</div>
                    <strong style={{ fontSize: 20 }}>{adminOutcomes.summary.activeSeats}</strong>
                  </div>
                </div>
              </div>
            )}
            <div className="form-grid">
              <div className="card">
                <h2>创建客户账号</h2>
                <form className="form" onSubmit={(event) => void handleCreateCustomer(event)}>
                  <label>
                    客户名称
                    <input
                      value={newCustomer.name}
                      onChange={(event) =>
                        setNewCustomer({ ...newCustomer, name: event.target.value })
                      }
                      required
                    />
                  </label>
                  <label>
                    登录邮箱
                    <input
                      type="email"
                      value={newCustomer.email}
                      onChange={(event) =>
                        setNewCustomer({ ...newCustomer, email: event.target.value })
                      }
                      required
                    />
                  </label>
                  <label>
                    初始密码（至少 8 位）
                    <input
                      type="password"
                      minLength={8}
                      value={newCustomer.password}
                      onChange={(event) =>
                        setNewCustomer({ ...newCustomer, password: event.target.value })
                      }
                      required
                    />
                  </label>
                  <button type="submit" className="btn primary">
                    创建客户
                  </button>
                </form>
              </div>
              <div className="card">
                <h2>开通订阅 License</h2>
                <form className="form" onSubmit={(event) => void handleGrantSubscription(event)}>
                  <label>
                    客户账号
                    <select
                      value={grantForm.userId}
                      onChange={(event) =>
                        setGrantForm({ ...grantForm, userId: event.target.value })
                      }
                      required
                    >
                      {users.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name} ({item.email})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    领域助手
                    <select
                      value={grantForm.assistantId}
                      onChange={(event) =>
                        setGrantForm({ ...grantForm, assistantId: event.target.value })
                      }
                      required
                    >
                      {assistants.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="form-grid">
                    <label>
                      套餐标识
                      <input
                        value={grantForm.planName}
                        onChange={(event) =>
                          setGrantForm({ ...grantForm, planName: event.target.value })
                        }
                        required
                      />
                    </label>
                    <label>
                      月度 Token 配额
                      <input
                        type="number"
                        min={1000}
                        value={grantForm.tokenQuotaMonthly}
                        onChange={(event) =>
                          setGrantForm({
                            ...grantForm,
                            tokenQuotaMonthly: Number(event.target.value),
                          })
                        }
                        required
                      />
                    </label>
                  </div>
                  <button type="submit" className="btn primary">
                    开通订阅
                  </button>
                </form>
              </div>
            </div>

            <div className="card">
              <h2>签发企业激活码（Activation Code）</h2>
              <form className="form" onSubmit={(event) => void handleCreateActivationCode(event)}>
                <div className="form-grid">
                  <label>
                    自定义激活码（留空自动生成）
                    <input
                      value={codeForm.code}
                      onChange={(event) => setCodeForm({ ...codeForm, code: event.target.value })}
                      placeholder="NOD-ENT-2027"
                    />
                  </label>
                  <label>
                    默认企业名称（可选）
                    <input
                      value={codeForm.tenantNameHint}
                      onChange={(event) =>
                        setCodeForm({ ...codeForm, tenantNameHint: event.target.value })
                      }
                      placeholder="示例企业"
                    />
                  </label>
                  <label>
                    预置数字员工
                    <select
                      value={codeForm.assistantId}
                      onChange={(event) =>
                        setCodeForm({ ...codeForm, assistantId: event.target.value })
                      }
                    >
                      {assistants.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    席位上限
                    <input
                      type="number"
                      min={1}
                      value={codeForm.seatLimit}
                      onChange={(event) =>
                        setCodeForm({ ...codeForm, seatLimit: Number(event.target.value) })
                      }
                    />
                  </label>
                  <label>
                    月度额度池（Tokens）
                    <input
                      type="number"
                      min={1000}
                      value={codeForm.tokenQuotaMonthly}
                      onChange={(event) =>
                        setCodeForm({
                          ...codeForm,
                          tokenQuotaMonthly: Number(event.target.value),
                        })
                      }
                    />
                  </label>
                  <label>
                    最大兑换次数
                    <input
                      type="number"
                      min={1}
                      value={codeForm.maxRedemptions}
                      onChange={(event) =>
                        setCodeForm({ ...codeForm, maxRedemptions: Number(event.target.value) })
                      }
                    />
                  </label>
                </div>
                <div>
                  <button type="submit" className="btn primary">
                    生成企业激活码
                  </button>
                </div>
              </form>
              {activationCodes.length > 0 && (
                <div className="table-wrap" style={{ marginTop: 12 }}>
                  <table>
                    <thead>
                      <tr>
                        <th>激活码</th>
                        <th>类型</th>
                        <th>席位/额度</th>
                        <th>已兑换</th>
                      </tr>
                    </thead>
                    <tbody>
                      {activationCodes.map((code) => (
                        <tr key={code.id}>
                          <td>
                            <code>{code.code}</code>
                          </td>
                          <td>{code.kind === 'new_tenant' ? '新建企业' : '邀请席位'}</td>
                          <td>
                            {code.seatLimit} 席 / {code.tokenQuotaMonthly.toLocaleString()} Tokens
                          </td>
                          <td>
                            {code.redeemedCount} / {code.maxRedemptions}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {tenants.length > 0 && (
              <div className="card">
                <h2>租户列表（Tenant Quota Pool）</h2>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>企业名称</th>
                        <th>状态</th>
                        <th>席位上限</th>
                        <th>共享额度池</th>
                      </tr>
                    </thead>
                    <tbody>
                      {tenants.map((tenant) => (
                        <tr key={tenant.id}>
                          <td>{tenant.name}</td>
                          <td>{tenant.status === 'active' ? '正常' : '已暂停'}</td>
                          <td>{tenant.seatLimit}</td>
                          <td>
                            {tenant.tokensUsed.toLocaleString()} /{' '}
                            {tenant.tokenQuotaMonthly.toLocaleString()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div className="card">
              <h2>全部订阅 License</h2>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>客户</th>
                      <th>助手</th>
                      <th>状态</th>
                      <th>用量 / 配额</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {allSubs.map((sub) => (
                      <tr key={sub.id}>
                        <td>
                          {sub.userName}
                          <div className="muted">{sub.userEmail}</div>
                        </td>
                        <td>{sub.assistantName}</td>
                        <td>{statusTag(sub.status)}</td>
                        <td>
                          {sub.tokensUsed.toLocaleString()} /{' '}
                          {sub.tokenQuotaMonthly.toLocaleString()}
                        </td>
                        <td className="row">
                          <button
                            type="button"
                            className="btn sm"
                            onClick={() => void handleUpdateSubStatus(sub.id, 'active')}
                          >
                            激活
                          </button>
                          <button
                            type="button"
                            className="btn sm"
                            onClick={() => void handleUpdateSubStatus(sub.id, 'suspended')}
                          >
                            暂停
                          </button>
                          <button
                            type="button"
                            className="btn sm"
                            onClick={() => void handleUpdateSubStatus(sub.id, 'expired')}
                          >
                            设到期
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="card">
              <h2>最近网关调用审计（LLM / MCP）</h2>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>时间</th>
                      <th>类型</th>
                      <th>工具</th>
                      <th>Tokens</th>
                      <th>HTTP</th>
                    </tr>
                  </thead>
                  <tbody>
                    {usageLogs.slice(0, 30).map((log) => (
                      <tr key={log.id}>
                        <td>{new Date(log.createdAt).toLocaleString('zh-CN')}</td>
                        <td>{log.kind.toUpperCase()}</td>
                        <td>{log.toolName ?? '-'}</td>
                        <td>{log.inputTokens + log.outputTokens}</td>
                        <td>{log.statusCode}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {tenantOverview?.tenant && (
              <div className="card">
                <h2>
                  租户席位与额度池 · {tenantOverview.tenant.name}
                  <span className="muted" style={{ fontSize: 13, marginLeft: 8 }}>
                    （当前席位：{user.seatRole ? seatRoleLabels[user.seatRole] : '管理员'}）
                  </span>
                </h2>
                {tenantOverview.quotaPool && (
                  <p className="muted" style={{ marginTop: 0 }}>
                    本月共享额度池：{tenantOverview.quotaPool.tokensUsed.toLocaleString()} /{' '}
                    {tenantOverview.quotaPool.tokenQuotaMonthly.toLocaleString()} Tokens（进行中任务
                    5% 缓冲上限：{tenantOverview.quotaPool.graceLimitTokens.toLocaleString()}）
                  </p>
                )}
                <div className="table-wrap" style={{ marginBottom: 14 }}>
                  <table>
                    <thead>
                      <tr>
                        <th>成员</th>
                        <th>角色</th>
                        <th>状态</th>
                        <th>操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {tenantOverview.seats.map((seat) => (
                        <tr key={seat.id}>
                          <td>
                            {seat.name}
                            <div className="muted">{seat.email}</div>
                          </td>
                          <td>
                            <select
                              value={seat.seatRole ?? 'member'}
                              onChange={(event) =>
                                void handleUpdateTenantSeat(
                                  seat.id,
                                  { seatRole: event.target.value as PlatformSeatRole },
                                  false,
                                )
                              }
                            >
                              <option value="admin">管理员</option>
                              <option value="approver">审批人</option>
                              <option value="member">成员</option>
                            </select>
                          </td>
                          <td>{seat.seatStatus === 'revoked' ? '已吊销' : '正常'}</td>
                          <td>
                            {seat.id !== user.id && (
                              <button
                                type="button"
                                className="btn sm"
                                onClick={() =>
                                  void handleUpdateTenantSeat(
                                    seat.id,
                                    {
                                      seatStatus:
                                        seat.seatStatus === 'revoked' ? 'active' : 'revoked',
                                    },
                                    false,
                                  )
                                }
                              >
                                {seat.seatStatus === 'revoked' ? '恢复席位' : '吊销席位'}
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <form
                  className="row"
                  style={{ gap: 8, flexWrap: 'wrap' }}
                  onSubmit={(e) => void handleCreateInviteCode(e)}
                >
                  <select
                    value={inviteForm.seatRole}
                    onChange={(e) =>
                      setInviteForm({
                        ...inviteForm,
                        seatRole: e.target.value as PlatformSeatRole,
                      })
                    }
                  >
                    <option value="member">成员（建单/查单）</option>
                    <option value="approver">审批人（可审批）</option>
                    <option value="admin">管理员</option>
                  </select>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    style={{ width: 90 }}
                    value={inviteForm.maxRedemptions}
                    onChange={(e) =>
                      setInviteForm({ ...inviteForm, maxRedemptions: Number(e.target.value) })
                    }
                  />
                  <button type="submit" className="btn primary sm">
                    生成成员邀请码
                  </button>
                </form>
                {tenantOverview.activationCodes.length > 0 && (
                  <p className="muted" style={{ marginBottom: 0, marginTop: 10 }}>
                    可用邀请码：
                    {tenantOverview.activationCodes
                      .map(
                        (c) =>
                          `${c.code}（${seatRoleLabels[c.seatRole]} ${c.redeemedCount}/${c.maxRedemptions}）`,
                      )
                      .join(' · ')}
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {tab === 'admin-routes' && user.role === 'admin' && (
          <div className="stack">
            <div className="card">
              <h2>已托管上游模型渠道</h2>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>名称</th>
                      <th>类型</th>
                      <th>模型 ID</th>
                      <th>多模态</th>
                      <th>网关地址</th>
                    </tr>
                  </thead>
                  <tbody>
                    {routes.map((route) => (
                      <tr key={route.id}>
                        <td>{route.name}</td>
                        <td>{route.provider}</td>
                        <td>
                          <code>{route.upstreamModelId}</code>
                        </td>
                        <td>{route.supportsVision ? '支持图片' : '纯文本'}</td>
                        <td>{route.baseUrl}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="card">
              <h2>新增上游模型渠道</h2>
              <form className="form" onSubmit={(event) => void handleCreateRoute(event)}>
                <div className="form-grid">
                  <label>
                    渠道名称
                    <input
                      value={newRoute.name}
                      onChange={(event) => setNewRoute({ ...newRoute, name: event.target.value })}
                      required
                    />
                  </label>
                  <label>
                    协议类型
                    <select
                      value={newRoute.provider}
                      onChange={(event) =>
                        setNewRoute({
                          ...newRoute,
                          provider: event.target.value as 'openai-compatible' | 'built-in-demo',
                        })
                      }
                    >
                      <option value="openai-compatible">OpenAI 兼容接口</option>
                      <option value="built-in-demo">内置演示模型</option>
                    </select>
                  </label>
                  <label>
                    Base URL
                    <input
                      value={newRoute.baseUrl}
                      onChange={(event) =>
                        setNewRoute({ ...newRoute, baseUrl: event.target.value })
                      }
                      required
                    />
                  </label>
                  <label>
                    上游模型 ID
                    <input
                      value={newRoute.upstreamModelId}
                      onChange={(event) =>
                        setNewRoute({ ...newRoute, upstreamModelId: event.target.value })
                      }
                      required
                    />
                  </label>
                </div>
                <label>
                  上游 API Key（加密托管，永不下发客户端）
                  <input
                    type="password"
                    value={newRoute.apiKey}
                    onChange={(event) => setNewRoute({ ...newRoute, apiKey: event.target.value })}
                    required
                  />
                </label>
                <label
                  className="row"
                  style={{ gap: 8, flexDirection: 'row', alignItems: 'center' }}
                >
                  <input
                    type="checkbox"
                    checked={newRoute.supportsVision}
                    onChange={(event) =>
                      setNewRoute({ ...newRoute, supportsVision: event.target.checked })
                    }
                  />
                  支持多模态图片输入（发票 / 报价单截图识别）
                </label>
                <div>
                  <button type="submit" className="btn primary">
                    添加渠道
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
