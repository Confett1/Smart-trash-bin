export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: { code: string; message: string };
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const REQUEST_TIMEOUT_MS = 15000;

/**
 * Resolve the API host at request time.
 *
 * A local backend is reached through the same-origin `/api` rewrite, so the
 * browser can stay on HTTPS without mixed-content failures. An explicit
 * non-loopback URL is always respected.
 */
function resolveApiBase(): string {
  const configured = (process.env.NEXT_PUBLIC_API_URL || '').trim().replace(/\/$/, '');

  if (typeof window === 'undefined') {
    return configured || 'http://localhost:4000';
  }

  if (!configured) {
    return '';
  }

  try {
    const url = new URL(configured);

    if (LOOPBACK_HOSTS.has(url.hostname)) {
      return '';
    }
  } catch {
    // A malformed value should fail loudly at the request, not at import time.
  }

  return configured;
}

export async function api<T>(
  path: string,
  options: RequestInit = {},
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<ApiResponse<T>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const { headers, signal, ...rest } = options;
  // Let the browser set the multipart boundary for FormData uploads.
  const isFormData =
    typeof FormData !== 'undefined' && options.body instanceof FormData;

  try {
    const res = await fetch(`${resolveApiBase()}${path}`, {
      ...rest,
      signal: signal ?? controller.signal,
      headers: isFormData
        ? { ...headers }
        : { 'Content-Type': 'application/json', ...headers },
    });

    return (await res.json()) as ApiResponse<T>;
  } catch (error) {
    const aborted = error instanceof DOMException && error.name === 'AbortError';
    return {
      success: false,
      error: {
        code: 'NETWORK_ERROR',
        message: aborted
          ? 'The server took too long to respond. Try again.'
          : 'Unable to reach the server.',
      },
    };
  } finally {
    clearTimeout(timer);
  }
}
