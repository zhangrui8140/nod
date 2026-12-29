import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import type {
  ChannelAssistantOption,
  ChannelLinkStatus,
  ChannelSetupSummary,
} from '../../shared/contracts';
import { api, errorMessage } from '../lib/api';
import { Check, LoaderCircle } from './icons';
import { Button, Notice } from './ui';
import { useLanguage } from '../hooks/use-language';

export type WeChatSetupStep = 'start' | 'link' | 'linked' | 'done' | 'reconnect';

const linking = { title: 'Connect WeChat', description: 'Scan with WeChat to link your bot' };
export const wechatSetupHeading: Record<WeChatSetupStep, { title: string; description: string }> = {
  start: linking,
  link: linking,
  linked: linking,
  done: {
    title: 'WeChat is linked',
    description: 'Keep Nod running to receive messages.',
  },
  reconnect: {
    title: 'WeChat',
    description: 'Keep Nod running to receive messages.',
  },
};

function Viewfinder({ done, children }: { done: boolean; children: ReactNode }) {
  return (
    <div className="whatsapp-viewfinder" data-done={done || undefined}>
      <i data-corner="top-left" aria-hidden="true" />
      <i data-corner="top-right" aria-hidden="true" />
      <i data-corner="bottom-left" aria-hidden="true" />
      <i data-corner="bottom-right" aria-hidden="true" />
      <div className="whatsapp-viewfinder-code">
        {done ? (
          <span className="whatsapp-viewfinder-check">
            <Check size={40} aria-hidden="true" />
          </span>
        ) : (
          children
        )}
      </div>
    </div>
  );
}

function Waiting({ children }: { children: ReactNode }) {
  return (
    <p className="whatsapp-pill" role="status">
      <LoaderCircle className="whatsapp-spinner" size={16} aria-hidden="true" />
      {children}
    </p>
  );
}

export function WeChatSetup({
  setup,
  busy,
  ready,
  error,
  onSave,
  onRefresh,
  onDone,
  onDisconnect,
  onStep,
  lastMessageAt,
  assistants = [],
  onSelectAssistant,
}: {
  setup?: ChannelSetupSummary;
  busy: boolean;
  ready: boolean;
  error: string;
  onSave(input: { mode: 'linked' }): Promise<boolean>;
  onRefresh(): Promise<unknown>;
  onDone(): void;
  onDisconnect?(): void;
  onStep?(step: WeChatSetupStep): void;
  lastMessageAt?: string | null;
  assistants?: ChannelAssistantOption[];
  onSelectAssistant?(botId: string | null): Promise<boolean>;
}) {
  const { tr } = useLanguage();
  const [link, setLink] = useState<ChannelLinkStatus>();
  const [failure, setFailure] = useState('');
  const [restarting, setRestarting] = useState(false);
  const [stuck, setStuck] = useState(false);
  const [justLinked, setJustLinked] = useState(false);
  const currentLink = useRef<ChannelLinkStatus | undefined>(undefined);
  const visible = useRef(false);
  const restartPending = useRef(false);
  const revision = useRef(0);
  const sawCode = useRef(false);
  const saved = Boolean(setup?.enabled && setup.mode === 'linked');

  async function cancel(current?: ChannelLinkStatus) {
    if (setup?.managed) return;
    if (!current?.pairingId || current.state === 'connected') return;
    await api('/api/channel-settings/wechat/pairing', {
      method: 'DELETE',
      body: JSON.stringify({ pairingId: current.pairingId }),
    })
      .then(() => onRefresh())
      .catch(() => {});
  }

  useEffect(() => {
    if (!saved) return;
    visible.current = true;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      const version = revision.current;
      try {
        if (restartPending.current) return;
        const next = await api<ChannelLinkStatus>('/api/channel-settings/wechat/pairing', {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
          cache: 'no-store',
        });
        if (controller.signal.aborted || restartPending.current || version !== revision.current)
          return;
        setLink(next);
        setFailure('');
        if (next.state === 'connected' && currentLink.current?.state !== 'connected')
          void onRefresh();
        currentLink.current = next;
      } catch (cause) {
        if (!controller.signal.aborted && !restartPending.current && version === revision.current) {
          setLink((current) => (current ? { ...current, qr: undefined } : current));
          setFailure(errorMessage(cause));
        }
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(() => void poll(), 2000);
      }
    }
    void poll();
    return () => {
      visible.current = false;
      controller.abort();
      clearTimeout(timer);
      void cancel(currentLink.current);
    };
  }, [saved]);

  const state = link?.state ?? setup?.connectionState ?? 'connecting';
  const hasAccount = state === 'connected' || Boolean(link?.accountHandle || setup?.accountHandle);
  const canRestart = state === 'failed' || state === 'expired' || state === 'logged_out' || stuck;

  useEffect(() => {
    setStuck(false);
    if (state === 'awaiting_scan') sawCode.current = true;
    if (state === 'connected' && sawCode.current) {
      sawCode.current = false;
      setJustLinked(true);
    }
    if (state !== 'disconnected') return;
    const timer = setTimeout(() => setStuck(true), 20_000);
    return () => clearTimeout(timer);
  }, [state]);

  useEffect(() => {
    if (!justLinked) return;
    const timer = setTimeout(() => setJustLinked(false), 1500);
    return () => clearTimeout(timer);
  }, [justLinked]);

  useEffect(() => {
    const expiresAt = link?.expiresAt;
    if (!link?.qr || !expiresAt) return;
    const timer = setTimeout(
      () => {
        setLink((current) =>
          current?.expiresAt === expiresAt ? { ...current, qr: undefined } : current,
        );
      },
      Math.max(0, Date.parse(expiresAt) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [link?.qr, link?.expiresAt]);

  const step: WeChatSetupStep = !saved
    ? 'start'
    : justLinked
      ? 'linked'
      : state === 'connected'
        ? 'done'
        : hasAccount
          ? 'reconnect'
          : 'link';
  useLayoutEffect(() => onStep?.(step), [step]);

  async function restart() {
    const pairingId = currentLink.current?.pairingId;
    if (busy || restartPending.current || !pairingId) return;
    restartPending.current = true;
    revision.current++;
    setRestarting(true);
    setLink((current) => (current ? { ...current, qr: undefined } : current));
    try {
      const next = await api<ChannelLinkStatus>('/api/channel-settings/wechat/pairing', {
        method: 'POST',
        body: JSON.stringify({ pairingId }),
      });
      currentLink.current = next;
      if (!visible.current) {
        await cancel(next);
        return;
      }
      setLink(next);
      setFailure('');
      await onRefresh();
    } catch (cause) {
      if (visible.current) setFailure(errorMessage(cause));
    } finally {
      restartPending.current = false;
      if (visible.current) setRestarting(false);
    }
  }

  const accountName =
    link?.accountName || setup?.accountName || tr('Your WeChat bot', '你的微信机器人');
  const accountHandle = link?.accountHandle || setup?.accountHandle;
  const qr = link?.qr && link.expiresAt && Date.parse(link.expiresAt) > Date.now() ? link.qr : '';
  const rescan = Boolean(qr && state === 'awaiting_scan' && link?.rescan);
  const problem = canRestart
    ? (link?.error ??
      (state === 'expired'
        ? tr(
            'The QR setup expired. Start again to get a new code.',
            '二维码已过期，请重新获取二维码。',
          )
        : state === 'logged_out'
          ? tr(
              'WeChat signed out this bot session. Link the account again.',
              '微信已退出此机器人登录，请重新扫码绑定。',
            )
          : tr(
              'WeChat could not connect. Check your connection, then try again.',
              '无法连接微信，请检查网络后重试。',
            )))
    : '';
  const startAgain = canRestart && (
    <Button
      type="button"
      onClick={() => void restart()}
      disabled={busy || restarting || !link?.pairingId}
    >
      {restarting ? tr('Preparing connection…', '正在准备连接…') : tr('Start again', '重新开始')}
    </Button>
  );
  const routingControl = onSelectAssistant ? (
    <div className="whatsapp-panel">
      <label className="field">
        <span className="field-label">{tr('Default assistant in WeChat', '微信默认直连助手')}</span>
        <select
          value={setup?.directBotId ?? ''}
          disabled={busy || restarting}
          onChange={(event) => {
            void onSelectAssistant(event.target.value || null);
          }}
        >
          <option value="">{tr('Nod (Main coordinator)', 'Nod（主协调助手）')}</option>
          {assistants.map((assistant) => (
            <option key={assistant.id} value={assistant.id}>
              {assistant.name}
              {assistant.managed ? tr(' · Subscribed', ' · 订阅') : ''}
            </option>
          ))}
        </select>
      </label>
      <p className="whatsapp-setup-hint">
        {tr(
          'Messages go straight to this assistant’s chat. Send /switch in WeChat anytime to change.',
          '微信消息将直达该助手的同源会话；在微信中发送 /switch 可随时切换。',
        )}
      </p>
    </div>
  ) : null;
  const footer = (
    <div className="whatsapp-setup-footer">
      <span>
        {step === 'done' && (
          <>
            {tr('Linked bot', '已绑定机器人')}
            <br />
            <strong>{accountName}</strong>
            {accountHandle ? ` · ${accountHandle}` : ''}
          </>
        )}
      </span>
      {onDisconnect && (
        <Button type="button" variant="ghost" disabled={busy || restarting} onClick={onDisconnect}>
          {tr('Disconnect', '断开连接')}
        </Button>
      )}
      <Button type="button" onClick={onDone}>
        {tr('Done', '完成')}
      </Button>
    </div>
  );

  return (
    <div className="channel-wizard-step whatsapp-setup" data-analytics-private>
      {(error || failure) && <Notice>{error || failure}</Notice>}
      {step === 'start' ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void onSave({ mode: 'linked' });
          }}
        >
          <p>
            <strong>{tr('How it works.', '使用方式：')}</strong>{' '}
            {tr(
              'Scan a QR code with WeChat on your phone to connect your personal WeChat bot over long polling. No public callback URL is required.',
              '使用手机微信扫描二维码，通过长轮询连接你的个人微信机器人，无需公网回调地址。',
            )}
          </p>
          <p>
            <strong>{tr('Good to know.', '温馨提示：')}</strong>{' '}
            {tr(
              'Nod only accepts messages from the WeChat account that confirms the QR code, and saves your bot session encrypted on this machine.',
              'Nod 仅接收确认扫码的微信账号发来的消息，并会在本机加密保存你的机器人会话。',
            )}
          </p>
          <div className="channel-wizard-actions">
            <Button type="submit" disabled={busy || !ready}>
              {busy
                ? tr('Preparing connection…', '正在准备连接…')
                : tr('Show QR code', '显示二维码')}
            </Button>
          </div>
        </form>
      ) : step === 'link' || step === 'linked' ? (
        <>
          <ol className="whatsapp-link-steps" data-done={step === 'linked' || undefined}>
            <li>
              <span className="whatsapp-step-marker">
                {step === 'linked' ? <Check size={14} aria-hidden="true" /> : 1}
              </span>
              <span>{tr('Open WeChat on your phone.', '在手机上打开微信。')}</span>
            </li>
            <li>
              <span className="whatsapp-step-marker">
                {step === 'linked' ? <Check size={14} aria-hidden="true" /> : 2}
              </span>
              <span>
                {tr('Tap ', '点击 ')}
                <strong>+</strong> → <strong>{tr('Scan', '扫一扫')}</strong>
                {tr(' and scan this QR code.', ' 扫描此二维码。')}
              </span>
            </li>
            <li>
              <span className="whatsapp-step-marker">
                {step === 'linked' ? <Check size={14} aria-hidden="true" /> : 3}
              </span>
              <span>{tr('Confirm the connection on your phone.', '在手机上确认绑定。')}</span>
            </li>
          </ol>
          <section
            className="whatsapp-panel"
            data-done={step === 'linked' || undefined}
            data-attention={rescan || undefined}
          >
            <Viewfinder done={step === 'linked'}>
              {qr && state === 'awaiting_scan' ? (
                <QRCodeSVG
                  className="whatsapp-qr"
                  value={qr}
                  size={128}
                  marginSize={0}
                  level="M"
                  title={tr('Link WeChat to Nod', '绑定微信到 Nod')}
                />
              ) : (
                <LoaderCircle className="whatsapp-spinner" size={28} aria-hidden="true" />
              )}
            </Viewfinder>
            {step === 'linked' ? (
              <p className="whatsapp-pill" role="status">
                {tr('Linked to WeChat', '已绑定微信')}
              </p>
            ) : problem ? (
              <p className="whatsapp-pill" role="status">
                {problem}
              </p>
            ) : rescan ? (
              <p className="whatsapp-pill" role="status" data-attention>
                {tr(
                  'The previous QR code expired. Scan this new code.',
                  '上一个二维码已过期，请扫描新二维码。',
                )}
              </p>
            ) : (
              <Waiting>
                {qr && state === 'awaiting_scan'
                  ? tr('Waiting for you to scan…', '等待扫码…')
                  : sawCode.current
                    ? tr('Confirm in WeChat on your phone…', '请在手机微信中确认…')
                    : tr('Connecting to WeChat…', '正在连接微信…')}
              </Waiting>
            )}
          </section>
          {step === 'linked' ? (
            <p className="whatsapp-setup-hint">{tr('WeChat is connected.', '微信已连接。')}</p>
          ) : startAgain ? (
            <div className="channel-wizard-actions">{startAgain}</div>
          ) : (
            link?.pairingId && (
              <p className="whatsapp-setup-hint">
                {tr(
                  'Closing this window before you confirm cancels setup.',
                  '在确认前关闭此窗口将取消绑定。',
                )}
              </p>
            )
          )}
        </>
      ) : step === 'done' ? (
        <>
          <section className="whatsapp-panel" data-done>
            <h3>
              {lastMessageAt
                ? tr('Nod got your message', 'Nod 已收到你的消息')
                : tr('WeChat is connected', '微信已连接')}
            </h3>
            <Viewfinder done>{null}</Viewfinder>
            <p className="whatsapp-pill" role="status">
              {lastMessageAt
                ? tr('Send a message to your WeChat bot anytime.', '随时向你的微信机器人发送消息。')
                : tr(
                    'Open your linked WeChat bot chat and say hi to Nod.',
                    '打开已绑定的微信机器人对话框，向 Nod 打个招呼。',
                  )}
            </p>
          </section>
          {routingControl}
          {footer}
        </>
      ) : (
        <>
          <section className="whatsapp-panel">
            <h3>
              {problem
                ? tr('WeChat stopped', '微信连接已停止')
                : tr('Reconnecting to WeChat', '正在重新连接微信')}
            </h3>
            <p className="whatsapp-pill" role="status">
              {problem ||
                tr(
                  'Connecting to WeChat with your saved session…',
                  '正在使用已保存的会话连接微信…',
                )}
            </p>
            {startAgain}
          </section>
          {routingControl}
          {footer}
        </>
      )}
    </div>
  );
}
