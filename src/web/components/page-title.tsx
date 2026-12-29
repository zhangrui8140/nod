import { sidebarItems } from '../lib/navigation';
import { useLanguage } from '../hooks/use-language';

const zhLabels: Record<string, string> = {
  '/artifacts': '产物',
  '/tasks': '定时任务',
  '/apps': '应用',
  '/channels': '消息渠道',
  '/usage': '用量',
  '/vault': '密码库',
};

export function PageHeader({ path }: { path: string }) {
  const { tr } = useLanguage();
  const item = sidebarItems.find((entry) => entry.path === path && entry.path !== '/');
  if (!item) return null;
  const label = zhLabels[path] ? tr(item.label, zhLabels[path]) : item.label;
  const subtitle =
    path === '/tasks' ? tr('Every schedule in one place.', '所有定时任务汇总于此。') : '';
  return (
    <header className="chat-header page-header">
      <div className="chat-header-copy">
        <h1>{label}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
    </header>
  );
}
