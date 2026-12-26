export interface AuthUser {
  uid: string;
  userId?: string;
  username: string;
  displayName: string;
  role?: 'owner' | 'manager' | 'cashier';
  shopOwnerId?: string;
}

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
}

/** JSON request against the LedgerSheet SQLite API (same origin; Vite proxies /api in dev). */
export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: options.method ?? 'GET',
      credentials: 'same-origin',
      headers: options.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new ApiError('Cannot reach the LedgerSheet server. Is it running?', 0);
  }

  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    // Non-JSON response (e.g. proxy error page) — handled below.
  }

  if (!res.ok) {
    const message =
      data && typeof data === 'object' && 'error' in data && typeof (data as { error: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `Request failed (${res.status})`;
    throw new ApiError(message, res.status);
  }

  return data as T;
}

export const authApi = {
  async me(): Promise<AuthUser> {
    const res = await apiRequest<{ user: AuthUser }>('/auth/me');
    return res.user;
  },
  async login(username: string, password: string): Promise<AuthUser> {
    const res = await apiRequest<{ user: AuthUser }>('/auth/login', {
      method: 'POST',
      body: { username, password },
    });
    return res.user;
  },
  async register(username: string, password: string, shopName: string): Promise<AuthUser> {
    const res = await apiRequest<{ user: AuthUser }>('/auth/register', {
      method: 'POST',
      body: { username, password, shopName },
    });
    return res.user;
  },
  async logout(): Promise<void> {
    await apiRequest<{ ok: boolean }>('/auth/logout', { method: 'POST' });
  },
};
