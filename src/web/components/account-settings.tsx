import { focusMessage } from '../lib/bots';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { ArrowUpRight } from './icons';
import type { AccountControls, AccountTab } from './account-menu';
import { Switch } from './check-controls';
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle, Notice } from './ui';
import { DataSharing } from './data-sharing';
import { SettingRow } from './setting-row';
import { LocalFilesSettings } from './local-files-settings';
import { ChromeBrowserSettings } from './chrome-browser-settings';
import { ComputerUseSettings } from './computer-use-settings';
import { ModelSettings } from './models';
import { VoiceSettings } from './voice-settings';
import { Memory, type MemoryNavigationState } from '../pages/memory';
import { GeneralPreferences, QuietHours } from './settings-preferences';
import { SettingsDraftContext, useSettingsDrafts } from './settings-drafts';
import { BrowserNotificationSettings } from './browser-notifications';
import { useDesktopSettings } from './desktop-settings';
import {
  desktopRuntimeAvailable,
  desktopSettingsAvailable,
  removeDesktopData,
} from '../lib/desktop';
import { guardNavigation, navigate } from '../lib/navigation';
import { SettingsNav } from './settings-nav';
import { captureAnalytics, type AnalyticsProperties } from '../lib/analytics';
import { errorMessage } from '../lib/api';
import { useLanguage } from '../hooks/use-language';

import { isSettingsPage, settingsSections } from '../lib/settings-sections';

const Usage = lazy(() =>
  Promise.all([
    import('../pages/usage'),
    import('../pages/usage.css'),
    import('./workspace-command.css'),
    import('./vault-details.css'),
  ]).then(([m]) => ({ default: m.Usage })),
);
const Vault = lazy(() =>
  Promise.all([
    import('../pages/vault'),
    import('../pages/usage.css'),
    import('./vault-details.css'),
  ]).then(([m]) => ({ default: m.Vault })),
);

export function AccountSettings({
  account,
  open,
  initialTab,
  openRequest,
  onOpenChange,
  onSection,
  onReplayOnboarding,
  onOpenSource,
}: {
  account: AccountControls;
  open: boolean;
  initialTab: AccountTab;
  openRequest: number;
  onOpenChange(open: boolean): void;
  onSection(tab: AccountTab, trigger?: HTMLElement): void;
  onReplayOnboarding?(): void;
  onOpenSource?(messageId: string, botId?: string): void;
}) {
  const id = useId();
  const { tr } = useLanguage();
  const desktop = desktopSettingsAvailable();
  const native = useDesktopSettings(desktop && open);
  const { drafts, register } = useSettingsDrafts();
  const selected =
    settingsSections.find((section) => section.label === initialTab) ?? settingsSections[0];
  const section = selected.id;
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [review, setReview] = useState(false);
  const [error, setError] = useState('');
  const [privacyError, setPrivacyError] = useState('');
  const [removing, setRemoving] = useState(false);
  const [skillImport, setSkillImport] = useState(0);
  const [pagesVisited, setPagesVisited] = useState(false);
  if (!pagesVisited && (section === 'usage' || section === 'vault')) setPagesVisited(true);
  const content = useRef<HTMLDivElement | null>(null);
  const reviewTitle = useRef<HTMLHeadingElement>(null);
  const exitAction = useRef<(() => void) | null>(null);
  const memorySourceView = useRef<{ ownerId: string; view: MemoryNavigationState } | null>(null);
  const allowExit = useRef(false);
  const active = useRef(true);
  const current = useRef({ drafts, busy: false });
  const busy =
    saving ||
    voiceBusy ||
    native.busy ||
    account.saving ||
    removing ||
    drafts.some((draft) => draft.busy);
  current.current = { drafts, busy };
  const changed = drafts.filter((draft) => draft.changes.length);
  const changes = changed.flatMap((draft) => draft.changes);
  const recorded = useRef('');
  const runExit = useCallback((action: () => void) => {
    allowExit.current = true;
    action();
    queueMicrotask(() => {
      allowExit.current = false;
    });
  }, []);
  const requestExit = useCallback(
    (action: () => void) => {
      if (current.current.busy) {
        setError(tr('Wait for the current change to finish.', '请等待当前更改完成。'));
        return false;
      }
      if (current.current.drafts.some((draft) => draft.changes.length)) {
        exitAction.current = action;
        setReview(true);
        return false;
      }
      runExit(action);
      return true;
    },
    [runExit],
  );
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  useEffect(() => {
    if (!open) return;
    return guardNavigation((path, proceed) => {
      if (allowExit.current || isSettingsPage(path.split(/[?#]/, 1)[0])) return true;
      if (!current.current.busy && !current.current.drafts.some((draft) => draft.changes.length))
        return true;
      requestExit(proceed);
      return false;
    });
  }, [open, requestExit]);
  useEffect(() => {
    const unload = (event: BeforeUnloadEvent) => {
      if (
        open &&
        (current.current.busy || current.current.drafts.some((draft) => draft.changes.length))
      )
        event.preventDefault();
    };
    window.addEventListener('beforeunload', unload);
    return () => window.removeEventListener('beforeunload', unload);
  }, [open]);
  useLayoutEffect(() => {
    if (!open) {
      setReview(false);
      exitAction.current = null;
      return;
    }
    setError('');
    memorySourceView.current = null;
    const frame = requestAnimationFrame(() => {
      content.current?.scrollTo({ top: 0 });
      document.getElementById(`${id}-${selected.id}`)?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [open, selected.id, openRequest]);
  useEffect(() => {
    if (!open) return;
    const key = `${openRequest}:${section}`;
    if (recorded.current === key || section === 'usage' || section === 'vault') return;
    recorded.current = key;
    captureAnalytics('settings_viewed', {
      tab: section as AnalyticsProperties<'settings_viewed'>['tab'],
    });
  }, [open, openRequest, section]);
  async function saveAll(leave: boolean) {
    if (current.current.busy) return;
    const pending = current.current.drafts.filter((draft) => draft.changes.length);
    setSaving(true);
    setError('');
    let success = true;
    for (const draft of pending) {
      const latest = current.current.drafts.find((entry) => entry.id === draft.id);
      if (!latest || latest.revision !== draft.revision) {
        if (latest?.changes.length) success = false;
        continue;
      }
      try {
        if (!(await draft.save())) success = false;
      } catch (cause) {
        success = false;
        if (active.current) setError(errorMessage(cause));
      }
    }
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    if (!active.current) return;
    setSaving(false);
    if (!success || current.current.drafts.some((draft) => draft.changes.length)) {
      setError(
        tr(
          'Some changes still need attention. Your edits are kept.',
          '部分更改仍需处理，已保留你的编辑内容。',
        ),
      );
      return;
    }
    setReview(false);
    if (leave && exitAction.current) {
      const action = exitAction.current;
      exitAction.current = null;
      runExit(action);
    }
  }
  function discardAll(leave: boolean) {
    if (current.current.busy) return;
    for (const draft of current.current.drafts) draft.discard();
    setError('');
    setReview(false);
    if (leave && exitAction.current) {
      const action = exitAction.current;
      exitAction.current = null;
      runExit(action);
    }
  }
  const source = (messageId: string, view: MemoryNavigationState, botId?: string) =>
    requestExit(() => {
      memorySourceView.current = { ownerId: account.user.id, view };
      if (onOpenSource) onOpenSource(messageId, botId);
      else focusMessage(messageId, botId);
    });
  return (
    <SettingsDraftContext.Provider value={register}>
      <Dialog
        open={open}
        onOpenChange={(next, details) => {
          if (next) return;
          if (
            (details.reason === 'escape-key' && details.event.defaultPrevented) ||
            !requestExit(() => onOpenChange(false))
          )
            details.cancel();
        }}
      >
        <DialogContent
          className="account-settings settings-dialog"
          initialFocus={() => document.getElementById(`${id}-${selected.id}`)}
          finalFocus={false}
        >
          <DialogTitle className="sr-only">{tr('Settings', '设置')}</DialogTitle>
          <SettingsNav active={section} onSection={onSection} />
          <div className="settings-main">
            <div className="settings-scroll" ref={content}>
              <div className="account-settings-body">
                {native.error && (
                  <Notice>
                    {native.error}
                    {!native.settings && (
                      <Button variant="ghost" size="sm" onClick={() => void native.refresh()}>
                        {tr('Try again', '重试')}
                      </Button>
                    )}
                  </Notice>
                )}
                <section
                  className="settings-category"
                  aria-labelledby={`${id}-general`}
                  hidden={section !== 'general'}
                >
                  <h2 id={`${id}-general`} tabIndex={-1}>
                    {tr('General', '通用')}
                  </h2>
                  <GeneralPreferences account={account} native={native} desktop={desktop} />
                  {onReplayOnboarding && (
                    <section className="account-region">
                      <SettingRow label={tr('Onboarding', '引导')}>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => requestExit(onReplayOnboarding)}
                        >
                          {tr('Replay onboarding', '重新运行引导')}
                        </Button>
                      </SettingRow>
                    </section>
                  )}
                </section>
                <section
                  className="settings-category"
                  aria-labelledby={`${id}-notifications`}
                  hidden={section !== 'notifications'}
                >
                  <h2 id={`${id}-notifications`} tabIndex={-1}>
                    {tr('Notifications', '通知')}
                  </h2>
                  {desktop ? (
                    <section className="account-region">
                      <SettingRow
                        label={tr('Notifications', '通知')}
                        description={tr(
                          'If they don’t appear, check your computer’s notification and Focus settings.',
                          '如果未收到通知，请检查系统的通知与专注模式设置。',
                        )}
                      >
                        <Switch
                          checked={native.settings?.notifications ?? false}
                          disabled={native.busy || !native.settings}
                          aria-label={tr('Notifications', '通知')}
                          onCheckedChange={(notifications) =>
                            void native.save({ notifications }).catch(() => {})
                          }
                        />
                      </SettingRow>
                      <SettingRow label={tr('Play a sound', '播放提示音')}>
                        <Switch
                          checked={native.settings?.notificationSound ?? false}
                          disabled={
                            native.busy || !native.settings || !native.settings.notifications
                          }
                          aria-label={tr('Play a sound', '播放提示音')}
                          onCheckedChange={(notificationSound) =>
                            void native.save({ notificationSound }).catch(() => {})
                          }
                        />
                      </SettingRow>
                    </section>
                  ) : (
                    <BrowserNotificationSettings ownerId={account.user.id} />
                  )}
                  <QuietHours />
                </section>
                <section
                  className="settings-category"
                  aria-labelledby={`${id}-models`}
                  hidden={section !== 'models'}
                >
                  <h2 id={`${id}-models`} tabIndex={-1}>
                    {tr('Models', '模型')}
                  </h2>
                  <ModelSettings />
                </section>
                <section
                  className="settings-category"
                  aria-labelledby={`${id}-voice`}
                  hidden={section !== 'voice'}
                >
                  <h2 id={`${id}-voice`} tabIndex={-1}>
                    {tr('Voice & audio', '语音与音频')}
                  </h2>
                  <VoiceSettings onBusyChange={setVoiceBusy} />
                </section>
                <section
                  className="settings-category settings-memory"
                  aria-labelledby={`${id}-memory`}
                  hidden={section !== 'memory'}
                >
                  <h2 id={`${id}-memory`} tabIndex={-1}>
                    {tr('Memory', '记忆')}
                  </h2>
                  <Memory
                    onDone={() => requestExit(() => onOpenChange(false))}
                    onOpenSource={source}
                    initialView={
                      memorySourceView.current?.ownerId === account.user.id
                        ? memorySourceView.current.view
                        : undefined
                    }
                    onOpenSkills={() => {
                      onSection('Skills');
                      setSkillImport((count) => count + 1);
                    }}
                  />
                </section>
                <section
                  className="settings-category settings-memory"
                  aria-labelledby={`${id}-skills`}
                  hidden={section !== 'skills'}
                >
                  <h2 id={`${id}-skills`} tabIndex={-1}>
                    {tr('Skills', '技能')}
                  </h2>
                  <Memory
                    section="skills"
                    importRequest={skillImport}
                    onDone={() => requestExit(() => onOpenChange(false))}
                  />
                </section>
                <section
                  className="settings-category"
                  aria-labelledby={`${id}-computer`}
                  hidden={section !== 'computer'}
                >
                  <h2 id={`${id}-computer`} tabIndex={-1}>
                    {tr('Computer use', '电脑操控')}
                  </h2>
                  <ComputerUseSettings />
                  <ChromeBrowserSettings />
                </section>
                {pagesVisited && (
                  <Suspense fallback={null}>
                    {(['usage', 'vault'] as const).map((page) => (
                      <section
                        key={page}
                        className="settings-category settings-page"
                        aria-labelledby={`${id}-${page}`}
                        hidden={section !== page}
                      >
                        <h2 id={`${id}-${page}`} tabIndex={-1}>
                          {page === 'usage' ? tr('Usage', '用量与账单') : tr('Vault', '密码库')}
                        </h2>
                        {page === 'usage' ? (
                          <Usage hidden={section !== 'usage'} />
                        ) : (
                          <Vault hidden={section !== 'vault'} />
                        )}
                      </section>
                    ))}
                  </Suspense>
                )}
                <section
                  className="settings-category settings-privacy"
                  aria-labelledby={`${id}-privacy`}
                  hidden={section !== 'privacy'}
                >
                  <h2 id={`${id}-privacy`} tabIndex={-1}>
                    {tr('Privacy & data', '隐私与数据')}
                  </h2>
                  <DataSharing
                    className="settings-data-sharing"
                    usage={account.usageData}
                    traces={account.traces}
                  />
                  <section className="account-region">
                    <SettingRow
                      label={tr('Share usage data', '共享使用数据')}
                      description={tr(
                        'Share how you use Nod, including your onboarding answers and your email if you gave it, without your messages or screen recordings.',
                        '共享你使用 Nod 的方式（包括引导回答及你提供的邮箱），不包含消息内容或屏幕录像。',
                      )}
                    >
                      <Switch
                        checked={account.usageData}
                        disabled={account.saving}
                        aria-label={tr('Share usage data', '共享使用数据')}
                        onCheckedChange={(usageData) => {
                          setPrivacyError('');
                          void account.onUsageData(usageData).catch((cause) => {
                            if (active.current) setPrivacyError(errorMessage(cause));
                          });
                        }}
                      />
                    </SettingRow>
                  </section>
                  {account.traces !== undefined && (
                    <section className="account-region">
                      <SettingRow
                        label={tr('Share conversation traces', '共享对话追踪记录')}
                        description={tr(
                          'Help improve replies. Kept for 14 days. Never used to train AI models.',
                          '帮助改进回复质量，保留 14 天，绝不用于训练 AI 模型。',
                        )}
                      >
                        <Switch
                          checked={account.traces}
                          disabled={account.saving}
                          aria-label={tr('Share conversation traces', '共享对话追踪记录')}
                          onCheckedChange={(traces) => {
                            setPrivacyError('');
                            void account.onTraces(traces).catch((cause) => {
                              if (active.current) setPrivacyError(errorMessage(cause));
                            });
                          }}
                        />
                      </SettingRow>
                    </section>
                  )}
                  <LocalFilesSettings />
                  {desktopRuntimeAvailable() && (
                    <section className="account-region">
                      <SettingRow
                        label={tr('Remove all data', '清除所有数据')}
                        description={tr(
                          'Erase the data on this computer and start setup again.',
                          '清除此电脑上的数据并重新开始引导。',
                        )}
                      >
                        <Button
                          variant="destructive"
                          disabled={busy}
                          onClick={() =>
                            requestExit(() => {
                              setRemoving(true);
                              setPrivacyError('');
                              void removeDesktopData()
                                .catch((cause) => {
                                  if (active.current) setPrivacyError(errorMessage(cause));
                                })
                                .finally(() => {
                                  if (active.current) setRemoving(false);
                                });
                            })
                          }
                        >
                          {tr('Remove all data', '清除所有数据')}
                        </Button>
                      </SettingRow>
                    </section>
                  )}
                  {privacyError && <Notice>{privacyError}</Notice>}
                </section>
              </div>
            </div>
            {(changes.length > 0 || error) && (
              <footer className="settings-save-bar">
                <div>
                  {error ? (
                    <p className="settings-save-error" role="alert">
                      {error}
                    </p>
                  ) : (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        exitAction.current = null;
                        setReview(true);
                      }}
                    >
                      {tr(
                        `${changes.length} unsaved ${changes.length === 1 ? 'change' : 'changes'}`,
                        `${changes.length} 项未保存更改`,
                      )}
                    </Button>
                  )}
                </div>
                {changes.length > 0 && (
                  <div className="settings-save-actions">
                    <Button variant="ghost" disabled={busy} onClick={() => discardAll(false)}>
                      {tr('Discard', '放弃更改')}
                    </Button>
                    <Button disabled={busy} onClick={() => void saveAll(false)}>
                      {saving ? tr('Saving…', '正在保存…') : tr('Save changes', '保存更改')}
                    </Button>
                  </div>
                )}
              </footer>
            )}
          </div>
          <Dialog
            open={open && review}
            onOpenChange={(next) => {
              if (!saving) {
                setReview(next);
                if (!next) exitAction.current = null;
              }
            }}
          >
            <DialogContent className="settings-review-dialog" initialFocus={reviewTitle}>
              <DialogTitle ref={reviewTitle} tabIndex={-1}>
                {exitAction.current
                  ? tr('Save your changes?', '是否保存更改？')
                  : tr('Unsaved changes', '未保存的更改')}
              </DialogTitle>
              <DialogDescription>
                {exitAction.current
                  ? tr('Review your edits before leaving Settings.', '离开设置前请确认你的修改。')
                  : tr('These changes haven’t been saved.', '以下更改尚未保存。')}
              </DialogDescription>
              <dl className="settings-change-list">
                {changes.map((change, index) => (
                  <div key={`${change.label}-${index}`}>
                    <dt>{change.label}</dt>
                    <dd>
                      <span>{change.before || tr('Not set', '未设置')}</span>
                      <ArrowUpRight size={14} aria-hidden="true" />
                      <strong>{change.after || tr('Not set', '未设置')}</strong>
                    </dd>
                  </div>
                ))}
              </dl>
              {error && <Notice>{error}</Notice>}
              <div className="dialog-actions">
                <Button
                  variant="ghost"
                  disabled={busy}
                  onClick={() => {
                    setReview(false);
                    exitAction.current = null;
                  }}
                >
                  {tr('Keep editing', '继续编辑')}
                </Button>
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => discardAll(Boolean(exitAction.current))}
                >
                  {tr('Discard', '放弃更改')}
                </Button>
                <Button disabled={busy} onClick={() => void saveAll(Boolean(exitAction.current))}>
                  {saving
                    ? tr('Saving…', '正在保存…')
                    : exitAction.current
                      ? tr('Save and continue', '保存并继续')
                      : tr('Save changes', '保存更改')}
                </Button>
              </div>
            </DialogContent>
          </Dialog>
        </DialogContent>
      </Dialog>
    </SettingsDraftContext.Provider>
  );
}
