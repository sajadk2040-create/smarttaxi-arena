export type User = { id: string; fullName: string; mobile: string; status: string };
export type Me = {
  user: User;
  roles: { code: string; scopeType: string; scopeId: string | null }[];
  permissions: string[];
};
export type UserRow = {
  id: string;
  fullName: string;
  mobile: string;
  status: string;
  createdAt: string;
  lastLoginAt: string | null;
  roles: string[];
};
export type ApiResult<T> = { ok: boolean; status: number; data: T | null; message?: string };

async function call<T>(path: string, init?: RequestInit): Promise<ApiResult<T>> {
  try {
    const res = await fetch(`/api${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    });
    let data: unknown = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    const message = (data as { message?: string } | null)?.message;
    return { ok: res.ok, status: res.status, data: res.ok ? (data as T) : null, message };
  } catch {
    return { ok: false, status: 0, data: null, message: 'ارتباط با سرور برقرار نشد' };
  }
}

const post = (path: string, body: object) => call<{ user: User }>(path, { method: 'POST', body: JSON.stringify(body) });

export const getMe = () => call<Me>('/auth/me');
export const login = (mobile: string, password: string) => post('/auth/login', { mobile, password });
export const register = (fullName: string, mobile: string, password: string) =>
  post('/auth/register', { fullName, mobile, password });
export const logout = () => call<null>('/auth/logout', { method: 'POST', body: '{}' });
export const listUsers = () => call<{ total: number; items: UserRow[] }>('/admin/users');
