import type { LanguagePreference, ResolvedLanguage } from '../../shared/i18n';
import {
  desktopPreferences,
  desktopSettingsAvailable,
  saveDesktopSettings,
  subscribeDesktopPreferences,
  type DesktopPreferences,
} from './desktop';

const storageKey = 'nod.language';
const changeEvent = 'nod:language';
let chosen: LanguagePreference | undefined;
let desktopPref: LanguagePreference | undefined;
let ready: Promise<DesktopPreferences | undefined> | undefined;

const valid = (v: unknown): v is LanguagePreference =>
  v === 'system' || v === 'en' || v === 'zh-CN';
const hasWin = () => typeof window !== 'undefined';
const isDesktop = () => hasWin() && desktopSettingsAvailable();
const locales = () =>
  typeof navigator === 'undefined'
    ? []
    : [...(Array.isArray(navigator.languages) ? navigator.languages : []), navigator.language];
const resolve = (p: LanguagePreference): ResolvedLanguage =>
  p === 'system'
    ? locales().some((l) => typeof l === 'string' && l.trim().toLowerCase().startsWith('zh'))
      ? 'zh-CN'
      : 'en'
    : p;
const saved = (): LanguagePreference | undefined => {
  if (!hasWin()) return;
  try {
    const v = window.localStorage.getItem(storageKey);
    return valid(v) ? v : undefined;
  } catch {
    return;
  }
};
const apply = (lang: ResolvedLanguage) => {
  if (typeof document !== 'undefined') document.documentElement.lang = lang;
  if (hasWin()) window.dispatchEvent(new Event(changeEvent));
};
const applyDesktop = (p: DesktopPreferences) => {
  if (!valid(p.language)) return;
  desktopPref = chosen = p.language;
  try {
    window.localStorage.setItem(storageKey, p.language);
  } catch {}
  apply(resolve(p.language));
};

export const currentLanguagePreference = (): LanguagePreference =>
  isDesktop() ? (desktopPref ?? chosen ?? 'system') : (chosen ?? saved() ?? 'system');

export const currentLanguage = (): ResolvedLanguage =>
  typeof document !== 'undefined' &&
  (document.documentElement.lang === 'zh-CN' || document.documentElement.lang === 'en')
    ? document.documentElement.lang
    : resolve(currentLanguagePreference());

export async function changeLanguage(language: LanguagePreference) {
  chosen = desktopPref = language;
  if (hasWin()) {
    try {
      window.localStorage.setItem(storageKey, language);
    } catch {}
  }
  apply(resolve(language));
  if (isDesktop()) {
    await (ready ?? Promise.resolve(undefined));
    const next = await saveDesktopSettings({ language }).catch(() => undefined);
    if (next && valid(next.language)) applyDesktop(next);
  }
}

export const subscribeLanguage = (listener: () => void) => {
  if (!hasWin()) return () => {};
  window.addEventListener(changeEvent, listener);
  return () => window.removeEventListener(changeEvent, listener);
};

export function initializeLanguage() {
  if (!hasWin()) return () => {};
  desktopPref = undefined;
  chosen = saved() ?? 'system';
  const update = () => apply(resolve(currentLanguagePreference()));
  update();
  let active = true;
  let rev = 0;
  const unsub = subscribeDesktopPreferences((p) => {
    rev++;
    if (active) applyDesktop(p);
  });
  ready = desktopPreferences()?.catch(() => undefined);
  void ready?.then((p) => p && active && rev === 0 && applyDesktop(p)).catch(() => {});
  const onStorage = (e: StorageEvent) => {
    if ((e.key !== storageKey && e.key !== null) || isDesktop()) return;
    chosen = saved() ?? 'system';
    update();
  };
  window.addEventListener('storage', onStorage);
  window.addEventListener('languagechange', update);
  return () => {
    active = false;
    unsub();
    window.removeEventListener('storage', onStorage);
    window.removeEventListener('languagechange', update);
  };
}
