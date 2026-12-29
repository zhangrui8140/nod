import { useCallback, useSyncExternalStore } from 'react';
import {
  changeLanguage,
  currentLanguage,
  currentLanguagePreference,
  subscribeLanguage,
} from '../lib/language-state';

export function useLanguage() {
  const lang = useSyncExternalStore(subscribeLanguage, currentLanguage, () => 'en' as const);
  const preference = useSyncExternalStore(
    subscribeLanguage,
    currentLanguagePreference,
    () => 'system' as const,
  );
  const tr = useCallback((en: string, zh: string) => (lang === 'zh-CN' ? zh : en), [lang]);
  return { lang, preference, isZh: lang === 'zh-CN', tr, setLanguage: changeLanguage };
}
