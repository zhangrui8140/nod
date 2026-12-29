import { useEffect, useId, useRef, useState } from 'react';
import type { AccountPreferences, AccountTheme } from '../../shared/account';
import type { ModelsResponse } from '../../shared/models';
import type { HourCycle } from '../../shared/contracts';
import type { AccountControls } from './account-menu';
import type { useDesktopSettings } from './desktop-settings';
import { Minus, Monitor, Moon, Plus, Sun } from './icons';
import { Switch } from './check-controls';
import { Button, Loading, Notice, Toggle, ToggleGroup } from './ui';
import { SearchPicker } from './search-picker';
import { TimeZonePicker } from './time-zone-picker';
import { TimePicker } from './time-picker';
import { useSettingsDraft } from './settings-drafts';
import { SettingRow } from './setting-row';
import { usePageData } from '../hooks/use-page-data';
import { useLanguage } from '../hooks/use-language';
import { languagePreferences, type LanguagePreference } from '../../shared/i18n';
import { errorMessage } from '../lib/api';
import {
  desktopRuntimeAvailable,
  desktopZoomAvailable,
  getDesktopZoomFactor,
  setDesktopZoomFactor,
} from '../lib/desktop';
import { savePreferences } from '../lib/preferences';
import { localeRegion } from '../../shared/date-locale';
import { communityLinks, legalLinks } from '../../shared/onboarding';
import {
  dateFormatFrom,
  formatCalendarDate,
  formatClockTime,
  dayKey,
  formatTime,
  regionLocale,
  regions,
  useBrowserRegion,
  usesTwelveHourClock,
} from '../lib/date-format';

const clocks: Array<{ value: HourCycle; label: string }> = [
  { value: 'auto', label: 'Automatic' },
  { value: 'h12', label: '12-hour' },
  { value: 'h23', label: '24-hour' },
];
const regionLabels = {
  choose: 'Choose region',
  search: 'Search regions',
  placeholder: 'Search country or region',
  clear: 'Clear region search',
  list: 'Regions',
  empty: 'No regions found.',
};
const fontSizeSteps = [0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];

function FontSizeControls() {
  const id = useId();
  const { tr } = useLanguage();
  const [factor, setFactor] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const revision = useRef(0);
  useEffect(() => {
    let active = true;
    const refresh = () => {
      if (pending.current) return;
      const current = ++revision.current;
      void getDesktopZoomFactor().then(
        (value) => {
          if (active && revision.current === current) {
            setFactor(value);
            setError('');
          }
        },
        (cause) => {
          if (active && revision.current === current) {
            setFactor(null);
            setError(errorMessage(cause));
          }
        },
      );
    };
    refresh();
    window.addEventListener('resize', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      active = false;
      window.removeEventListener('resize', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, []);
  async function change(value: number) {
    if (pending.current) return;
    pending.current = true;
    const current = ++revision.current;
    setBusy(true);
    setError('');
    try {
      const saved = await setDesktopZoomFactor(value);
      if (revision.current === current) setFactor(saved);
    } catch (cause) {
      if (revision.current === current) {
        setError(errorMessage(cause));
        try {
          const actual = await getDesktopZoomFactor();
          if (revision.current === current) setFactor(actual);
        } catch {
          if (revision.current === current) setFactor(null);
        }
      }
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  const percent = factor === null ? null : Math.round(factor * 100);
  const smaller =
    percent === null
      ? undefined
      : [...fontSizeSteps].reverse().find((value) => Math.round(value * 100) < percent);
  const larger =
    percent === null ? undefined : fontSizeSteps.find((value) => Math.round(value * 100) > percent);
  return (
    <>
      <SettingRow className="account-font-size" label={tr('Font size', '字体大小')} labelId={id}>
        <div className="account-font-size-actions" role="group" aria-labelledby={id}>
          <div className="settings-segmented account-font-size-stepper">
            <Button
              type="button"
              size="icon"
              variant="ghost"
              aria-label={tr('Decrease font size', '减小字体大小')}
              disabled={busy || smaller === undefined}
              onClick={() => {
                if (smaller !== undefined) void change(smaller);
              }}
            >
              <Minus size={16} aria-hidden="true" />
            </Button>
            <output aria-live="polite">{percent === null ? '—' : `${percent}%`}</output>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              aria-label={tr('Increase font size', '增大字体大小')}
              disabled={busy || larger === undefined}
              onClick={() => {
                if (larger !== undefined) void change(larger);
              }}
            >
              <Plus size={16} aria-hidden="true" />
            </Button>
          </div>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-label={tr('Reset font size to 100%', '将字体大小重置为 100%')}
            disabled={busy || factor === null || Math.abs(factor - 1) < 0.001}
            onClick={() => void change(1)}
          >
            {tr('Reset', '重置')}
          </Button>
        </div>
      </SettingRow>
      {error && <Notice>{error}</Notice>}
    </>
  );
}

export function GeneralPreferences({
  account,
  native,
  desktop,
}: {
  account: AccountControls;
  native: ReturnType<typeof useDesktopSettings>;
  desktop: boolean;
}) {
  const {
    data,
    loading,
    error: loadError,
    refresh,
  } = usePageData<AccountPreferences>('/api/preferences');
  const { lang, preference: language, tr, setLanguage } = useLanguage();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const controller = useRef<AbortController | null>(null);
  const active = useRef(true);
  const id = useId();
  const detected = useBrowserRegion();
  const [example] = useState(() => new Date());
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      controller.current?.abort();
    };
  }, []);
  useSettingsDraft('general', { changes: [], busy, save: async () => !busy, discard: () => {} });
  async function save(change: Partial<AccountPreferences>) {
    if (controller.current) return;
    const request = new AbortController();
    controller.current = request;
    setBusy(true);
    setError('');
    try {
      await savePreferences(change, request.signal);
    } catch (cause) {
      if (!request.signal.aborted) setError(errorMessage(cause));
    } finally {
      if (controller.current === request) {
        controller.current = null;
        if (!request.signal.aborted) setBusy(false);
      }
    }
  }
  const theme = desktop ? native.settings?.theme : account.theme;
  const themeBusy = desktop ? native.busy || !native.settings : account.saving;
  const region = data ? (localeRegion(data.locale) ?? 'auto') : 'auto';
  const names = new Intl.DisplayNames([lang], { type: 'region' });
  const regionOptions = [
    {
      value: 'auto',
      label: tr(
        `Automatic (${names.of(detected) ?? detected})`,
        `自动（${names.of(detected) ?? detected}）`,
      ),
      keywords: `location ${detected}`,
    },
    ...[...new Set([region, detected, ...regions])]
      .filter((value) => value !== 'auto')
      .map((value) => ({ value, label: names.of(value) ?? value, keywords: value }))
      .sort((a, b) => a.label.localeCompare(b.label, lang)),
  ];
  const localizedRegionLabels = {
    choose: tr(regionLabels.choose, '选择地区'),
    search: tr(regionLabels.search, '搜索地区'),
    placeholder: tr(regionLabels.placeholder, '搜索国家或地区'),
    clear: tr(regionLabels.clear, '清除地区搜索'),
    list: tr(regionLabels.list, '地区'),
    empty: tr(regionLabels.empty, '未找到匹配地区。'),
  };
  const localizedClocks: Array<{ value: HourCycle; label: string }> = [
    { value: 'auto', label: tr('Automatic', '自动') },
    { value: 'h12', label: tr('12-hour', '12 小时制') },
    { value: 'h23', label: tr('24-hour', '24 小时制') },
  ];
  const format = data ? dateFormatFrom(data) : null;
  return (
    <>
      <section className="account-region" aria-labelledby={`${id}-appearance`}>
        <h3 id={`${id}-appearance`}>{tr('Appearance', '外观')}</h3>
        <SettingRow
          label={tr('Theme', '主题')}
          labelId={`${id}-theme`}
          description={tr(
            'Use light or dark colors, or follow your system setting.',
            '使用浅色或深色主题，或跟随系统设置。',
          )}
        >
          <ToggleGroup
            className="settings-segmented"
            aria-labelledby={`${id}-theme`}
            value={theme ? [theme] : ([] as AccountTheme[])}
            aria-busy={themeBusy || undefined}
            onValueChange={([value]) => {
              if (!value || themeBusy) return;
              setError('');
              void (desktop ? native.save({ theme: value }) : account.onTheme(value)).catch(
                (cause) => {
                  if (active.current) setError(errorMessage(cause));
                },
              );
            }}
          >
            {(['light', 'dark', 'system'] as AccountTheme[]).map((value) => {
              const Icon = value === 'system' ? Monitor : value === 'light' ? Sun : Moon;
              return (
                <Toggle key={value} value={value} render={<Button size="sm" variant="ghost" />}>
                  <Icon size={14} aria-hidden="true" />
                  {value === 'light'
                    ? tr('Light', '浅色')
                    : value === 'dark'
                      ? tr('Dark', '深色')
                      : tr('System', '跟随系统')}
                </Toggle>
              );
            })}
          </ToggleGroup>
        </SettingRow>
        <SettingRow
          label={tr('Language', '语言')}
          labelId={`${id}-language`}
          description={tr(
            'Choose the display language, or follow your system setting.',
            '选择界面显示语言，或跟随系统设置。',
          )}
        >
          <ToggleGroup
            className="settings-segmented"
            aria-labelledby={`${id}-language`}
            value={[language]}
            onValueChange={([value]) => {
              if (!value) return;
              setError('');
              void setLanguage(value as LanguagePreference).catch((cause) => {
                if (active.current) setError(errorMessage(cause));
              });
            }}
          >
            {languagePreferences.map((value) => (
              <Toggle key={value} value={value} render={<Button size="sm" variant="ghost" />}>
                {value === 'system'
                  ? tr('System', '跟随系统')
                  : value === 'en'
                    ? 'English'
                    : '简体中文'}
              </Toggle>
            ))}
          </ToggleGroup>
        </SettingRow>
        {desktop && desktopZoomAvailable() && <FontSizeControls />}
      </section>
      <section className="account-region" aria-labelledby={`${id}-date`}>
        <header className="settings-subheading">
          <h3 id={`${id}-date`}>{tr('Date & time', '日期与时间')}</h3>
          {format && (
            <time
              className="settings-date-example"
              dateTime={example.toISOString()}
              aria-label={tr('Date and time example', '日期与时间示例')}
            >
              <span>{formatCalendarDate(dayKey(example, format), format)}</span>
              <span>{formatTime(example, format)}</span>
            </time>
          )}
        </header>
        {data && format ? (
          <>
            <SettingRow
              label={tr('Region', '地区')}
              labelId={`${id}-region`}
              description={tr('Date and number formatting.', '用于日期与数字格式。')}
            >
              <SearchPicker
                value={region}
                options={regionOptions}
                labels={localizedRegionLabels}
                labelledBy={`${id}-region`}
                disabled={busy}
                onChange={(value) => {
                  if (value !== region)
                    void save({ locale: value === 'auto' ? null : regionLocale(value) });
                }}
              />
            </SettingRow>
            <SettingRow label={tr('Clock', '时钟格式')} labelId={`${id}-clock`}>
              <ToggleGroup
                className="settings-segmented"
                aria-labelledby={`${id}-clock`}
                value={[data.hourCycle]}
                disabled={busy}
                onValueChange={([value]) => {
                  if (value) void save({ hourCycle: value });
                }}
              >
                {localizedClocks.map((option) => (
                  <Toggle
                    key={option.value}
                    value={option.value}
                    render={<Button size="sm" variant="ghost" />}
                  >
                    {option.label}
                  </Toggle>
                ))}
              </ToggleGroup>
            </SettingRow>
            <SettingRow
              label={tr('Time zone', '时区')}
              labelId={`${id}-zone`}
              description={tr('Used for schedules and quiet hours.', '用于定时任务与免打扰时段。')}
            >
              <TimeZonePicker
                value={format.timeZone}
                labelledBy={`${id}-zone`}
                disabled={busy}
                onChange={(timeZone) => {
                  if (timeZone !== data.timeZone) void save({ timeZone });
                }}
              />
            </SettingRow>
          </>
        ) : loading ? (
          <Loading />
        ) : (
          <Notice>
            {loadError ||
              tr('Date and time settings could not be loaded.', '无法加载日期与时间设置。')}
            <Button variant="ghost" size="sm" onClick={() => void refresh()}>
              {tr('Try again', '重试')}
            </Button>
          </Notice>
        )}
      </section>
      {desktop && native.settings && (
        <section className="account-region" aria-labelledby={`${id}-desktop`}>
          <h3 id={`${id}-desktop`}>{tr('Desktop app', '桌面应用')}</h3>
          <SettingRow
            label={tr('Open at login', '开机自动启动')}
            description={tr(
              'Starts Nod in the background when you sign in.',
              '登录系统时在后台自动启动 Nod。',
            )}
          >
            <Switch
              checked={native.settings.launchAtLogin}
              disabled={native.busy}
              aria-label={tr('Open at login', '开机自动启动')}
              onCheckedChange={(launchAtLogin) =>
                void native.save({ launchAtLogin }).catch(() => {})
              }
            />
          </SettingRow>
          {desktopRuntimeAvailable() && (
            <SettingRow
              label={tr('Keep this computer awake when plugged in', '接通电源时保持电脑唤醒')}
              description={tr(
                'Schedules and phone messages keep working. The screen still turns off, and closing the lid still sleeps.',
                '保证定时任务和手机消息持续运行。屏幕仍会正常熄灭，合上盖子仍会休眠。',
              )}
            >
              <Switch
                checked={native.settings.keepAwake}
                disabled={native.busy}
                aria-label={tr(
                  'Keep this computer awake when plugged in',
                  '接通电源时保持电脑唤醒',
                )}
                onCheckedChange={(keepAwake) => void native.save({ keepAwake }).catch(() => {})}
              />
            </SettingRow>
          )}
        </section>
      )}
      <section className="account-region" aria-labelledby={`${id}-about`}>
        <h3 id={`${id}-about`}>{tr('About', '关于')}</h3>
        <SettingRow
          label={tr('Community', '社区')}
          description={
            lang === 'zh-CN' ? (
              <>
                在{' '}
                <a href={communityLinks.discord} target="_blank" rel="noreferrer">
                  Discord
                </a>{' '}
                与其他 Nod 用户交流，或在{' '}
                <a href={communityLinks.forum} target="_blank" rel="noreferrer">
                  n8n Labs 论坛
                </a>{' '}
                分享想法。
              </>
            ) : (
              <>
                Talk with other Nod users on{' '}
                <a href={communityLinks.discord} target="_blank" rel="noreferrer">
                  Discord
                </a>{' '}
                or share ideas in the{' '}
                <a href={communityLinks.forum} target="_blank" rel="noreferrer">
                  n8n Labs forum
                </a>
                .
              </>
            )
          }
        />
        <SettingRow
          label={tr('Legal', '法律条款')}
          description={
            <>
              <a href={legalLinks.terms} target="_blank" rel="noreferrer">
                {tr('Terms of Use', '使用条款')}
              </a>
              {' · '}
              <a href={legalLinks.privacy} target="_blank" rel="noreferrer">
                {tr('Privacy policy', '隐私政策')}
              </a>
            </>
          }
        />
      </section>
      {error && <Notice>{error}</Notice>}
    </>
  );
}

export function QuietHours() {
  const { tr } = useLanguage();
  const {
    data,
    loading,
    error: loadError,
    refresh,
  } = usePageData<AccountPreferences>('/api/preferences');
  const unpriced = usePageData<ModelsResponse>('/api/models').data?.unpricedPreparationModel;
  const [pending, setPending] = useState<Partial<AccountPreferences>>({});
  const [errors, setErrors] = useState<Partial<Record<keyof AccountPreferences, string>>>({});
  const active = useRef(true);
  const sequence = useRef(0);
  const latest = useRef<Partial<Record<keyof AccountPreferences, number>>>({});
  const waiting = useRef(new Map<keyof AccountPreferences, ReturnType<typeof setTimeout>>());
  const id = useId();
  useEffect(() => {
    active.current = true;
    const timers = waiting.current;
    return () => {
      active.current = false;
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);
  useSettingsDraft('quiet-hours', {
    changes: [],
    busy: Object.keys(pending).length > 0,
    save: async () => !Object.keys(pending).length,
    discard: () => {},
  });
  const draft = data && { ...data, ...pending };
  const format = data ? dateFormatFrom(data) : null;
  const error = Object.values(errors).find(Boolean) ?? '';
  function finish(keys: Array<keyof AccountPreferences>, request: number, message: string) {
    if (!active.current) return;
    const current = keys.filter(
      (key) => latest.current[key] === request && !waiting.current.has(key),
    );
    if (!current.length) return;
    setPending((values) =>
      Object.fromEntries(
        Object.entries(values).filter(
          ([key]) => !current.includes(key as keyof AccountPreferences),
        ),
      ),
    );
    setErrors((values) => {
      const nextErrors = { ...values };
      for (const key of current) {
        if (message) nextErrors[key] = message;
        else delete nextErrors[key];
      }
      return nextErrors;
    });
  }
  function send(next: Partial<AccountPreferences>) {
    const keys = Object.keys(next) as Array<keyof AccountPreferences>;
    const request = ++sequence.current;
    for (const key of keys) {
      latest.current[key] = request;
      waiting.current.delete(key);
    }
    savePreferences(next).then(
      () => finish(keys, request, ''),
      (cause) => finish(keys, request, errorMessage(cause)),
    );
  }
  function change(next: Partial<AccountPreferences>, delay = 0) {
    setPending((current) => ({ ...current, ...next }));
    const keys = Object.keys(next) as Array<keyof AccountPreferences>;
    for (const key of keys) clearTimeout(waiting.current.get(key));
    if (!delay) return send(next);
    const timer = setTimeout(() => send(next), delay);
    for (const key of keys) waiting.current.set(key, timer);
  }
  if (!data || !draft || !format)
    return loading ? (
      <Loading />
    ) : (
      <Notice>
        {loadError || tr('Quiet hours could not be loaded.', '无法加载免打扰时段设置。')}
        <Button variant="ghost" size="sm" onClick={() => void refresh()}>
          {tr('Try again', '重试')}
        </Button>
      </Notice>
    );
  return (
    <>
      <section className="account-region">
        <SettingRow
          label={tr('Automatic preparation', '自动预处理')}
          labelId={`${id}-preparation`}
          description={tr(
            'Prepare useful work from app changes. Spends from a $5 monthly allowance by default. Change it in Usage. Turning this off also pauses automatic email checks.',
            '根据应用变动自动准备工作内容。默认每月有 $5 额度，可在“用量”中调整。关闭此项也会暂停自动邮件检查。',
          )}
        >
          <Switch
            checked={!draft.proactivePaused}
            aria-labelledby={`${id}-preparation`}
            onCheckedChange={(enabled) => change({ proactivePaused: !enabled })}
          />
        </SettingRow>
        {!draft.proactivePaused && unpriced && (
          <Notice kind="info">
            {tr(
              `${unpriced} has no price, so automatic preparation can't stay within its allowance and doesn't run. In Models, choose a priced model or set a price for an OpenAI-compatible connection.`,
              `${unpriced} 未配置价格，无法在额度内运行自动预处理。请在“模型”中选择已定价的模型，或为 OpenAI 兼容连接设置价格。`,
            )}
          </Notice>
        )}
      </section>
      <section className="account-region account-quiet-hours">
        <SettingRow
          label={tr('Quiet hours', '免打扰时段')}
          labelId={`${id}-heading`}
          description={tr(
            'Pause routine preparation and notifications during these hours.',
            '在此时间段内暂停日常自动预处理与通知。',
          )}
        >
          <Switch
            checked={draft.quietHoursEnabled}
            aria-labelledby={`${id}-heading`}
            onCheckedChange={(quietHoursEnabled) => change({ quietHoursEnabled })}
          />
        </SettingRow>
        {draft.quietHoursEnabled && (
          <div
            className="account-quiet-times"
            data-cycle={usesTwelveHourClock(format) ? 'h12' : 'h23'}
          >
            <TimePicker
              id={`${id}-start`}
              label={tr('From', '开始')}
              format={format}
              value={draft.quietStart}
              onChange={(quietStart) => change({ quietStart }, 600)}
            />
            <TimePicker
              id={`${id}-end`}
              label={tr('Until', '结束')}
              format={format}
              value={draft.quietEnd}
              onChange={(quietEnd) => change({ quietEnd }, 600)}
            />
          </div>
        )}
        {error && <Notice>{error}</Notice>}
      </section>
    </>
  );
}
