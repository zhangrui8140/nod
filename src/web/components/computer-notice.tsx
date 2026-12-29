import { useEffect, useState } from 'react';
import { Button } from './controls';
import { api } from '../lib/api';
import { useLanguage } from '../hooks/use-language';
import {
  chooseDesktopComputerFolder,
  desktopStatus,
  importDesktopRuntime,
  installDesktopWsl,
  resetDesktopComputer,
  retryDesktopComputer,
  subscribeDesktopStatus,
  type DesktopStatus,
} from '../lib/desktop';

export function ComputerNotice() {
  const { tr } = useLanguage();
  const [status, setStatus] = useState<DesktopStatus>();
  const [platformConnected, setPlatformConnected] = useState(false);
  const [dismissed, setDismissed] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string>();

  useEffect(() => {
    let received = false;
    const unsubscribe = subscribeDesktopStatus((value) => {
      received = true;
      setStatus(value);
    });
    void desktopStatus()
      ?.then((value) => {
        if (!received) setStatus(value);
      })
      .catch(() => {});
    return unsubscribe;
  }, []);

  useEffect(() => {
    let active = true;
    const loadPlatform = () => {
      void api<{ connected?: boolean }>('/api/platform')
        .then((account) => {
          if (active) setPlatformConnected(account?.connected === true);
        })
        .catch(() => {});
    };
    loadPlatform();
    window.addEventListener('nod:bots-changed', loadPlatform);
    return () => {
      active = false;
      window.removeEventListener('nod:bots-changed', loadPlatform);
    };
  }, []);

  const runtime = status?.runtime;
  const message = runtime?.message ?? '';
  if (status?.phase !== 'ready' || runtime?.phase !== 'error' || dismissed === message) return null;
  if (platformConnected && !runtime.needsStorage && !runtime.needsRuntimeArchive) return null;

  const [label, action] = runtime.needsWsl
    ? [tr('Install WSL', '安装 WSL'), installDesktopWsl]
    : runtime.needsStorage
      ? [tr('Choose folder', '选择目录'), chooseDesktopComputerFolder]
      : runtime.needsRuntimeArchive
        ? [tr('Choose Runtime pack', '选择运行时包'), importDesktopRuntime]
        : [tr('Try again', '重试'), retryDesktopComputer];

  const act = (action: () => Promise<unknown>) => {
    setBusy(true);
    setFailed(undefined);
    void action()
      .catch((error: Error) => setFailed(error.message))
      .finally(() => setBusy(false));
  };

  return (
    <aside
      className="desktop-update-toast"
      role="status"
      aria-label={tr('Private computer', '私有工作空间')}
    >
      <div className="desktop-update-toast-content">
        <strong>
          {tr('Nod’s browser and workspace aren’t available', 'Nod 的本地浏览器和工作空间不可用')}
        </strong>
        <p role="alert">{message}</p>
        <p>
          {tr('Chat, your apps and schedules keep working.', '对话、应用和定时任务仍可正常使用。')}
        </p>
        {failed && <p role="alert">{failed}</p>}
        <div className="desktop-update-toast-actions">
          <Button type="button" size="sm" disabled={busy} onClick={() => act(action)}>
            {busy ? tr('Please wait…', '请稍候…') : label}
          </Button>
          {runtime.needsComputerReset && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={() => act(resetDesktopComputer)}
            >
              {tr('Reset private computer…', '重置私有工作空间…')}
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => setDismissed(message)}
          >
            {tr('Not now', '暂不处理')}
          </Button>
        </div>
      </div>
    </aside>
  );
}
