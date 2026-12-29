import { useEffect, useRef, type MouseEvent } from 'react';
import { settingsSections } from '../lib/settings-sections';
import type { AccountTab } from './account-menu';
import {
  Bell,
  Brain,
  Gauge,
  KeyRound,
  ListChecks,
  Mic,
  Monitor,
  Settings,
  ShieldCheck,
  Vault,
} from './common-icons';
import { usePageData } from '../hooks/use-page-data';
import { useLanguage } from '../hooks/use-language';
import { modelsNeedAttention, type ModelsResponse } from '../../shared/models';

const plain = (event: MouseEvent) =>
  !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0);

const sectionIcons = {
  general: Settings,
  notifications: Bell,
  models: KeyRound,
  voice: Mic,
  memory: Brain,
  skills: ListChecks,
  computer: Monitor,
  privacy: ShieldCheck,
  usage: Gauge,
  vault: Vault,
};
const sections = settingsSections.map((item) => ({ ...item, icon: sectionIcons[item.id] }));
const groups = [
  sections.filter((item) => item.id !== 'usage' && item.id !== 'vault'),
  sections.filter((item) => item.id === 'usage' || item.id === 'vault'),
];

const sectionZh: Record<string, string> = {
  general: '通用',
  notifications: '通知',
  models: '模型',
  voice: '语音与音频',
  memory: '记忆',
  skills: '技能',
  computer: '电脑操控',
  privacy: '隐私与数据',
  usage: '用量与账单',
  vault: '密码库',
};

export function SettingsNav({
  active,
  onSection,
}: {
  active: string;
  onSection(tab: AccountTab, trigger: HTMLElement): void;
}) {
  const { tr } = useLanguage();
  const models = usePageData<ModelsResponse>('/api/models').data;
  const modelsAttention = !!models && modelsNeedAttention(models.connections);
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    nav.current
      ?.querySelector('[aria-current]')
      ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [active]);
  return (
    <nav ref={nav} className="settings-nav" aria-label={tr('Settings sections', '设置分类')}>
      {groups.map((group, index) => (
        <ul key={index} className={index ? 'settings-nav-ruled' : undefined}>
          {group.map((item) => (
            <li key={item.id}>
              <a
                href={item.path}
                className="settings-nav-item"
                aria-current={active === item.id ? 'true' : undefined}
                onClick={(event) => {
                  if (!plain(event)) return;
                  event.preventDefault();
                  onSection(item.label, event.currentTarget);
                }}
              >
                <item.icon size={16} aria-hidden="true" />
                <span>{tr(item.label, sectionZh[item.id] ?? item.label)}</span>
                {item.id === 'models' && modelsAttention && (
                  <span className="settings-nav-attention">
                    <span className="sr-only">{tr('Needs attention', '需要处理')}</span>
                  </span>
                )}
              </a>
            </li>
          ))}
        </ul>
      ))}
    </nav>
  );
}
