import { useEffect, useMemo, useRef, useState } from 'react';
import type { AppState, Artifact, Message, MessageHistoryPage } from '../../shared/contracts';
import { formatPanelActionMessage, type PanelAction } from '../../shared/panel-action';
import { api, errorMessage } from '../lib/api';
import { useArtifactDrawer } from '../components/artifact-context';
import { useLanguage } from '../hooks/use-language';
import { Button, Notice } from '../components/ui';
import { ChatTop } from '../components/bots';
import { ChatBot, type Bot } from '../lib/bots';
import { streamsForChat, type ActiveStream } from '../lib/streams';
import { Chat } from './chat';

const loadedPages = new Map<string, MessageHistoryPage>();

export function BotChat({
  bot,
  ownerId,
  state,
  streams,
  onMessagesLoaded,
  connected,
  refresh,
  visible,
  covered = false,
  onNavigate,
  onRead,
  onFeedback,
  focusMessageId,
  onReturnToMemory,
  requestedMessage,
  onRequestHandled,
  requestedAttachment,
  onAttachmentHandled,
}: {
  bot: Bot;
  ownerId: string;
  state: AppState;
  streams: Record<string, ActiveStream>;
  onMessagesLoaded?(messages: Message[], settledTurnIds: string[]): void;
  connected?: boolean;
  refresh(): Promise<void>;
  visible: boolean;
  covered?: boolean;
  onNavigate(path: string): void;
  onRead(chatId: string, at: string): void;
  onFeedback?(): void;
  focusMessageId?: string;
  onReturnToMemory?(): void;
  requestedMessage?: { id: string; text: string };
  onRequestHandled?(id: string): void;
  requestedAttachment?: { id: string; artifact: Artifact };
  onAttachmentHandled?(id: string): void;
}) {
  const { tr } = useLanguage();
  const [page, setPage] = useState<MessageHistoryPage | null>(
    () => loadedPages.get(bot.id) ?? null,
  );
  const [failure, setFailure] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [tools, setTools] = useState<HTMLDivElement | null>(null);
  const [pendingAction, setPendingAction] = useState<PanelAction | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const drawer = useArtifactDrawer();
  const autoOpenedFor = useRef<string | null>(null);
  const inactiveSubscription = Boolean(bot.managed && bot.subscriptionStatus !== 'active');

  async function dispatchPanelAction(action: PanelAction) {
    if (inactiveSubscription || actionBusy) return;
    setActionBusy(true);
    try {
      const formatted = formatPanelActionMessage(action);
      await api('/api/messages', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          botId: bot.id,
          displayText: formatted.displayText,
          text: formatted.text,
          attachmentIds: [],
        }),
      });
      await refresh();
    } catch (cause) {
      setFailure(errorMessage(cause));
    } finally {
      setActionBusy(false);
      setPendingAction(null);
    }
  }

  async function sendQuickPrompt(prompt: string) {
    if (inactiveSubscription || actionBusy) return;
    setActionBusy(true);
    try {
      await api('/api/messages', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ botId: bot.id, text: prompt, attachmentIds: [] }),
      });
      await refresh();
    } catch (cause) {
      setFailure(errorMessage(cause));
    } finally {
      setActionBusy(false);
    }
  }

  useEffect(() => {
    if (!visible || !bot.managed || !bot.defaultArtifactId) return;
    if (autoOpenedFor.current === bot.id) return;
    autoOpenedFor.current = bot.id;
    drawer.open(bot.defaultArtifactId);
  }, [visible, bot.id, bot.managed, bot.defaultArtifactId, drawer]);

  useEffect(() => {
    if (!visible || !bot.managed) return;
    const onPanelAction = (event: Event) => {
      const detail = (event as CustomEvent<PanelAction>).detail;
      if (!detail || inactiveSubscription) return;
      if (detail.mode === 'query') void dispatchPanelAction(detail);
      else setPendingAction(detail);
    };
    window.addEventListener('nod:panel-action', onPanelAction);
    return () => window.removeEventListener('nod:panel-action', onPanelAction);
  }, [visible, bot.id, bot.managed, inactiveSubscription, actionBusy]);
  const request = useRef(0);
  const chatTurns = state.turns.filter((turn) => turn.botId === bot.id);
  const passTargets = new Set(
    (page?.messages ?? []).flatMap((message) =>
      message.presentation?.type === 'pass' && !message.passed ? [message.presentation.botId] : [],
    ),
  );
  const passedTurns = passTargets.size
    ? state.turns
        .filter((turn) => turn.botId && passTargets.has(turn.botId))
        .map((turn) => turn.id)
        .join()
    : '';
  const version = `${chatTurns.map((turn) => `${turn.id}${turn.status}`).join()}:${passedTurns}:${bot.status}:${bot.latestReply?.id ?? ''}:${bot.lastMessage?.text ?? ''}:${bot.question ?? ''}`;
  const onLoaded = useRef(onMessagesLoaded);
  onLoaded.current = onMessagesLoaded;
  const activeTurnIds = useRef(new Set<string>());
  activeTurnIds.current = new Set(
    chatTurns
      .filter((turn) => turn.status === 'queued' || turn.status === 'running')
      .map((turn) => turn.id),
  );
  const activeStreams = useRef(streams);
  activeStreams.current = streams;
  useEffect(() => {
    const current = ++request.current;
    void api<MessageHistoryPage>(`/api/bots/${bot.id}/messages`)
      .then((next) => {
        if (request.current !== current) return;
        const settledTurnIds = Object.values(activeStreams.current)
          .filter((stream) => stream.botId === bot.id && !activeTurnIds.current.has(stream.turnId))
          .map((stream) => stream.turnId);
        onLoaded.current?.(next.messages, settledTurnIds);
        loadedPages.set(bot.id, next);
        setPage(next);
        setFailure('');
      })
      .catch((cause) => {
        if (request.current === current) setFailure(errorMessage(cause));
      });
  }, [bot.id, version, attempt]);
  const latest = page?.messages.at(-1)?.createdAt;
  useEffect(() => {
    if (visible && !covered && latest) onRead(bot.id, latest);
  }, [visible, covered, latest, bot.id]);
  useEffect(() => {
    if (!visible) return;
    const leave = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      const busy = [
        ...document.querySelectorAll(
          '[role="dialog"],[role="menu"],.artifact-drawer,.bot-chat-route :is(.composer-reply,.composer.has-recording),#bot-panel:not(.bot-panel-closing)',
        ),
      ].some((element) => element.getClientRects().length);
      if (busy) return;
      const editor = document.querySelector('.bot-chat-route .composer-editor');
      if (editor?.textContent?.trim()) return;
      onNavigate('/');
    };
    window.addEventListener('keydown', leave, true);
    return () => window.removeEventListener('keydown', leave, true);
  }, [visible, onNavigate]);
  const scoped = useMemo<AppState>(
    () => ({
      ...state,
      messages: page?.messages ?? ([] as Message[]),
      turns: state.turns.filter((turn) => turn.botId === bot.id),
      hasEarlierMessages: page?.hasMore ?? false,
      hiddenMessageCount: 0,
      hiddenMessageIds: [],
      chatRecovery: undefined,
      planningTasks: false,
      tasks: state.tasks?.filter((task) => task.botId === bot.id),
      verificationRequests: state.verificationRequests?.filter(
        (request) => request.botId === bot.id,
      ),
      activity: state.activity?.filter((item) => item.botId === bot.id),
    }),
    [state, page, bot.id],
  );
  const chatStreams = useMemo(() => streamsForChat(streams, bot.id), [streams, bot.id]);
  return (
    <div className="bot-chat-route chat-surface">
      <ChatTop bot={bot} toolsRef={setTools} />
      {inactiveSubscription && (
        <div style={{ padding: '8px 16px' }}>
          <Notice>
            {tr(
              'This subscribed assistant has expired or is paused. Historical messages and workbench artifacts remain readable; renew the subscription to continue chatting.',
              '该订阅助手已到期或暂停，历史对话与工作台文件仍可查阅，续订后可继续交互。',
            )}
          </Notice>
        </div>
      )}
      {pendingAction && (
        <div
          style={{
            margin: '8px 16px 0',
            padding: '10px 12px',
            borderRadius: 10,
            border: '1px solid var(--border, #d0d5dd)',
            background: 'var(--surface, #fff)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            fontSize: 13,
          }}
        >
          <span>
            {tr(
              `Workbench requests action: ${pendingAction.title}`,
              `工作台请求执行：${pendingAction.title}`,
            )}
          </span>
          <span style={{ display: 'flex', gap: 8 }}>
            <Button
              size="sm"
              variant="ghost"
              disabled={actionBusy}
              onClick={() => setPendingAction(null)}
            >
              {tr('Cancel', '取消')}
            </Button>
            <Button
              size="sm"
              disabled={actionBusy}
              onClick={() => void dispatchPanelAction(pendingAction)}
            >
              {actionBusy ? tr('Submitting…', '提交中…') : tr('Confirm', '确认提交')}
            </Button>
          </span>
        </div>
      )}
      {bot.managed && !inactiveSubscription && Boolean(bot.quickActions?.length) && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, padding: '6px 16px 0' }}>
          {bot.quickActions!.map((qa) => (
            <Button
              key={qa.id}
              size="sm"
              variant="outline"
              disabled={actionBusy}
              onClick={() => void sendQuickPrompt(qa.prompt)}
            >
              {qa.label}
            </Button>
          ))}
        </div>
      )}
      {!page && failure && (
        <div className="initial-loading">
          <Notice>{failure}</Notice>
          <Button variant="outline" onClick={() => setAttempt((value) => value + 1)}>
            {tr('Try again', '重试')}
          </Button>
        </div>
      )}
      {(page || !failure) && (
        <ChatBot.Provider value={bot.id}>
          <Chat
            key={bot.id}
            chat={bot}
            ownerId={ownerId}
            state={scoped}
            streams={chatStreams}
            connected={connected}
            refresh={refresh}
            visible={visible}
            toolbarActions={tools}
            readUnavailable
            initialFocusMessageId={focusMessageId}
            onReturnToMemory={onReturnToMemory}
            onFeedback={onFeedback}
            requestedMessage={requestedMessage}
            onRequestHandled={onRequestHandled}
            requestedAttachment={requestedAttachment}
            onAttachmentHandled={onAttachmentHandled}
          />
        </ChatBot.Provider>
      )}
    </div>
  );
}
