export interface PanelAction {
  type: 'nod:panel-action';
  action: string;
  title: string;
  mode: 'query' | 'submit';
  params: Record<string, unknown>;
}

export function parsePanelAction(value: unknown): PanelAction | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (raw.type !== 'nod:panel-action') return null;
  const action = typeof raw.action === 'string' ? raw.action.trim() : '';
  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  const mode = raw.mode;
  if (!action || action.length > 80) return null;
  if (!title || title.length > 160) return null;
  if (mode !== 'query' && mode !== 'submit') return null;
  const params = raw.params === undefined ? {} : raw.params;
  if (!params || typeof params !== 'object' || Array.isArray(params)) return null;
  return {
    type: 'nod:panel-action',
    action,
    title,
    mode,
    params: params as Record<string, unknown>,
  };
}

export function formatPanelActionMessage(input: PanelAction): {
  displayText: string;
  text: string;
} {
  const safe = parsePanelAction(input);
  if (!safe) throw new Error('Invalid panel action payload.');
  return {
    displayText: `[工作台] ${safe.title}`,
    text: `Please execute workbench action "${safe.action}" (${safe.title}) with parameters: ${JSON.stringify(safe.params)} and refresh the workbench HTML artifact if data changed.`,
  };
}
