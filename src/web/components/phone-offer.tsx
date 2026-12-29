import { useEffect, useId, useRef, useState } from 'react';
import type { ChannelProvider, PhoneOffer } from '../../shared/contracts';
import { analyticsForCurrentSession, observeAnalyticsView } from '../lib/analytics';
import { errorMessage, post } from '../lib/api';
import { navigate } from '../lib/navigation';
import { useLanguage } from '../hooks/use-language';
import { ChoiceBadge, ChoiceCopy } from './choice';
import { ChevronRight } from './common-icons';

export function PhoneOfferCard({
  offer,
  path,
  viewKey,
  onAnswered,
}: {
  offer: PhoneOffer;
  path: 'chat' | 'form';
  viewKey: string;
  onAnswered?(): void;
}) {
  const { tr } = useLanguage();
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const root = useRef<HTMLElement>(null);
  const trigger = offer.trigger ?? 'schedule';
  const title =
    trigger === 'first_answer'
      ? tr('Message Nod from your phone too?', '也想在手机上向 Nod 发消息吗？')
      : tr('Get the result on your phone too?', '也想在手机上接收结果吗？');
  useEffect(() => {
    if (!root.current) return;
    return observeAnalyticsView(root.current, viewKey, 'phone_offer_viewed', { path, trigger });
  }, [path, trigger, viewKey]);
  async function answer(choice: ChannelProvider | 'not_now') {
    if (busy) return;
    const capture = analyticsForCurrentSession();
    setBusy(true);
    setError('');
    try {
      await post('/api/phone-offer', { choice });
      capture('phone_offer_answered', { choice, path, trigger });
      onAnswered?.();
      if (choice !== 'not_now') navigate(`/channels?connect=${choice}`);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  const channelLabel = (channel: ChannelProvider) =>
    channel === 'wechat' ? tr('WeChat', '微信') : channel === 'telegram' ? 'Telegram' : 'WhatsApp';
  return (
    <section
      ref={root}
      className="action-card choice-card phone-offer"
      aria-labelledby={`${id}-question`}
      aria-busy={busy}
    >
      <div className="choice-card-heading">
        <div id={`${id}-question`} className="choice-card-title">
          {title}
        </div>
      </div>
      <div className="choice-card-list" role="group" aria-labelledby={`${id}-question`}>
        {offer.channels.map((channel) => (
          <button
            key={channel}
            type="button"
            className="choice-card-row"
            aria-disabled={busy}
            onClick={() => void answer(channel)}
          >
            <ChoiceBadge>
              <img src={`/logos/${channel}.svg`} alt="" width={24} height={24} />
            </ChoiceBadge>
            <ChoiceCopy label={channelLabel(channel)} />
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        ))}
      </div>
      <div className="choice-card-footer">
        {error && (
          <p className="choice-card-error" role="alert">
            {error}
          </p>
        )}
        <button
          type="button"
          className="choice-card-skip"
          aria-disabled={busy || undefined}
          onClick={() => void answer('not_now')}
        >
          {tr('Not now', '暂不')}
        </button>
      </div>
    </section>
  );
}
