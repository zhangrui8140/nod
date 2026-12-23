import { useEffect, useState, type FormEvent } from 'react';
import type { PlatformAccountState } from '../../shared/platform-contracts';
import { api, errorMessage } from '../lib/api';
import { botsChanged, toast } from '../lib/bots';
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle, Input, Notice } from './ui';

export default function PlatformAccountDialog({
  open,
  onOpenChange,
  onSynced,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  onSynced?(state: PlatformAccountState): void;
}) {
  const [state, setState] = useState<PlatformAccountState | null>(null);
  const [platformUrl, setPlatformUrl] = useState('http://127.0.0.1:4410');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    void api<PlatformAccountState>('/api/platform')
      .then((next) => {
        setState(next);
        if (next.platformUrl) setPlatformUrl(next.platformUrl);
      })
      .catch((cause) => setError(errorMessage(cause)));
  }, [open]);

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
      toast(`已同步 ${next.subscriptionCount} 个订阅助手`);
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
      botsChanged();
      toast(`同步完成：${next.subscriptionCount} 个订阅助手`);
      onSynced?.(next);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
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
        syncedAt: null,
        subscriptionCount: 0,
      };
      setState(next);
      botsChanged();
      toast('已退出助手平台账号');
      onSynced?.(next);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="new-bot-dialog">
        <DialogTitle>助手平台账号</DialogTitle>
        <DialogDescription>
          登录 Nod 助手平台账号，自动同步已订阅的领域助手（无需自行配置大模型 Key）。
        </DialogDescription>
        {state?.connected && state.user ? (
          <div style={{ display: 'grid', gap: 12 }}>
            <div style={{ fontSize: 13, lineHeight: 1.6 }}>
              <div>
                <strong>{state.user.name}</strong> ({state.user.email})
              </div>
              <div>平台地址：{state.platformUrl}</div>
              <div>已同步助手：{state.subscriptionCount} 个</div>
              {state.syncedAt && <div>上次同步：{new Date(state.syncedAt).toLocaleString()}</div>}
            </div>
            {error && <Notice kind="error">{error}</Notice>}
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <Button variant="ghost" disabled={busy} onClick={() => void handleLogout()}>
                退出账号
              </Button>
              <Button disabled={busy} onClick={() => void handleSync()}>
                {busy ? '同步中…' : '立即同步'}
              </Button>
            </div>
          </div>
        ) : (
          <form
            className="form"
            style={{ display: 'grid', gap: 10 }}
            onSubmit={(event) => void handleLogin(event)}
          >
            <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
              平台地址
              <Input
                value={platformUrl}
                onChange={(event) => setPlatformUrl(event.target.value)}
                placeholder="https://platform.example.com"
                disabled={busy}
                required
              />
            </label>
            <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
              账号邮箱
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
              密码
              <Input
                type="password"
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
                取消
              </Button>
              <Button
                type="submit"
                disabled={busy || !platformUrl.trim() || !email.trim() || !password}
              >
                {busy ? '登录并同步…' : '登录并同步助手'}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
