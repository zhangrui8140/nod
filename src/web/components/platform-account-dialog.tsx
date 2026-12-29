import { useEffect, useState, type FormEvent } from 'react';
import type {
  PlatformAccountState,
  PlatformAssistantCapability,
  PlatformClientOutcomesState,
  PlatformClientStoreResponse,
  PlatformSeatRole,
} from '../../shared/platform-contracts';
import { api, errorMessage } from '../lib/api';
import { botPath, botsChanged, toast } from '../lib/bots';
import { desktopSettingsAvailable } from '../lib/desktop';
import { navigate } from '../lib/navigation';
import { useLanguage } from '../hooks/use-language';
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle, Input, Notice } from './ui';

export default function PlatformAccountDialog({
  open,
  onOpenChange,
  onSynced,
  initialMode,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  onSynced?(state: PlatformAccountState): void;
  initialMode?: 'login' | 'redeem';
}) {
  const { tr } = useLanguage();
  const [state, setState] = useState<PlatformAccountState | null>(null);
  const [outcomes, setOutcomes] = useState<PlatformClientOutcomesState | null>(null);
  const [store, setStore] = useState<PlatformClientStoreResponse | null>(null);
  const [activeTab, setActiveTab] = useState<'store' | 'account'>('store');
  const [mode, setMode] = useState<'login' | 'redeem'>(initialMode ?? 'login');
  const [platformUrl, setPlatformUrl] = useState('http://127.0.0.1:4410');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [tenantName, setTenantName] = useState('');
  const [busy, setBusy] = useState(false);
  const [busyAssistantId, setBusyAssistantId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const isDesktop = desktopSettingsAvailable();

  const seatRoleLabel = (role: PlatformSeatRole) => {
    if (role === 'admin') return tr('Admin', '管理员');
    if (role === 'approver') return tr('Approver', '审批人');
    return tr('Member', '成员');
  };

  const capabilityLabel = (cap: PlatformAssistantCapability) => {
    if (cap === 'local_files') return tr('Local files', '本地文件');
    if (cap === 'office_docs') return tr('Office docs', 'Office 文档');
    if (cap === 'computer_use') return tr('Desktop apps', '桌面操控');
    if (cap === 'chrome_browser') return tr('Chrome', 'Chrome 浏览器');
    return tr('Cloud MCP', '云端业务');
  };

  async function loadExtras(account: PlatformAccountState) {
    if (!account.connected) {
      setOutcomes(null);
      setStore(null);
      return;
    }
    const [nextOutcomes, nextStore] = await Promise.all([
      api<PlatformClientOutcomesState>('/api/platform/outcomes').catch(() => null),
      api<PlatformClientStoreResponse>('/api/platform/store').catch(() => null),
    ]);
    setOutcomes(nextOutcomes?.connected ? nextOutcomes : null);
    setStore(nextStore?.connected ? nextStore : null);
  }

  useEffect(() => {
    if (!open) return;
    setMode(initialMode ?? 'login');
    setError('');
    let active = true;
    void api<PlatformAccountState>('/api/platform')
      .then((next) => {
        if (!active) return;
        setState(next);
        if (next.platformUrl) setPlatformUrl(next.platformUrl);
        if (next.connected) {
          void Promise.all([
            api<PlatformClientOutcomesState>('/api/platform/outcomes').catch(() => null),
            api<PlatformClientStoreResponse>('/api/platform/store').catch(() => null),
          ]).then(([nextOutcomes, nextStore]) => {
            if (!active) return;
            setOutcomes(nextOutcomes?.connected ? nextOutcomes : null);
            setStore(nextStore?.connected ? nextStore : null);
          });
        } else {
          setOutcomes(null);
          setStore(null);
        }
      })
      .catch((cause) => {
        if (active) setError(errorMessage(cause));
      });
    return () => {
      active = false;
    };
  }, [open, initialMode]);

  async function handleLogin(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const next = await api<PlatformAccountState>('/api/platform/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ platformUrl: platformUrl.trim(), email: email.trim(), password }),
      });
      setState(next);
      setPassword('');
      botsChanged();
      toast(
        tr(
          `Synced ${next.subscriptionCount} subscribed assistant(s)`,
          `已同步 ${next.subscriptionCount} 个订阅助手`,
        ),
      );
      onSynced?.(next);
      onOpenChange(false);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function handleRedeem(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const next = await api<PlatformAccountState>('/api/platform/redeem', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          platformUrl: platformUrl.trim(),
          code: code.trim(),
          email: email.trim(),
          password,
          name: displayName.trim(),
          ...(tenantName.trim() ? { tenantName: tenantName.trim() } : {}),
        }),
      });
      setState(next);
      setPassword('');
      setCode('');
      botsChanged();
      toast(
        tr(
          `Activated and synced ${next.subscriptionCount} assistant(s)`,
          `激活成功，已同步 ${next.subscriptionCount} 个订阅助手`,
        ),
      );
      onSynced?.(next);
      onOpenChange(false);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function handleSync() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const next = await api<PlatformAccountState>('/api/platform/sync', { method: 'POST' });
      setState(next);
      void loadExtras(next);
      botsChanged();
      toast(
        tr(
          `Synced ${next.subscriptionCount} subscribed assistant(s)`,
          `同步完成：${next.subscriptionCount} 个订阅助手`,
        ),
      );
      onSynced?.(next);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function handleSubscribe(assistantId: string, name: string) {
    if (busy || busyAssistantId) return;
    setBusyAssistantId(assistantId);
    setError('');
    try {
      const res = await api<{ state: PlatformAccountState; store: PlatformClientStoreResponse }>(
        '/api/platform/subscribe',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ assistantId }),
        },
      );
      setState(res.state);
      setStore(res.store);
      botsChanged();
      toast(tr(`Subscribed to ${name}`, `已订阅「${name}」到本地客户端`));
      onSynced?.(res.state);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusyAssistantId(null);
    }
  }

  async function handleUnsubscribe(assistantId: string, subscriptionId: string, name: string) {
    if (busy || busyAssistantId) return;
    setBusyAssistantId(assistantId);
    setError('');
    try {
      const res = await api<{ state: PlatformAccountState; store: PlatformClientStoreResponse }>(
        '/api/platform/unsubscribe',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ subscriptionId }),
        },
      );
      setState(res.state);
      setStore(res.store);
      botsChanged();
      toast(tr(`Paused subscription for ${name}`, `已停用「${name}」订阅（历史只读）`));
      onSynced?.(res.state);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusyAssistantId(null);
    }
  }

  async function handleLogout() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await api('/api/platform/logout', { method: 'POST' });
      const next: PlatformAccountState = {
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
      setState(next);
      setOutcomes(null);
      setStore(null);
      botsChanged();
      toast(tr('Signed out of Assistant Platform', '已退出助手平台账号'));
      onSynced?.(next);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  const quota = state?.quotaPool;
  const inGraceBuffer = Boolean(quota && quota.tokensUsed >= quota.tokenQuotaMonthly);
  const showWarning80 = Boolean(quota && !inGraceBuffer && quota.warning80);
  const summary = outcomes?.summary;

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="new-bot-dialog">
        <DialogTitle>{tr('Assistant Platform', '助手平台')}</DialogTitle>
        <DialogDescription>
          {tr(
            'Subscribe to domain agents from the platform and let them operate your local computer under your confirmation.',
            '从平台订阅各类领域 Agent 助手，并在你的授权下操作本地电脑文件、软件与浏览器（无需自配大模型 Key）。',
          )}
        </DialogDescription>
        {state?.connected && state.user ? (
          <div style={{ display: 'grid', gap: 12 }}>
            <div style={{ display: 'flex', gap: 8 }}>
              <Button
                type="button"
                size="sm"
                variant={activeTab === 'store' ? 'default' : 'outline'}
                disabled={busy}
                onClick={() => setActiveTab('store')}
              >
                {tr('Assistant Store', '助手广场')}
              </Button>
              <Button
                type="button"
                size="sm"
                variant={activeTab === 'account' ? 'default' : 'outline'}
                disabled={busy}
                onClick={() => setActiveTab('account')}
              >
                {tr('Account & Quota', '账号与额度')}
              </Button>
            </div>
            {activeTab === 'store' ? (
              <div style={{ display: 'grid', gap: 10 }}>
                <Notice kind={isDesktop ? 'success' : 'info'}>
                  {isDesktop
                    ? tr(
                        'Nod Desktop active: subscribed assistants can operate local files, Office docs, desktop apps, and Chrome under your confirmation.',
                        '当前为 Nod 桌面客户端：订阅的助手可在你授权下直接操作本地文件、Office 表格文档、桌面软件与 Chrome 浏览器。',
                      )
                    : tr(
                        'Browser preview mode: open the Nod Desktop App to let subscribed assistants operate local files, desktop apps, and Chrome.',
                        '当前为浏览器预览模式：请在 Nod 桌面客户端中打开，以启用本地文件读写、桌面软件操控与 Chrome 自动化能力。',
                      )}
                </Notice>
                <div
                  style={{
                    display: 'grid',
                    gap: 8,
                    maxHeight: 360,
                    overflowY: 'auto',
                    paddingRight: 2,
                  }}
                >
                  {(store?.assistants ?? []).map((item) => {
                    const itemBusy = busyAssistantId === item.id;
                    return (
                      <div
                        key={item.id}
                        style={{
                          padding: '10px 12px',
                          borderRadius: 10,
                          border: '1px solid var(--border, #d0d5dd)',
                          display: 'grid',
                          gap: 6,
                        }}
                      >
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 8,
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <span style={{ fontSize: 18 }}>{item.avatar || '🤖'}</span>
                            <div>
                              <div style={{ fontWeight: 600, fontSize: 13 }}>{item.name}</div>
                              <div style={{ fontSize: 11, opacity: 0.72 }}>
                                {item.category} · v{item.version}
                              </div>
                            </div>
                          </div>
                          <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                            {item.subscribed && item.localBotId && (
                              <Button
                                type="button"
                                size="sm"
                                variant="default"
                                disabled={busy || Boolean(busyAssistantId)}
                                onClick={() => {
                                  navigate(botPath(item.localBotId!));
                                  onOpenChange(false);
                                }}
                              >
                                {tr('Open chat', '去对话')}
                              </Button>
                            )}
                            {item.subscribed && item.subscriptionId ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={busy || Boolean(busyAssistantId)}
                                onClick={() =>
                                  void handleUnsubscribe(item.id, item.subscriptionId!, item.name)
                                }
                              >
                                {itemBusy ? tr('Updating…', '处理中…') : tr('Pause', '停用')}
                              </Button>
                            ) : (
                              <Button
                                type="button"
                                size="sm"
                                variant="default"
                                disabled={busy || Boolean(busyAssistantId)}
                                onClick={() => void handleSubscribe(item.id, item.name)}
                              >
                                {itemBusy
                                  ? tr('Subscribing…', '订阅中…')
                                  : tr('Subscribe', '订阅到本地')}
                              </Button>
                            )}
                          </div>
                        </div>
                        <div style={{ fontSize: 12, lineHeight: 1.5, opacity: 0.85 }}>
                          {item.job || item.summary}
                        </div>
                        {item.capabilities.length > 0 && (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                            {item.capabilities.map((cap) => (
                              <span
                                key={cap}
                                style={{
                                  fontSize: 11,
                                  padding: '1px 6px',
                                  borderRadius: 999,
                                  border: '1px solid var(--border, #d0d5dd)',
                                }}
                              >
                                {capabilityLabel(cap)}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {store && store.assistants.length === 0 && (
                    <div style={{ fontSize: 13, opacity: 0.75 }}>
                      {tr('No published assistants available yet.', '平台暂未上架可订阅助手。')}
                    </div>
                  )}
                </div>
                {error && <Notice kind="error">{error}</Notice>}
                <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                  <Button variant="outline" disabled={busy} onClick={() => void handleSync()}>
                    {busy ? tr('Syncing…', '同步中…') : tr('Sync now', '立即同步')}
                  </Button>
                </div>
              </div>
            ) : (
              <div style={{ display: 'grid', gap: 12 }}>
                <div style={{ fontSize: 13, lineHeight: 1.6 }}>
                  <div>
                    <strong>{state.user.name}</strong> ({state.user.email})
                  </div>
                  {state.tenantName && (
                    <div>
                      {tr('Workspace: ', '所属企业：')}
                      {state.tenantName}
                      {state.seatRole ? ` · ${seatRoleLabel(state.seatRole)}` : ''}
                    </div>
                  )}
                  <div>
                    {tr('Platform URL: ', '平台地址：')}
                    {state.platformUrl}
                  </div>
                  <div>
                    {tr('Synced assistants: ', '已同步助手：')}
                    {state.subscriptionCount}
                    {tr('', ' 个')}
                  </div>
                  {quota && (
                    <div>
                      {tr('Monthly quota pool: ', '本月租户额度池：')}
                      {quota.tokensUsed.toLocaleString()} /{' '}
                      {quota.tokenQuotaMonthly.toLocaleString()} Tokens
                    </div>
                  )}
                  {state.syncedAt && (
                    <div>
                      {tr('Last synced: ', '上次同步：')}
                      {new Date(state.syncedAt).toLocaleString()}
                    </div>
                  )}
                </div>
                {inGraceBuffer && quota && (
                  <Notice kind="error">
                    {tr(
                      `Monthly quota reached. The 5% Grace Buffer (up to ${quota.graceLimitTokens.toLocaleString()} Tokens) is protecting active turns.`,
                      `本月租户额度已用尽，已进入 5% 缓冲保护（上限 ${quota.graceLimitTokens.toLocaleString()} Tokens）以保障进行中的任务完成。`,
                    )}
                  </Notice>
                )}
                {showWarning80 && (
                  <Notice kind="info">
                    {tr(
                      'Over 80% of this workspace’s monthly quota pool has been used.',
                      '本月租户额度池使用率已超过 80%，请留意额度消耗。',
                    )}
                  </Notice>
                )}
                {state.tenantId && summary && (
                  <div style={{ display: 'grid', gap: 6 }}>
                    <div style={{ fontSize: 12, fontWeight: 600 }}>
                      {tr('Outcome Ledger', '业务成果账本')}
                    </div>
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                        gap: 8,
                        fontSize: 12,
                      }}
                    >
                      <div
                        style={{
                          padding: '8px 10px',
                          borderRadius: 8,
                          border: '1px solid var(--border, #d0d5dd)',
                        }}
                      >
                        <div>{tr('Orders created', '新建单据')}</div>
                        <strong style={{ fontSize: 16 }}>{summary.ordersCreated}</strong>
                      </div>
                      <div
                        style={{
                          padding: '8px 10px',
                          borderRadius: 8,
                          border: '1px solid var(--border, #d0d5dd)',
                        }}
                      >
                        <div>{tr('Approved', '完成审批')}</div>
                        <strong style={{ fontSize: 16 }}>{summary.ordersApproved}</strong>
                      </div>
                      <div
                        style={{
                          padding: '8px 10px',
                          borderRadius: 8,
                          border: '1px solid var(--border, #d0d5dd)',
                        }}
                      >
                        <div>{tr('Compliance blocks', '合规拦截')}</div>
                        <strong style={{ fontSize: 16 }}>{summary.complianceIntercepted}</strong>
                      </div>
                      <div
                        style={{
                          padding: '8px 10px',
                          borderRadius: 8,
                          border: '1px solid var(--border, #d0d5dd)',
                        }}
                      >
                        <div>{tr('Active seats', '协同席位')}</div>
                        <strong style={{ fontSize: 16 }}>{summary.activeSeats}</strong>
                      </div>
                    </div>
                  </div>
                )}
                {error && <Notice kind="error">{error}</Notice>}
                <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                  <Button variant="ghost" disabled={busy} onClick={() => void handleLogout()}>
                    {tr('Sign out', '退出账号')}
                  </Button>
                  <Button disabled={busy} onClick={() => void handleSync()}>
                    {busy ? tr('Syncing…', '同步中…') : tr('Sync now', '立即同步')}
                  </Button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div style={{ display: 'grid', gap: 12 }}>
            <div style={{ display: 'flex', gap: 8 }}>
              <Button
                type="button"
                size="sm"
                variant={mode === 'login' ? 'default' : 'outline'}
                disabled={busy}
                onClick={() => {
                  setMode('login');
                  setError('');
                }}
              >
                {tr('Sign in', '账号登录')}
              </Button>
              <Button
                type="button"
                size="sm"
                variant={mode === 'redeem' ? 'default' : 'outline'}
                disabled={busy}
                onClick={() => {
                  setMode('redeem');
                  setError('');
                }}
              >
                {tr('Activation code', '激活码开通')}
              </Button>
            </div>
            <form
              className="form"
              style={{ display: 'grid', gap: 10 }}
              onSubmit={(event) =>
                void (mode === 'login' ? handleLogin(event) : handleRedeem(event))
              }
            >
              <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
                {tr('Platform URL', '平台地址')}
                <Input
                  value={platformUrl}
                  onChange={(event) => setPlatformUrl(event.target.value)}
                  placeholder="https://platform.example.com"
                  disabled={busy}
                  required
                />
              </label>
              {mode === 'redeem' && (
                <>
                  <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
                    {tr('Activation or seat invite code', '企业激活码 / 席位邀请码')}
                    <Input
                      value={code}
                      onChange={(event) => setCode(event.target.value)}
                      placeholder="NOD-DEMO-2027"
                      disabled={busy}
                      required
                    />
                  </label>
                  <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
                    {tr('Your name', '姓名')}
                    <Input
                      value={displayName}
                      onChange={(event) => setDisplayName(event.target.value)}
                      placeholder={tr('Alex Chen', '张经理')}
                      disabled={busy}
                      required
                    />
                  </label>
                  <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
                    {tr(
                      'Company / workspace name (optional when joining)',
                      '企业 / 团队名称（可选，加入已有团队留空）',
                    )}
                    <Input
                      value={tenantName}
                      onChange={(event) => setTenantName(event.target.value)}
                      placeholder={tr('Acme Supply Co.', '示例商贸有限公司')}
                      disabled={busy}
                    />
                  </label>
                </>
              )}
              <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
                {tr('Email', '账号邮箱')}
                <Input
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="demo@customer.local"
                  disabled={busy}
                  required
                />
              </label>
              <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
                {mode === 'redeem'
                  ? tr('Password (8+ characters)', '设置密码（至少 8 位）')
                  : tr('Password', '密码')}
                <Input
                  type="password"
                  minLength={mode === 'redeem' ? 8 : undefined}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  disabled={busy}
                  required
                />
              </label>
              {error && <Notice kind="error">{error}</Notice>}
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => onOpenChange(false)}
                >
                  {tr('Cancel', '取消')}
                </Button>
                <Button
                  type="submit"
                  disabled={
                    busy ||
                    !platformUrl.trim() ||
                    !email.trim() ||
                    !password ||
                    (mode === 'redeem' && (!code.trim() || !displayName.trim()))
                  }
                >
                  {busy
                    ? mode === 'redeem'
                      ? tr('Activating & syncing…', '激活并同步…')
                      : tr('Signing in & syncing…', '登录并同步…')
                    : mode === 'redeem'
                      ? tr('Activate & sync', '激活并同步助手')
                      : tr('Sign in & sync', '登录并同步助手')}
                </Button>
              </div>
            </form>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
