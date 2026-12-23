import type { PlatformDirectoryClient } from '../../ports/platform.ts';
import {
  platformLoginResponseSchema,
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
    init: { method: string; body?: unknown; token?: string },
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
    const text = scrub(await response.text(), init.token);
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
      throw Object.assign(new Error(scrub(message, init.token)), {
        statusCode: response.status,
      });
    }
    return parsed;
  }

  return {
    async login({ platformUrl, email, password }) {
      const data = await requestJson(platformUrl, '/api/v1/auth/login', {
        method: 'POST',
        body: { email, password, clientType: 'nod_desktop' },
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
    async logout({ platformUrl, token }) {
      await requestJson(platformUrl, '/api/v1/auth/logout', {
        method: 'POST',
        token,
      }).catch(() => {});
    },
  };
}
