import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  randomInt,
  randomUUID,
} from 'node:crypto';
import { isIP } from 'node:net';
import { z } from 'zod';
import type { ChannelSession, ChannelSessionStore } from '../../ports/channel-session.ts';
import {
  MessagingAttachmentError,
  MessagingConnectionError,
  MessagingDeferredError,
  type InboundMessage,
  type MessagingAttachment,
  type MessagingChannel,
  type MessagingTransport,
} from '../../ports/messaging.ts';
import type { ChannelLinkStatus } from '../../shared/contracts.ts';
import { errorCode } from '../../shared/error-code.ts';
import { modelServiceError } from '../model-error.ts';
import { wechatText } from './format.ts';

const defaultApiBaseUrl = 'https://ilinkai.weixin.qq.com';
const defaultCdnBaseUrl = 'https://novac2c.cdn.weixin.qq.com/c2c';
const channelVersion = '1.0.0';
const botType = '3';
const maxAttachmentBytes = 50 * 1024 * 1024;
const maxMessageChars = 2000;
const maxSeenMessages = 2000;
const qrLifetimeMs = 180_000;
const pairingWindowMs = 5 * 60_000;
const maxQrRefreshes = 3;
const defaultPollTimeoutMs = 35_000;
const requestTimeoutMs = 30_000;
const uploadTimeoutMs = 60_000;
const typingTicketTtlMs = 12 * 60 * 60_000;
const sessionExpiredErrcode = -14;
const maxXmlInputChars = 32_768;
const maxCardTitleChars = 500;
const maxCardDescChars = 1000;
const maxCardUrlChars = 2048;

export type WeChatSharedCard = {
  title?: string;
  url?: string;
  description?: string;
};

export type WeChatVoiceFormat = {
  ext: string;
  mimeType: string;
};

export type WeChatDrop = {
  reason:
    'not_owner' | 'bot_message' | 'missing_id' | 'duplicate' | 'unsupported_type' | 'queue_full';
  suppressed: number;
};

const credentialsSchema = z.object({
  botToken: z.string().min(1).max(4096),
  botId: z.string().min(1).max(256),
  userId: z.string().min(1).max(256),
  baseUrl: z.string().url().max(2048),
  linkedAt: z.string().min(1).max(64),
});

type WeChatCredentials = z.infer<typeof credentialsSchema>;

const qrCodeResponseSchema = z.object({
  qrcode: z.string().min(1),
  qrcode_img_content: z.string().min(1),
});

const qrStatusResponseSchema = z.object({
  status: z.enum(['wait', 'scaned', 'confirmed', 'expired']),
  bot_token: z.string().optional(),
  ilink_bot_id: z.string().optional(),
  baseurl: z.string().optional(),
  ilink_user_id: z.string().optional(),
});

const cdnMediaSchema = z.object({
  encrypt_query_param: z.string().optional(),
  aes_key: z.string().optional(),
  encrypt_type: z.number().optional(),
  full_url: z.string().optional(),
});

const refMessageSchema = z
  .object({
    title: z.string().optional(),
    message_item: z
      .object({
        type: z.number().optional(),
        text_item: z.object({ text: z.string().optional() }).optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

const messageItemSchema = z
  .object({
    type: z.number(),
    text_item: z.object({ text: z.string().optional() }).optional(),
    image_item: z
      .object({
        media: cdnMediaSchema.optional(),
        aeskey: z.string().optional(),
        mid_size: z.number().optional(),
        hd_size: z.number().optional(),
      })
      .optional(),
    voice_item: z
      .object({
        media: cdnMediaSchema.optional(),
        text: z.string().optional(),
        encode_type: z.number().optional(),
        playtime: z.number().optional(),
      })
      .optional(),
    file_item: z
      .object({
        media: cdnMediaSchema.optional(),
        file_name: z.string().optional(),
        len: z.string().optional(),
      })
      .optional(),
    video_item: z
      .object({
        media: cdnMediaSchema.optional(),
        video_size: z.number().optional(),
      })
      .optional(),
    ref_msg: refMessageSchema.optional(),
  })
  .passthrough();

const inboundWeChatMessageSchema = z.object({
  seq: z.number().optional(),
  message_id: z.union([z.string(), z.number()]).optional(),
  from_user_id: z.string().optional(),
  to_user_id: z.string().optional(),
  client_id: z.string().optional(),
  create_time_ms: z.number().optional(),
  message_type: z.number().optional(),
  message_state: z.number().optional(),
  context_token: z.string().optional(),
  item_list: z.array(messageItemSchema).optional(),
});

const getUpdatesResponseSchema = z.object({
  ret: z.number().optional(),
  errcode: z.number().optional(),
  errmsg: z.string().optional(),
  msgs: z.array(inboundWeChatMessageSchema).optional(),
  get_updates_buf: z.string().optional(),
  longpolling_timeout_ms: z.number().optional(),
});

const getUploadUrlResponseSchema = z.object({
  ret: z.number().optional(),
  errcode: z.number().optional(),
  errmsg: z.string().optional(),
  upload_param: z.string().optional(),
  upload_full_url: z.string().optional(),
});

const getConfigResponseSchema = z.object({
  ret: z.number().optional(),
  errcode: z.number().optional(),
  errmsg: z.string().optional(),
  typing_ticket: z.string().optional(),
});

const basicResponseSchema = z.object({
  ret: z.number().optional(),
  errcode: z.number().optional(),
  errmsg: z.string().optional(),
});

export function parseWeChatAesKey(input: string): Buffer {
  const trimmed = input.trim();
  if (/^[0-9a-fA-F]{32}$/.test(trimmed)) return Buffer.from(trimmed, 'hex');
  const decoded = Buffer.from(trimmed, 'base64');
  if (decoded.length === 16) return decoded;
  if (decoded.length === 32) {
    const text = decoded.toString('utf8');
    if (/^[0-9a-fA-F]{32}$/.test(text)) return Buffer.from(text, 'hex');
  }
  throw new Error('Invalid WeChat media encryption key.');
}

export function encryptWeChatMedia(plaintext: Buffer, key: Buffer): Buffer {
  const cipher = createCipheriv('aes-128-ecb', key, null);
  return Buffer.concat([cipher.update(plaintext), cipher.final()]);
}

export function decryptWeChatMedia(ciphertext: Buffer, key: Buffer): Buffer {
  const decipher = createDecipheriv('aes-128-ecb', key, null);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

export function splitWeChatMessage(text: string, limit = maxMessageChars): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.length <= limit) return [trimmed];
  const chunks: string[] = [];
  let remaining = trimmed;
  while (remaining.length > limit) {
    let split = remaining.lastIndexOf('\n\n', limit);
    if (split < Math.floor(limit / 3)) split = remaining.lastIndexOf('\n', limit);
    if (split < Math.floor(limit / 3)) split = remaining.lastIndexOf(' ', limit);
    if (split <= 0) split = limit;
    chunks.push(remaining.slice(0, split).trimEnd());
    remaining = remaining.slice(split).trimStart();
  }
  if (remaining) chunks.push(remaining);
  return chunks;
}

function redactWeChatSecrets(text: string, secrets: string[]) {
  const expanded = secrets
    .flatMap((value) => (value ? [value, encodeURIComponent(value)] : []))
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  let result = text;
  for (const secret of expanded) result = result.replaceAll(secret, '[redacted]');
  return result;
}

export function detectVoiceFormat(
  bytes: Uint8Array,
  _encodeType?: number,
): WeChatVoiceFormat | undefined {
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x4f &&
    bytes[1] === 0x67 &&
    bytes[2] === 0x67 &&
    bytes[3] === 0x53
  )
    return { ext: 'ogg', mimeType: 'audio/ogg' };
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x41 &&
    bytes[10] === 0x56 &&
    bytes[11] === 0x45
  )
    return { ext: 'wav', mimeType: 'audio/wav' };
  if (
    (bytes.length >= 3 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) ||
    (bytes.length >= 2 &&
      bytes[0] === 0xff &&
      (bytes[1] === 0xfb || bytes[1] === 0xf3 || bytes[1] === 0xf2))
  )
    return { ext: 'mp3', mimeType: 'audio/mpeg' };
  if (bytes.length >= 5) {
    const prefix = Buffer.from(bytes.subarray(0, 5)).toString('ascii');
    if (prefix === '#!AMR') return { ext: 'amr', mimeType: 'audio/amr' };
  }
  if (bytes.length >= 9) {
    const prefix = Buffer.from(bytes.subarray(0, 10)).toString('ascii');
    if (prefix.startsWith('#!SILK_V3') || (bytes[0] === 0x02 && prefix.slice(1) === '#!SILK_V3'))
      return { ext: 'silk', mimeType: 'audio/silk' };
  }
  return undefined;
}

function boundedText(value: unknown, limit: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, limit);
}

function safeHttpUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxCardUrlChars) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;
    return parsed.href;
  } catch {
    return undefined;
  }
}

function decodeXmlEntities(value: string) {
  return value
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&#39;', "'")
    .replaceAll('&amp;', '&');
}

function stripXmlMarkup(raw: string): string {
  let out = '';
  let i = 0;
  let inTag = false;
  let textStart = 0;
  while (i < raw.length) {
    if (!inTag && raw.startsWith('<![CDATA[', i)) {
      if (i > textStart) out += decodeXmlEntities(raw.slice(textStart, i));
      const end = raw.indexOf(']]>', i + 9);
      if (end === -1) {
        out += raw.slice(i + 9);
        textStart = raw.length;
        break;
      }
      out += raw.slice(i + 9, end);
      i = end + 3;
      textStart = i;
      continue;
    }
    const ch = raw[i];
    if (ch === '<') {
      if (!inTag && i > textStart) out += decodeXmlEntities(raw.slice(textStart, i));
      inTag = true;
    } else if (ch === '>' && inTag) {
      inTag = false;
      textStart = i + 1;
    }
    i++;
  }
  if (!inTag && textStart < raw.length) out += decodeXmlEntities(raw.slice(textStart));
  return out.trim();
}

function readXmlTag(xml: string, tag: string): string | undefined {
  const open = `<${tag}`;
  const close = `</${tag}>`;
  let cursor = 0;
  while (cursor < xml.length) {
    const start = xml.indexOf(open, cursor);
    if (start === -1) return undefined;
    const afterName = start + open.length;
    const boundary = xml[afterName];
    if (
      boundary !== '>' &&
      boundary !== ' ' &&
      boundary !== '\t' &&
      boundary !== '\n' &&
      boundary !== '\r'
    ) {
      cursor = afterName;
      continue;
    }
    const openEnd = xml.indexOf('>', afterName);
    if (openEnd === -1) return undefined;
    if (xml[openEnd - 1] === '/') {
      cursor = openEnd + 1;
      continue;
    }
    const end = xml.indexOf(close, openEnd + 1);
    if (end === -1) return undefined;
    const value = stripXmlMarkup(xml.slice(openEnd + 1, end));
    return value || undefined;
  }
  return undefined;
}

function parseAppMsgXml(raw: unknown): WeChatSharedCard | undefined {
  if (typeof raw !== 'string') return undefined;
  const bounded = raw.slice(0, maxXmlInputChars);
  const start = bounded.indexOf('<appmsg');
  if (start === -1) return undefined;
  const end = bounded.indexOf('</appmsg>', start);
  const section =
    end === -1 ? bounded.slice(start) : bounded.slice(start, end + '</appmsg>'.length);
  const title = boundedText(readXmlTag(section, 'title'), maxCardTitleChars);
  const description = boundedText(
    readXmlTag(section, 'des') ?? readXmlTag(section, 'desc') ?? readXmlTag(section, 'digest'),
    maxCardDescChars,
  );
  const url = safeHttpUrl(readXmlTag(section, 'url') ?? readXmlTag(section, 'link'));
  if (!title && !url) return undefined;
  return {
    ...(title ? { title } : {}),
    ...(url ? { url } : {}),
    ...(description ? { description } : {}),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function firstString(obj: Record<string, unknown>, keys: string[], limit: number) {
  for (const key of keys) {
    const value = boundedText(obj[key], limit);
    if (value) return value;
  }
  return undefined;
}

function firstHttpUrl(obj: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = safeHttpUrl(obj[key]);
    if (value) return value;
  }
  return undefined;
}

function extractCardFromObject(
  obj: Record<string, unknown>,
  requireUrl: boolean,
): WeChatSharedCard | undefined {
  const xmlCard = parseAppMsgXml(obj.xml) ?? parseAppMsgXml(obj.content);
  if (xmlCard) return xmlCard;
  const title = firstString(obj, ['title', 'name', 'headline'], maxCardTitleChars);
  const description = firstString(
    obj,
    ['desc', 'description', 'digest', 'summary', 'des'],
    maxCardDescChars,
  );
  const url = firstHttpUrl(obj, ['url', 'link', 'href', 'page_url', 'content_url']);
  if (requireUrl ? !url : !title && !url) return undefined;
  return {
    ...(title ? { title } : {}),
    ...(url ? { url } : {}),
    ...(description ? { description } : {}),
  };
}

export function extractWeChatSharedCard(
  item: Record<string, unknown>,
): WeChatSharedCard | undefined {
  for (const key of ['link_item', 'app_msg', 'appmsg_item', 'share_item', 'card_item']) {
    const nested = item[key];
    if (isRecord(nested)) {
      const card = extractCardFromObject(nested, false);
      if (card) return card;
    }
  }
  const textItem = isRecord(item.text_item) ? item.text_item : undefined;
  const xmlCard =
    parseAppMsgXml(textItem?.text) ?? parseAppMsgXml(item.content) ?? parseAppMsgXml(item.xml);
  if (xmlCard) return xmlCard;
  return extractCardFromObject(item, true);
}

function formatWeChatSharedCard(card: WeChatSharedCard): string {
  const heading = card.title ? `[Shared link: ${card.title}]` : '[Shared link]';
  return [heading, card.url, card.description].filter(Boolean).join('\n');
}

function extractWeChatQuoted(
  refMsg: z.infer<typeof refMessageSchema> | undefined,
): string | undefined {
  if (!refMsg) return undefined;
  if (refMsg.message_item) {
    const quotedCard = extractWeChatSharedCard(refMsg.message_item as Record<string, unknown>);
    if (quotedCard)
      return quotedCard.title && quotedCard.url
        ? `${quotedCard.title} (${quotedCard.url})`
        : quotedCard.title || quotedCard.url || quotedCard.description;
    const quotedText = refMsg.message_item.text_item?.text?.trim();
    if (quotedText) return quotedText;
  }
  const refCard = extractWeChatSharedCard(refMsg as Record<string, unknown>);
  if (refCard && refCard.url)
    return refCard.title ? `${refCard.title} (${refCard.url})` : refCard.url;
  return refMsg.title?.trim() || undefined;
}

function validateHttpsOrigin(raw: string): string {
  const url = new URL(raw);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    isIP(host) ||
    !host.includes('.') ||
    /(^|\.)(localhost|local|internal|test|invalid)$/.test(host)
  )
    throw new Error('WeChat API URL must be a public HTTPS address.');
  return url.href.replace(/\/+$/, '');
}

function wechatUinHeader() {
  return Buffer.from(String(randomInt(1, 0xffffffff))).toString('base64');
}

function authHeaders(botToken: string): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    AuthorizationType: 'ilink_bot_token',
    Authorization: `Bearer ${botToken}`,
    'X-WECHAT-UIN': wechatUinHeader(),
  };
}

function safeFileName(name: string | undefined, fallback: string) {
  const cleaned = (name ?? '').replace(/[/\\?%*:|"<>]/g, '_').trim();
  return cleaned.slice(0, 180) || fallback;
}

function guessMimeType(fileName: string, fallback: string) {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.ogg') || lower.endsWith('.opus')) return 'audio/ogg';
  if (lower.endsWith('.txt') || lower.endsWith('.md')) return 'text/plain';
  if (lower.endsWith('.csv')) return 'text/csv';
  if (lower.endsWith('.json')) return 'application/json';
  return fallback;
}

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    timer.unref();
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export function createWeChatLinkedTransport(options: {
  allowedUserId?: string;
  apiBaseUrl?: string;
  cdnBaseUrl?: string;
  store: ChannelSessionStore;
  fetch?: typeof fetch;
  onDrop?: (drop: WeChatDrop) => void;
}): MessagingTransport {
  const http = options.fetch ?? fetch;
  const initialBaseUrl = validateHttpsOrigin(options.apiBaseUrl ?? defaultApiBaseUrl);
  const cdnBaseUrl = validateHttpsOrigin(options.cdnBaseUrl ?? defaultCdnBaseUrl);
  const pairingId = randomUUID();
  const lifetime = new AbortController();
  let session: ChannelSession | undefined;
  let credentials: WeChatCredentials | undefined;
  let syncCursor = '';
  const contextTokens = new Map<string, string>();
  const typingTickets = new Map<string, { ticket: string; expiresAt: number }>();
  const seenMessageIds = new Set<string>();
  const incoming: InboundMessage[] = [];
  const drops = new Map<string, { at: number; suppressed: number }>();
  let inputListener: (() => void) | undefined;
  let starting: Promise<void> | undefined;
  let loopPromise: Promise<void> | undefined;
  let cleared: Promise<void> | undefined;
  let writes = Promise.resolve();
  let closed = false;
  let halted = false;
  let state: ChannelLinkStatus = { state: 'connecting', pairingId };
  const channel: MessagingChannel = {
    id: 'wechat',
    status: 'setup_required',
    missing: [],
    allowedSenderIds: options.allowedUserId ? [options.allowedUserId] : [],
    supportsAttachments: true,
    presenceMs: 4000,
    available: false,
  };

  function allowedUser() {
    return options.allowedUserId || credentials?.userId;
  }

  function updateChannelIdentity() {
    const owner = allowedUser();
    channel.accountId = credentials?.botId;
    channel.allowedSenderIds = owner ? [owner] : [];
    channel.status = credentials ? 'configured' : 'setup_required';
  }

  function drop(reason: WeChatDrop['reason']) {
    const now = Date.now();
    const previous = drops.get(reason);
    if (previous && now - previous.at < 60_000) {
      previous.suppressed++;
      return;
    }
    const suppressed = previous?.suppressed ?? 0;
    drops.set(reason, { at: now, suppressed: 0 });
    options.onDrop?.({ reason, suppressed });
  }

  function stop(next: ChannelLinkStatus['state'], error: string, cause?: unknown) {
    const code = errorCode(cause);
    if (code) error += ` Error code: ${code}.`;
    halted = true;
    channel.available = false;
    channel.error = error;
    state = {
      pairingId,
      state: next,
      accountHandle: state.accountHandle,
      accountName: state.accountName,
      linkedAt: state.linkedAt,
      error,
    };
  }

  function save(values: Record<string, string | null>) {
    const pending = writes.then(async () => {
      if (closed || !session) throw new Error('The WeChat session is closed.');
      await session.set(values);
    });
    writes = pending.catch((cause) => {
      if (!closed && !halted)
        stop('failed', 'Nod could not save the WeChat session. Select Reconnect.', cause);
    });
    return pending;
  }

  function clearSaved() {
    if (!cleared) {
      const pending = (async () => {
        await writes;
        session ??= await options.store.open();
        await session.clear();
      })();
      cleared = pending;
      void pending.catch(() => {
        if (cleared === pending) cleared = undefined;
      });
    }
    return cleared;
  }

  async function requestJson(
    url: string,
    init: RequestInit,
    secrets: string[],
    timeoutMs: number,
    signal?: AbortSignal,
  ) {
    const combined = signal
      ? AbortSignal.any([lifetime.signal, signal, AbortSignal.timeout(timeoutMs)])
      : AbortSignal.any([lifetime.signal, AbortSignal.timeout(timeoutMs)]);
    let response: Response;
    try {
      response = await http(url, { ...init, signal: combined });
    } catch (error) {
      lifetime.signal.throwIfAborted();
      signal?.throwIfAborted();
      const code = errorCode(error);
      throw new MessagingConnectionError(`WeChat could not be reached${code ? `: ${code}` : ''}.`, {
        cause: error,
      });
    }
    if (!response.ok) {
      const serviceError = await modelServiceError(
        response,
        'WeChat',
        secrets.flatMap((value) => (value ? [value, encodeURIComponent(value)] : [])),
        ['errmsg', 'message', 'errcode', 'ret'],
      );
      if (response.status === 401 || response.status === 403)
        throw Object.assign(serviceError, { wechatStatus: response.status });
      throw serviceError;
    }
    return response.json();
  }

  function rememberSeen(id: string) {
    if (seenMessageIds.has(id)) return false;
    if (seenMessageIds.size >= maxSeenMessages) {
      const first = seenMessageIds.values().next().value;
      if (first !== undefined) seenMessageIds.delete(first);
    }
    seenMessageIds.add(id);
    return true;
  }

  async function persistContextTokens() {
    const entries = [...contextTokens.entries()].slice(-100);
    await save({ context: JSON.stringify(Object.fromEntries(entries)) });
  }

  function mediaAttachment(
    media: z.infer<typeof cdnMediaSchema> | undefined,
    aesKeyOverride: string | undefined,
    meta: { name: string; mimeType: string; size?: number; voice?: boolean; encodeType?: number },
  ): MessagingAttachment | undefined {
    const param = media?.encrypt_query_param;
    const directUrl = media?.full_url;
    if (!param && !directUrl) return undefined;
    const keySource = aesKeyOverride || media?.aes_key;
    const downloadUrl = directUrl
      ? validateHttpsOrigin(new URL(directUrl).origin) +
        new URL(directUrl).pathname +
        new URL(directUrl).search
      : `${cdnBaseUrl}/download?encrypted_query_param=${encodeURIComponent(param!)}`;
    const attachment: MessagingAttachment = {
      name: meta.name,
      mimeType: meta.mimeType,
      size: meta.size && meta.size > 0 ? meta.size : 0,
      ...(meta.voice ? { voice: true } : {}),
      async read(signal) {
        const combined = signal
          ? AbortSignal.any([lifetime.signal, signal, AbortSignal.timeout(uploadTimeoutMs)])
          : AbortSignal.any([lifetime.signal, AbortSignal.timeout(uploadTimeoutMs)]);
        const response = await http(downloadUrl, { method: 'GET', signal: combined });
        if (!response.ok)
          throw new Error(`WeChat media download failed with status ${response.status}.`);
        const contentLength = Number(response.headers.get('content-length'));
        if (Number.isFinite(contentLength) && contentLength > maxAttachmentBytes)
          throw new MessagingAttachmentError(maxAttachmentBytes);
        const raw = Buffer.from(await response.arrayBuffer());
        if (raw.length > maxAttachmentBytes) throw new MessagingAttachmentError(maxAttachmentBytes);
        const output = keySource ? decryptWeChatMedia(raw, parseWeChatAesKey(keySource)) : raw;
        if (output.length > maxAttachmentBytes)
          throw new MessagingAttachmentError(maxAttachmentBytes);
        if (meta.voice) {
          const detected = detectVoiceFormat(output, meta.encodeType);
          if (detected) {
            attachment.mimeType = detected.mimeType;
            const dot = attachment.name.lastIndexOf('.');
            attachment.name =
              dot > 0
                ? `${attachment.name.slice(0, dot)}.${detected.ext}`
                : `${attachment.name}.${detected.ext}`;
          }
        }
        return new Uint8Array(output);
      },
    };
    return attachment;
  }

  function parseInbound(
    raw: z.infer<typeof inboundWeChatMessageSchema>,
  ): InboundMessage | undefined {
    if (raw.message_type !== 1) {
      drop('bot_message');
      return undefined;
    }
    const senderId = raw.from_user_id?.trim();
    const messageId =
      raw.message_id !== undefined && String(raw.message_id).trim()
        ? String(raw.message_id).trim()
        : raw.client_id?.trim();
    if (!senderId || !messageId) {
      drop('missing_id');
      return undefined;
    }
    const owner = allowedUser();
    if (owner && senderId !== owner) {
      drop('not_owner');
      return undefined;
    }
    if (!rememberSeen(messageId)) {
      drop('duplicate');
      return undefined;
    }
    if (raw.context_token) {
      contextTokens.set(senderId, raw.context_token);
      void persistContextTokens().catch(() => {});
    }
    const textParts: string[] = [];
    const attachments: MessagingAttachment[] = [];
    for (const item of raw.item_list ?? []) {
      const quoted = extractWeChatQuoted(item.ref_msg);
      if (item.type === 1) {
        const rawText = item.text_item?.text?.trim();
        const xmlCard = parseAppMsgXml(rawText);
        const value = xmlCard ? formatWeChatSharedCard(xmlCard) : rawText;
        if (quoted && value) textParts.push(`[Quoted: ${quoted}]\n${value}`);
        else if (value) textParts.push(value);
        else {
          const card = extractWeChatSharedCard(item as Record<string, unknown>);
          if (card) {
            const formatted = formatWeChatSharedCard(card);
            textParts.push(quoted ? `[Quoted: ${quoted}]\n${formatted}` : formatted);
          }
        }
      } else if (item.type === 2) {
        const attachment = mediaAttachment(item.image_item?.media, item.image_item?.aeskey, {
          name: `image-${messageId}.jpg`,
          mimeType: 'image/jpeg',
          size: item.image_item?.hd_size ?? item.image_item?.mid_size,
        });
        if (attachment) attachments.push(attachment);
      } else if (item.type === 3) {
        const transcript = item.voice_item?.text?.trim();
        if (transcript) {
          textParts.push(transcript);
        } else {
          const attachment = mediaAttachment(item.voice_item?.media, undefined, {
            name: `voice-${messageId}.silk`,
            mimeType: 'audio/silk',
            voice: true,
            encodeType: item.voice_item?.encode_type,
          });
          if (attachment) attachments.push(attachment);
        }
      } else if (item.type === 4) {
        const name = safeFileName(item.file_item?.file_name, `file-${messageId}`);
        const size = item.file_item?.len ? Number(item.file_item.len) : undefined;
        const attachment = mediaAttachment(item.file_item?.media, undefined, {
          name,
          mimeType: guessMimeType(name, 'application/octet-stream'),
          size: size && Number.isFinite(size) ? size : undefined,
        });
        if (attachment) attachments.push(attachment);
      } else if (item.type === 5) {
        const attachment = mediaAttachment(item.video_item?.media, undefined, {
          name: `video-${messageId}.mp4`,
          mimeType: 'video/mp4',
          size: item.video_item?.video_size,
        });
        if (attachment) attachments.push(attachment);
      } else {
        const card = extractWeChatSharedCard(item as Record<string, unknown>);
        if (card) {
          const formatted = formatWeChatSharedCard(card);
          textParts.push(quoted ? `[Quoted: ${quoted}]\n${formatted}` : formatted);
        }
      }
    }
    const text = textParts.join('\n').trim();
    if (!text && !attachments.length) {
      drop('unsupported_type');
      return undefined;
    }
    return {
      channelId: 'wechat',
      accountId: credentials?.botId ?? 'wechat',
      senderId,
      messageId,
      threadId: senderId,
      text,
      ...(attachments.length ? { attachments } : {}),
      sentAt:
        typeof raw.create_time_ms === 'number' && Number.isFinite(raw.create_time_ms)
          ? new Date(raw.create_time_ms)
          : new Date(),
    };
  }

  async function runQrLogin(): Promise<boolean> {
    const deadline = Date.now() + pairingWindowMs;
    let refreshes = 0;
    while (!closed && !halted && Date.now() < deadline) {
      const qrData = qrCodeResponseSchema.parse(
        await requestJson(
          `${initialBaseUrl}/ilink/bot/get_bot_qrcode?bot_type=${botType}`,
          { method: 'GET', headers: { 'iLink-App-ClientVersion': '1' } },
          [],
          requestTimeoutMs,
        ),
      );
      const qrExpiresAt = new Date(Math.min(Date.now() + qrLifetimeMs, deadline)).toISOString();
      state = {
        pairingId,
        state: 'awaiting_scan',
        qr: qrData.qrcode_img_content,
        expiresAt: qrExpiresAt,
        ...(refreshes > 0 ? { rescan: true } : {}),
      };
      let scanned = false;
      while (!closed && !halted && Date.now() < deadline) {
        const rawStatus = await requestJson(
          `${initialBaseUrl}/ilink/bot/get_qrcode_status?qrcode=${encodeURIComponent(qrData.qrcode)}`,
          { method: 'GET', headers: { 'iLink-App-ClientVersion': '1' } },
          [qrData.qrcode],
          defaultPollTimeoutMs + 5000,
        );
        const status = qrStatusResponseSchema.parse(rawStatus);
        if (status.status === 'wait') {
          await sleep(1500, lifetime.signal);
          continue;
        }
        if (status.status === 'scaned') {
          if (!scanned) {
            scanned = true;
            state = {
              pairingId,
              state: 'connecting',
            };
          }
          await sleep(1500, lifetime.signal);
          continue;
        }
        if (status.status === 'expired') {
          refreshes++;
          if (refreshes > maxQrRefreshes) {
            stop('expired', 'The WeChat QR code expired. Select Start again to get a new code.');
            return false;
          }
          break;
        }
        if (status.status === 'confirmed') {
          if (!status.bot_token || !status.ilink_bot_id || !status.ilink_user_id) {
            stop(
              'failed',
              'WeChat confirmed the scan without bot credentials. Select Start again.',
            );
            return false;
          }
          const resolvedBaseUrl = status.baseurl
            ? validateHttpsOrigin(status.baseurl)
            : initialBaseUrl;
          const linkedAt = new Date().toISOString();
          credentials = {
            botToken: status.bot_token,
            botId: status.ilink_bot_id,
            userId: status.ilink_user_id,
            baseUrl: resolvedBaseUrl,
            linkedAt,
          };
          syncCursor = '';
          await save({
            credentials: JSON.stringify(credentials),
            sync: syncCursor,
          });
          updateChannelIdentity();
          channel.available = true;
          channel.error = undefined;
          state = {
            pairingId,
            state: 'connected',
            linkedAt,
            accountHandle: credentials.userId,
            accountName: credentials.botId,
          };
          return true;
        }
      }
    }
    if (!closed && !halted)
      stop('expired', 'The WeChat QR setup expired. Select Start again to get a new code.');
    return false;
  }

  async function runUpdatesLoop() {
    let consecutiveFailures = 0;
    let pollTimeoutMs = defaultPollTimeoutMs;
    while (!closed && !halted && credentials) {
      try {
        const raw = await requestJson(
          `${credentials.baseUrl}/ilink/bot/getupdates`,
          {
            method: 'POST',
            headers: authHeaders(credentials.botToken),
            body: JSON.stringify({
              get_updates_buf: syncCursor,
              base_info: { channel_version: channelVersion },
            }),
          },
          [credentials.botToken],
          pollTimeoutMs + 10_000,
        );
        const data = getUpdatesResponseSchema.parse(raw);
        if (data.errcode === sessionExpiredErrcode) {
          stop(
            'logged_out',
            'WeChat signed out this bot session. Select Start again and scan a new QR code.',
          );
          return;
        }
        if (
          (data.ret !== undefined && data.ret !== 0) ||
          (data.errcode !== undefined && data.errcode !== 0)
        ) {
          throw new MessagingConnectionError(
            `WeChat getupdates failed (${data.errcode ?? data.ret}${data.errmsg ? `: ${data.errmsg}` : ''}).`,
          );
        }
        consecutiveFailures = 0;
        channel.available = true;
        channel.error = undefined;
        if (state.state !== 'connected') {
          state = {
            pairingId,
            state: 'connected',
            linkedAt: credentials.linkedAt,
            accountHandle: credentials.userId,
            accountName: credentials.botId,
          };
        }
        if (
          typeof data.longpolling_timeout_ms === 'number' &&
          data.longpolling_timeout_ms >= 5000 &&
          data.longpolling_timeout_ms <= 90_000
        )
          pollTimeoutMs = data.longpolling_timeout_ms;
        if (data.get_updates_buf && data.get_updates_buf !== syncCursor) {
          syncCursor = data.get_updates_buf;
          await save({ sync: syncCursor });
        }
        let added = false;
        for (const msg of data.msgs ?? []) {
          const parsed = parseInbound(msg);
          if (!parsed) continue;
          if (incoming.length >= 200) {
            drop('queue_full');
            continue;
          }
          incoming.push(parsed);
          added = true;
        }
        if (added) inputListener?.();
      } catch (error) {
        if (closed || halted || lifetime.signal.aborted) return;
        const status = (error as { wechatStatus?: number }).wechatStatus;
        if (status === 401 || status === 403) {
          stop(
            'logged_out',
            'WeChat rejected the saved bot token. Select Start again and scan a new QR code.',
            error,
          );
          return;
        }
        consecutiveFailures++;
        channel.available = false;
        const message = error instanceof Error ? error.message : 'WeChat connection interrupted.';
        channel.error = message;
        state = {
          pairingId,
          state: 'disconnected',
          linkedAt: credentials.linkedAt,
          accountHandle: credentials.userId,
          accountName: credentials.botId,
          error: message,
        };
        const delayMs = Math.min(30_000, 2000 * 2 ** Math.min(consecutiveFailures - 1, 4));
        try {
          await sleep(delayMs, lifetime.signal);
        } catch {
          return;
        }
      }
    }
  }

  async function runLifecycle() {
    try {
      if (!credentials) {
        const loggedIn = await runQrLogin();
        if (!loggedIn) return;
      }
      await runUpdatesLoop();
    } catch (error) {
      if (closed || halted || lifetime.signal.aborted) return;
      stop('failed', error instanceof Error ? error.message : 'WeChat could not connect.', error);
    }
  }

  function start() {
    if (starting) return starting;
    starting = (async () => {
      try {
        session = await options.store.open();
        const savedCreds = await session.get('credentials');
        const savedSync = await session.get('sync');
        const savedContext = await session.get('context');
        if (savedCreds) {
          const parsed = credentialsSchema.safeParse(JSON.parse(savedCreds));
          if (parsed.success) {
            credentials = {
              ...parsed.data,
              baseUrl: validateHttpsOrigin(parsed.data.baseUrl),
            };
            syncCursor = savedSync ?? '';
            if (savedContext) {
              const ctx = z.record(z.string(), z.string()).safeParse(JSON.parse(savedContext));
              if (ctx.success) {
                for (const [k, v] of Object.entries(ctx.data)) contextTokens.set(k, v);
              }
            }
            updateChannelIdentity();
            channel.available = true;
            state = {
              pairingId,
              state: 'connected',
              linkedAt: credentials.linkedAt,
              accountHandle: credentials.userId,
              accountName: credentials.botId,
            };
          }
        }
        if (!closed && !halted) loopPromise = runLifecycle();
      } catch (error) {
        if (!closed && !halted)
          stop('failed', 'Nod could not open the saved WeChat session. Select Reconnect.', error);
      }
    })();
    return starting;
  }

  async function sendPayload(
    toUserId: string,
    contextToken: string,
    itemList: Array<Record<string, unknown>>,
    allowDefer = false,
  ) {
    if (!credentials) throw new Error('WeChat is not connected.');
    const clientId = `nod-${randomUUID()}`;
    const raw = await requestJson(
      `${credentials.baseUrl}/ilink/bot/sendmessage`,
      {
        method: 'POST',
        headers: authHeaders(credentials.botToken),
        body: JSON.stringify({
          msg: {
            from_user_id: '',
            to_user_id: toUserId,
            client_id: clientId,
            message_type: 2,
            message_state: 2,
            context_token: contextToken,
            item_list: itemList,
          },
          base_info: { channel_version: channelVersion },
        }),
      },
      [credentials.botToken, contextToken],
      requestTimeoutMs,
    );
    const result = basicResponseSchema.parse(raw);
    if (result.errcode === sessionExpiredErrcode) {
      stop(
        'logged_out',
        'WeChat signed out this bot session. Select Start again and scan a new QR code.',
      );
      throw new Error('WeChat signed out this bot session.');
    }
    if (
      (result.ret !== undefined && result.ret !== 0) ||
      (result.errcode !== undefined && result.errcode !== 0)
    ) {
      const code = result.errcode ?? result.ret;
      const reason = result.errmsg
        ? `: ${redactWeChatSecrets(result.errmsg, [credentials.botToken, contextToken])}`
        : '';
      const message = `WeChat sendmessage failed (${code}${reason}).`;
      if (allowDefer) {
        if (contextTokens.get(toUserId) === contextToken) {
          contextTokens.delete(toUserId);
          await persistContextTokens().catch(() => {});
        }
        throw new MessagingDeferredError(message);
      }
      throw new Error(message);
    }
    return clientId;
  }

  async function uploadAndSendAttachment(
    toUserId: string,
    contextToken: string,
    file: MessagingAttachment,
    allowDefer = false,
  ) {
    if (!credentials) throw new Error('WeChat is not connected.');
    if (!file.size || file.size > maxAttachmentBytes)
      throw new MessagingAttachmentError(maxAttachmentBytes);
    const plaintext = Buffer.from(await file.read(lifetime.signal));
    if (!plaintext.length || plaintext.length > maxAttachmentBytes)
      throw new MessagingAttachmentError(maxAttachmentBytes);
    const aesKey = randomBytes(16);
    const aesKeyHex = aesKey.toString('hex');
    const ciphertext = encryptWeChatMedia(plaintext, aesKey);
    const filekey = randomBytes(16).toString('hex');
    const rawfilemd5 = createHash('md5').update(plaintext).digest('hex');
    const mediaType = file.mimeType.startsWith('image/')
      ? 1
      : file.mimeType.startsWith('video/')
        ? 2
        : 3;
    const uploadInfo = getUploadUrlResponseSchema.parse(
      await requestJson(
        `${credentials.baseUrl}/ilink/bot/getuploadurl`,
        {
          method: 'POST',
          headers: authHeaders(credentials.botToken),
          body: JSON.stringify({
            filekey,
            media_type: mediaType,
            to_user_id: toUserId,
            rawsize: plaintext.length,
            rawfilemd5,
            filesize: ciphertext.length,
            no_need_thumb: true,
            aeskey: aesKeyHex,
            base_info: { channel_version: channelVersion },
          }),
        },
        [credentials.botToken, aesKeyHex],
        requestTimeoutMs,
      ),
    );
    if (
      (uploadInfo.ret !== undefined && uploadInfo.ret !== 0) ||
      (uploadInfo.errcode !== undefined && uploadInfo.errcode !== 0)
    )
      throw new Error(
        `WeChat getuploadurl failed (${uploadInfo.errcode ?? uploadInfo.ret}${uploadInfo.errmsg ? `: ${redactWeChatSecrets(uploadInfo.errmsg, [credentials.botToken, contextToken, aesKeyHex])}` : ''}).`,
      );
    const uploadUrl = uploadInfo.upload_full_url
      ? validateHttpsOrigin(new URL(uploadInfo.upload_full_url).origin) +
        new URL(uploadInfo.upload_full_url).pathname +
        new URL(uploadInfo.upload_full_url).search
      : uploadInfo.upload_param
        ? `${cdnBaseUrl}/upload?encrypted_query_param=${encodeURIComponent(uploadInfo.upload_param)}&filekey=${encodeURIComponent(filekey)}`
        : undefined;
    if (!uploadUrl) throw new Error('WeChat did not return an upload URL.');
    const uploadResponse = await http(uploadUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: new Uint8Array(ciphertext),
      signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(uploadTimeoutMs)]),
    });
    if (!uploadResponse.ok)
      throw new Error(`WeChat CDN upload failed with status ${uploadResponse.status}.`);
    const encryptedParam = uploadResponse.headers.get('x-encrypted-param');
    if (!encryptedParam) throw new Error('WeChat CDN upload did not return a download reference.');
    const media = {
      encrypt_query_param: encryptedParam,
      aes_key: Buffer.from(aesKeyHex, 'utf8').toString('base64'),
      encrypt_type: 1,
    };
    const item =
      mediaType === 1
        ? { type: 2, image_item: { media, mid_size: ciphertext.length } }
        : mediaType === 2
          ? { type: 5, video_item: { media, video_size: ciphertext.length } }
          : {
              type: 4,
              file_item: {
                media,
                file_name: safeFileName(file.name, 'attachment'),
                len: String(plaintext.length),
              },
            };
    return sendPayload(toUserId, contextToken, [item], allowDefer);
  }

  return {
    channels: [channel],
    onInput(listener) {
      inputListener = listener;
    },
    async pairing() {
      await start();
      return { ...state };
    },
    async poll(accept) {
      await start();
      while (!closed && !halted && incoming.length) {
        await accept(incoming[0]);
        incoming.shift();
      }
    },
    async receive() {
      return { status: 404, body: { error: 'WeChat linked bots do not use a webhook.' } };
    },
    async post(input) {
      await start();
      if (input.channelId !== 'wechat') throw new Error('Channel is not configured.');
      if (!credentials || !channel.available)
        throw new MessagingConnectionError('WeChat is not connected.');
      if (input.accountId !== credentials.botId)
        throw new Error('The connected WeChat bot account changed.');
      const contextToken = contextTokens.get(input.threadId);
      if (!contextToken)
        throw new MessagingDeferredError(
          'WeChat requires a recent message from you before Nod can reply.',
        );
      const ids: string[] = [];
      const unsent: string[] = [];
      const formatted = wechatText(input.text);
      for (const chunk of splitWeChatMessage(formatted))
        ids.push(
          await sendPayload(
            input.threadId,
            contextToken,
            [{ type: 1, text_item: { text: chunk } }],
            ids.length === 0,
          ),
        );
      for (const file of input.attachments ?? []) {
        try {
          ids.push(
            await uploadAndSendAttachment(input.threadId, contextToken, file, ids.length === 0),
          );
        } catch (error) {
          lifetime.signal.throwIfAborted();
          if (error instanceof MessagingDeferredError && ids.length === 0) throw error;
          unsent.push(file.name);
        }
      }
      if (unsent.length) {
        const notice = await input.attachmentFailure?.(unsent.map((name) => ({ name })));
        for (const chunk of splitWeChatMessage(wechatText(notice ?? '')))
          ids.push(
            await sendPayload(
              input.threadId,
              contextToken,
              [{ type: 1, text_item: { text: chunk } }],
              ids.length === 0,
            ),
          );
      }
      if (!ids.length) throw new Error('WeChat delivery was not confirmed.');
      return { id: ids[0], ids };
    },
    async presence(input) {
      if (input.channelId !== 'wechat' || !credentials || !channel.available) return;
      const contextToken = contextTokens.get(input.threadId);
      if (!contextToken) return;
      try {
        let cached = typingTickets.get(input.threadId);
        if (!cached || cached.expiresAt <= Date.now()) {
          const config = getConfigResponseSchema.parse(
            await requestJson(
              `${credentials.baseUrl}/ilink/bot/getconfig`,
              {
                method: 'POST',
                headers: authHeaders(credentials.botToken),
                body: JSON.stringify({
                  ilink_user_id: input.threadId,
                  context_token: contextToken,
                  base_info: { channel_version: channelVersion },
                }),
              },
              [credentials.botToken, contextToken],
              10_000,
              input.signal,
            ),
          );
          if (!config.typing_ticket) return;
          cached = { ticket: config.typing_ticket, expiresAt: Date.now() + typingTicketTtlMs };
          typingTickets.set(input.threadId, cached);
        }
        await requestJson(
          `${credentials.baseUrl}/ilink/bot/sendtyping`,
          {
            method: 'POST',
            headers: authHeaders(credentials.botToken),
            body: JSON.stringify({
              ilink_user_id: input.threadId,
              typing_ticket: cached.ticket,
              status: 1,
              base_info: { channel_version: channelVersion },
            }),
          },
          [credentials.botToken, cached.ticket],
          10_000,
          input.signal,
        );
      } catch {}
    },
    async unlink() {
      if (cleared) {
        await cleared;
        return;
      }
      halted = true;
      channel.available = false;
      channel.error = undefined;
      state = { pairingId, state: 'failed' };
      lifetime.abort();
      incoming.length = 0;
      contextTokens.clear();
      typingTickets.clear();
      await starting;
      await loopPromise;
      try {
        await clearSaved();
      } catch (cause) {
        stop('failed', 'Nod could not remove the WeChat session.', cause);
        throw cause;
      }
      credentials = undefined;
      syncCursor = '';
      channel.available = false;
      channel.status = 'setup_required';
      channel.accountId = undefined;
      channel.allowedSenderIds = options.allowedUserId ? [options.allowedUserId] : [];
      state = { pairingId, state: 'logged_out' };
    },
    async cancelPairing(expected, restart = false) {
      if (expected !== pairingId || state.state === 'connected' || (!restart && credentials))
        return false;
      await this.unlink!();
      return true;
    },
    async close() {
      if (closed) return;
      closed = true;
      halted = true;
      lifetime.abort();
      await starting;
      await loopPromise;
      await writes;
      await session?.close();
      incoming.length = 0;
    },
  };
}
