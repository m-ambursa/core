import { signInAgain } from './session';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public data?: Record<string, unknown>,
  ) {
    super(message);
  }
}

function humanMessage(status: number, data: unknown): string {
  if (status === 429) return 'Too many attempts. Wait a minute and try again.';
  const m = (data as { message?: unknown })?.message;
  if (Array.isArray(m)) return m.map((x) => String(x).replace(/^[a-z]+\.\d+\./, '')).join(' ');
  if (typeof m === 'string' && m) return m;
  if (status === 401) return 'Your session has ended. Sign in again.';
  if (status === 403) return 'Your role does not have access to this.';
  if (status === 404) return 'We could not find that record.';
  if (status >= 500) return 'Something went wrong on our side. Try again in a moment.';
  return `The request failed (${status}).`;
}

interface Opts extends Omit<RequestInit, 'body'> {
  body?: unknown;
  /** Skip the redirect to /login on 401 (the login page itself, the payment portal). */
  noRedirect?: boolean;
  /** Set on the second try after signing in again, so a request is never repeated in a loop. */
  retried?: boolean;
}

export async function api<T = unknown>(path: string, opts: Opts = {}): Promise<T> {
  const { body, noRedirect, retried, headers, ...rest } = opts;
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  const sentAt = Date.now();
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      credentials: 'same-origin',
      ...rest,
      headers: {
        ...(body !== undefined && !isForm ? { 'Content-Type': 'application/json' } : {}),
        ...(headers ?? {}),
      },
      body: body === undefined ? undefined : isForm ? (body as FormData) : JSON.stringify(body),
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new ApiError(0, 'We could not reach the server. Check your connection and try again.');
  }
  const type = res.headers.get('content-type') ?? '';
  const data = type.includes('application/json') ? await res.json().catch(() => null) : null;
  if (!res.ok) {
    if (
      res.status === 401 &&
      !noRedirect &&
      typeof window !== 'undefined' &&
      !window.location.pathname.startsWith('/login')
    ) {
      // A 401 is refused before anything happens, so sending the same request again is safe.
      const again = retried ? null : signInAgain(sentAt);
      if (again) {
        await again;
        return api<T>(path, { ...opts, retried: true });
      }
      window.location.href = `/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`;
    }
    throw new ApiError(res.status, humanMessage(res.status, data), data ?? undefined);
  }
  return data as T;
}

export const get = <T>(path: string, signal?: AbortSignal) => api<T>(path, { signal });
export const post = <T>(path: string, body?: unknown) => api<T>(path, { method: 'POST', body: body ?? {} });
export const patch = <T>(path: string, body: unknown) => api<T>(path, { method: 'PATCH', body });
export const put = <T>(path: string, body: unknown) => api<T>(path, { method: 'PUT', body });

export function qs(params: Record<string, string | number | boolean | undefined | null>) {
  const s = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
  return s ? `?${s}` : '';
}
