import type { UserProfile } from '../types';

let inMemoryAccessToken: string | null = null;
let inMemoryRefreshToken: string | null = null;

export function setSessionTokens(accessToken: string | null, refreshToken?: string | null): void {
  inMemoryAccessToken = accessToken;
  if (refreshToken !== undefined) {
    inMemoryRefreshToken = refreshToken;
  }
}

export function getAccessToken(): string | null {
  return inMemoryAccessToken;
}

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function tryRefreshSession(): Promise<boolean> {
  try {
    const res = await fetch('/api/v1/auth/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(inMemoryRefreshToken ? { refreshToken: inMemoryRefreshToken } : {}),
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { accessToken: string; refreshToken: string; user: UserProfile };
    inMemoryAccessToken = data.accessToken;
    inMemoryRefreshToken = data.refreshToken;
    return true;
  } catch {
    return false;
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit & { skipAuth?: boolean; isFormData?: boolean } = {},
): Promise<T> {
  const { skipAuth, isFormData, headers, ...rest } = options;

  const makeHeaders = (): HeadersInit => {
    const base: Record<string, string> = {};
    if (!isFormData) {
      base['Content-Type'] = 'application/json';
    }
    if (!skipAuth && inMemoryAccessToken) {
      base.Authorization = `Bearer ${inMemoryAccessToken}`;
    }
    if (headers && typeof headers === 'object' && !Array.isArray(headers)) {
      Object.assign(base, headers as Record<string, string>);
    }
    return base;
  };

  let res = await fetch(`/api/v1${path}`, {
    ...rest,
    credentials: 'include',
    headers: makeHeaders(),
  });

  if (res.status === 401 && !skipAuth && !path.startsWith('/auth/')) {
    const refreshed = await tryRefreshSession();
    if (refreshed) {
      res = await fetch(`/api/v1${path}`, {
        ...rest,
        credentials: 'include',
        headers: makeHeaders(),
      });
    }
  }

  const text = await res.text();
  const parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};

  if (!res.ok) {
    const errObj = parsed.error as { code?: string; message?: string } | undefined;
    throw new ApiError(
      res.status,
      errObj?.code || 'REQUEST_FAILED',
      errObj?.message || `Request failed with status ${res.status}`,
    );
  }

  return parsed as T;
}

export async function fetchProtectedBlob(path: string): Promise<Blob> {
  const res = await fetch(`/api/v1${path}`, {
    credentials: 'include',
    headers: inMemoryAccessToken ? { Authorization: `Bearer ${inMemoryAccessToken}` } : {},
  });
  if (!res.ok) {
    throw new ApiError(res.status, 'DOWNLOAD_FAILED', 'Failed to download file');
  }
  return res.blob();
}
