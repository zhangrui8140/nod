import type { PlatformDirectoryClient } from '../../ports/platform.ts';
import {
  platformHeartbeatResponseSchema,
  platformInboxFeedResponseSchema,
  platformLoginResponseSchema,
  platformOutcomesResponseSchema,
  platformStoreFeedResponseSchema,
  platformSyncResponseSchema,
} from '../../shared/platform-contracts.ts';

const requestTimeoutMs = 15_000;

export function normalizePlatformUrl(raw: string): string {
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    throw new Error('Enter a valid platform URL such as https://platform.example.com.');
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('Platform URL cannot contain credentials, query parameters, or fragments.');
  }
  const loopback =
    parsed.hostname === '127.0.0.1' ||
    parsed.hostname === 'localhost' ||
    parsed.hostname === '::1' ||
    parsed.hostname === '[::1]';
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && loopback)) {
    throw new Error('Platform URL must use HTTPS (HTTP is allowed only for loopback addresses).');
  }
  return parsed.href.replace(/\/+$/, '');
}

function scrub(text: string, token?: string) {
  return token ? text.replaceAll(token, '[REDACTED]') : text;
}

export function createPlatformDirectoryClient(
  options: { fetchImpl?: typeof fetch } = {},
): PlatformDirectoryClient {
  const fetcher = options.fetchImpl ?? fetch;

  async function requestJson(
    platformUrl: string,
    path: string,
    init: { method: string; body?: unknown; token?: string; secret?: string },
  ) {
    const base = normalizePlatformUrl(platformUrl);
    const response = await fetcher(`${base}${path}`, {
      method: init.method,
      headers: {
        accept: 'application/json',
        ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
      },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      signal: AbortSignal.timeout(requestTimeoutMs),
    });
    const clean = (value: string) => scrub(scrub(value, init.token), init.secret);
    const text = clean(await response.text());
    let parsed: unknown = {};
    if (text.trim()) {
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new Error(`Platform returned invalid JSON (${response.status}).`);
      }
    }
    if (!response.ok) {
      const message =
        typeof (parsed as { error?: unknown }).error === 'string'
          ? (parsed as { error: string }).error
          : `Platform request failed (${response.status}).`;
      const code =
        typeof (parsed as { code?: unknown }).code === 'string'
          ? (parsed as { code: string }).code
          : undefined;
      throw Object.assign(new Error(clean(message)), {
        statusCode: response.status,
        ...(code ? { code } : {}),
      });
    }
    return parsed;
  }

  return {
    async login({ platformUrl, email, password }) {
      const data = await requestJson(platformUrl, '/api/v1/auth/login', {
        method: 'POST',
        body: { email, password, clientType: 'nod_desktop' },
        secret: password,
      });
      return platformLoginResponseSchema.parse(data);
    },
    async redeem({ platformUrl, code, email, password, name, tenantName }) {
      const data = await requestJson(platformUrl, '/api/v1/auth/redeem', {
        method: 'POST',
        body: {
          code,
          email,
          password,
          name,
          ...(tenantName?.trim() ? { tenantName: tenantName.trim() } : {}),
          clientType: 'nod_desktop',
        },
        secret: code,
      });
      return platformLoginResponseSchema.parse(data);
    },
    async fetchSubscriptions({ platformUrl, token }) {
      const data = await requestJson(platformUrl, '/api/v1/me/subscriptions', {
        method: 'GET',
        token,
      });
      return platformSyncResponseSchema.parse(data);
    },
    async fetchStore({ platformUrl, token }) {
      const data = await requestJson(platformUrl, '/api/v1/me/store', {
        method: 'GET',
        token,
      });
      return platformStoreFeedResponseSchema.parse(data);
    },
    async subscribeAssistant({ platformUrl, token, assistantId }) {
      const data = await requestJson(platformUrl, '/api/v1/me/subscriptions', {
        method: 'POST',
        token,
        body: { assistantId },
      });
      return platformSyncResponseSchema.parse(data);
    },
    async unsubscribeAssistant({ platformUrl, token, subscriptionId }) {
      const data = await requestJson(
        platformUrl,
        `/api/v1/me/subscriptions/${encodeURIComponent(subscriptionId)}/unsubscribe`,
        {
          method: 'POST',
          token,
        },
      );
      return platformSyncResponseSchema.parse(data);
    },
    async heartbeat({ platformUrl, token }) {
      const data = await requestJson(platformUrl, '/api/v1/me/heartbeat', {
        method: 'GET',
        token,
      });
      return platformHeartbeatResponseSchema.parse(data);
    },
    async fetchInbox({ platformUrl, token }) {
      const data = await requestJson(platformUrl, '/api/v1/me/inbox', {
        method: 'GET',
        token,
      });
      return platformInboxFeedResponseSchema.parse(data);
    },
    async ackInbox({ platformUrl, token, itemIds }) {
      await requestJson(platformUrl, '/api/v1/me/inbox/ack', {
        method: 'POST',
        token,
        body: { itemIds },
      });
    },
    async fetchOutcomes({ platformUrl, token }) {
      const data = await requestJson(platformUrl, '/api/v1/me/outcomes', {
        method: 'GET',
        token,
      });
      return platformOutcomesResponseSchema.parse(data);
    },
    async logout({ platformUrl, token }) {
      await requestJson(platformUrl, '/api/v1/auth/logout', {
        method: 'POST',
        token,
      }).catch(() => {});
    },
  };
}
