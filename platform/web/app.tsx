import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type {
  PlatformAssistantCatalogItem,
  PlatformLoginResponse,
  PlatformSubscriptionStatus,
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
}

interface AssistantAdminRow {
  id: string;
  slug: string;
  name: string;
  avatar: string;
  category: string;
  job: string;
  summary: string;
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
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('admin@nod-platform.local');
  const [password, setPassword] = useState('Admin123456!');
  const [displayName, setDisplayName] = useState('');
  const [catalog, setCatalog] = useState<PlatformAssistantCatalogItem[]>([]);
  const [mySubs, setMySubs] = useState<SubscriptionAdminRow[]>([]);
  const [routes, setRoutes] = useState<RouteRow[]>([]);
  const [assistants, setAssistants] = useState<AssistantAdminRow[]>([]);
  const [users, setUsers] = useState<PlatformUserSummary[]>([]);
  const [allSubs, setAllSubs] = useState<SubscriptionAdminRow[]>([]);
  const [usageLogs, setUsageLogs] = useState<UsageLogRow[]>([]);

  const [newRoute, setNewRoute] = useState({
    name: '',
    provider: 'openai-compatible' as 'openai-compatible' | 'built-in-demo',
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    upstreamModelId: 'gpt-4o-mini',
  });
  const [newAssistant, setNewAssistant] = useState({
    slug: '',
    name: '',
    avatar: '🤖',
    category: '通用办公',
    job: '',
    summary: '',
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
    const mine = await apiRequest<{ subscriptions: SubscriptionAdminRow[] }>(
      '/api/v1/me/subscription-details',
      activeToken,
    );
    setMySubs(mine.subscriptions);
    if (me.user.role === 'admin') {
      const [r, a, u, s, l] = await Promise.all([
        apiRequest<{ routes: RouteRow[] }>('/api/v1/admin/model-routes', activeToken),
        apiRequest<{ assistants: AssistantAdminRow[] }>('/api/v1/admin/assistants', activeToken),
        apiRequest<{ users: PlatformUserSummary[] }>('/api/v1/admin/users', activeToken),
        apiRequest<{ subscriptions: SubscriptionAdminRow[] }>(
          '/api/v1/admin/subscriptions',
          activeToken,
        ),
        apiRequest<{ logs: UsageLogRow[] }>('/api/v1/admin/usage', activeToken),
      ]);
      setRoutes(r.routes);
      setAssistants(a.assistants);
      setUsers(u.users);
      setAllSubs(s.subscriptions);
      setUsageLogs(l.logs);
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
      const endpoint = authMode === 'login' ? '/api/v1/auth/login' : '/api/v1/auth/register';
      const body =
        authMode === 'login'
          ? { email, password, clientType: 'web' }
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
            {authMode === 'register' && (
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
              {authMode === 'login' ? '登录平台' : '注册客户账号'}
            </button>
          </form>
          <div className="row" style={{ marginTop: 14, justifyContent: 'space-between' }}>
            <button
              type="button"
              className="btn sm"
              onClick={() => setAuthMode(authMode === 'login' ? 'register' : 'login')}
            >
              {authMode === 'login' ? '注册新客户账号' : '已有账号，去登录'}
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
              {catalog.map((item) => (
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
                    {item.hasWorkspacePanel && <span className="chip">右侧可交互工作台</span>}
                    {item.quickActions.map((qa) => (
                      <span className="chip" key={qa.id}>
                        {qa.label}
                      </span>
                    ))}
                  </div>
                </article>
              ))}
            </div>
          </>
        )}

        {tab === 'mine' && (
          <div className="stack">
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
