import {
  type ErrorCode,
  type PluginContext,
  type ProxyConfig,
  SaffronError,
} from '@saffron/plugin-api';
import { messages } from './messages.js';

export interface TelegramApiErrorShape {
  status: number;
  method: string;
  description?: string;
}

const API_ROOT = 'https://api.telegram.org';

export function redactToken(token: string, value: string | undefined): string | undefined {
  if (!value) return value;
  return value
    .split(token).join('<redacted>')
    .split(encodeURIComponent(token)).join('<redacted>');
}

function failure(
  code: ErrorCode,
  message: string,
  detail?: string,
  params?: Record<string, string | number | boolean>,
) {
  return new SaffronError(code, message, detail, params);
}

export function telegramApiError(
  method: string,
  status: number,
  description?: string,
): SaffronError {
  const detail = description?.trim();
  const message =
    status === 401
      ? messages.invalidBotToken
      : status === 429
        ? messages.tooManyRequests
        : messages.telegramResponse(status, detail ? `：${detail}` : '');
  return failure(
    status === 404 ? 'not_found' : status === 429 ? 'timeout' : 'network',
    message,
    detail,
    { status, method, ...(detail ? { description: detail } : {}) },
  );
}

function convertTransportError(token: string, error: unknown): never {
  const err = error as SaffronError;
  const detail = redactToken(token, err.detail ?? err.message);
  if (err.code === 'network')
    throw failure('network', messages.networkUnavailable, detail, err.params);
  if (err.code === 'timeout')
    throw failure('timeout', messages.requestTimeout, detail, err.params);
  throw failure(
    err.code ?? 'internal',
    redactToken(token, err.message) ?? String(error),
    detail,
    err.params,
  );
}

function validProxyUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      ['http:', 'https:', 'socks5:', 'socks5h:'].includes(url.protocol) &&
      !!url.host &&
      (!url.pathname || url.pathname === '/') &&
      !url.search &&
      !url.hash
    );
  } catch {
    return false;
  }
}

export function requestProxy(ctx: PluginContext): ProxyConfig | undefined {
  const mode = ctx.settings.get<string>('proxyMode');
  if (mode === 'direct') return { mode: 'direct' };
  if (mode !== 'custom') return undefined;
  const url = String(ctx.settings.get<string>('proxyUrl') ?? '').trim();
  if (!validProxyUrl(url)) throw failure('invalid', messages.invalidProxyUrl);
  const noProxy = String(ctx.settings.get<string>('proxyNoProxy') ?? '').trim();
  return { mode: 'custom', url, ...(noProxy ? { noProxy } : {}) };
}

export async function callTelegram<T = any>(
  ctx: PluginContext,
  token: string,
  method: string,
  payload: Record<string, unknown> = {},
): Promise<T> {
  try {
    const response = await ctx.net.fetch(`${API_ROOT}/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      timeoutMs: 30000,
      responseType: 'json',
      proxy: requestProxy(ctx),
    });
    const body = response.body as any;
    if (body?.ok === true) return body.result as T;
    throw telegramApiError(
      method,
      response.status,
      typeof body?.description === 'string' ? body.description : undefined,
    );
  } catch (error) {
    if ((error as SaffronError).params?.method === method) throw error;
    convertTransportError(token, error);
  }
}

export async function uploadTelegram<T = any>(
  ctx: PluginContext,
  token: string,
  method: string,
  parts: {
    name: string;
    fileName?: string;
    contentType?: string;
    data: string | Uint8Array;
  }[],
): Promise<T> {
  try {
    const response = await ctx.net.fetch(`${API_ROOT}/bot${token}/${method}`, {
      method: 'POST',
      body: { multipart: parts },
      timeoutMs: 120000,
      responseType: 'json',
      proxy: requestProxy(ctx),
    });
    const body = response.body as any;
    if (body?.ok === true) return body.result as T;
    throw telegramApiError(
      method,
      response.status,
      typeof body?.description === 'string' ? body.description : undefined,
    );
  } catch (error) {
    if ((error as SaffronError).params?.method === method) throw error;
    convertTransportError(token, error);
  }
}

export function isHtmlEntityError(error: unknown): boolean {
  const err = error as SaffronError;
  const description = String(err.params?.description ?? '').toLowerCase();
  return (
    err.params?.status === 400 &&
    (description.includes("can't parse entities") ||
      description.includes('cant parse entities') ||
      description.includes('unsupported start tag') ||
      description.includes('unmatched end tag'))
  );
}
