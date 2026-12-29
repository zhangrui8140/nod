export type LanguagePreference = 'system' | 'en' | 'zh-CN';
export type ResolvedLanguage = 'en' | 'zh-CN';

export const languagePreferences: readonly LanguagePreference[] = ['system', 'en', 'zh-CN'];

export function isLanguagePreference(value: unknown): value is LanguagePreference {
  return value === 'system' || value === 'en' || value === 'zh-CN';
}

export function resolveLanguage(
  preference: LanguagePreference | undefined | null,
  systemLocales: readonly (string | undefined | null)[] = [],
): ResolvedLanguage {
  if (preference === 'zh-CN' || preference === 'en') return preference;
  for (const locale of systemLocales) {
    if (typeof locale === 'string' && locale.trim().toLowerCase().startsWith('zh')) return 'zh-CN';
  }
  return 'en';
}

export function tr(lang: ResolvedLanguage, en: string, zh: string): string {
  return lang === 'zh-CN' ? zh : en;
}

export function formatMessage(template: string, params?: Record<string, string | number>): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, key) =>
    Object.hasOwn(params, key) ? String(params[key]) : match,
  );
}

export const messages = {
  'nav.artifacts': ['Artifacts', '产物'],
  'nav.scheduled': ['Scheduled', '定时任务'],
  'nav.apps': ['Apps', '应用'],
  'nav.channels': ['Channels', '消息渠道'],
  'nav.usage': ['Usage', '用量'],
  'nav.vault': ['Vault', '密码库'],
  'nav.settings': ['Settings', '设置'],
  'nav.chats': ['Chats', '会话'],
  'nav.newBot': ['New nod', '新建助手'],
  'nav.askAnything': ['Ask me anything', '随时问我'],
  'nav.working': ['Working', '处理中'],
  'nav.unread': ['Unread', '未读'],
  'nav.needsYou': ['Needs you', '待你处理'],
  'nav.sidebar': ['Sidebar', '侧边栏'],
  'nav.resizeSidebar': ['Resize sidebar', '调整侧边栏宽度'],
  'settings.title': ['Settings', '设置'],
  'settings.sections': ['Settings sections', '设置分类'],
  'settings.general': ['General', '通用'],
  'settings.notifications': ['Notifications', '通知'],
  'settings.models': ['Models', '模型'],
  'settings.voice': ['Voice & audio', '语音与音频'],
  'settings.memory': ['Memory', '记忆'],
  'settings.skills': ['Skills', '技能'],
  'settings.computer': ['Computer use', '电脑操控'],
  'settings.privacy': ['Privacy & data', '隐私与数据'],
  'settings.usage': ['Usage', '用量与账单'],
  'settings.vault': ['Vault', '密码库'],
  'settings.needsAttention': ['Needs attention', '需要处理'],
  'settings.language': ['Language', '语言'],
  'language.system': ['System', '跟随系统'],
  'language.en': ['English', 'English'],
  'language.zh-CN': ['简体中文', '简体中文'],
  'theme.light': ['Light', '浅色'],
  'theme.dark': ['Dark', '深色'],
  'theme.system': ['System', '跟随系统'],
  'status.queued': ['Queued', '排队中'],
  'status.running': ['Working', '处理中'],
  'status.waiting': ['Needs your input', '等待你的输入'],
  'status.succeeded': ['Done', '已完成'],
  'status.failed': ['Could not finish', '未能完成'],
  'status.cancelled': ['Stopped', '已停止'],
} as const;

export type MessageKey = keyof typeof messages;

export function translate(
  lang: ResolvedLanguage,
  key: MessageKey,
  params?: Record<string, string | number>,
): string {
  return formatMessage(messages[key][lang === 'zh-CN' ? 1 : 0], params);
}
