// Attendix Cloudflare API client (Phase 1 wiring).
// The legacy screens still read through the previous data layer; new and
// migrated screens should use this client so all rules run server-side.
const BASE = '/api';

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    credentials: 'include',
    headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
    ...init,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? `Request failed (${res.status})`);
  return data as T;
}

export const api = {
  health: () => request<{ ok: boolean }>('/health'),
  createOrganisation: (body: unknown) =>
    request('/organisations', { method: 'POST', body: JSON.stringify(body) }),
  login: (email: string, password: string, organisationId?: string) =>
    request('/auth/login', { method: 'POST', body: JSON.stringify({ email, password, organisationId }) }),
  logout: () => request('/auth/logout', { method: 'POST' }),
  me: () => request('/auth/me'),
  courses: () => request('/courses'),
  teams: () => request('/teams'),
  members: () => request('/members'),
  startSession: (body: unknown) =>
    request('/sessions', { method: 'POST', body: JSON.stringify(body) }),
  sessionCode: (sessionId: string) => request(`/sessions/${sessionId}/code`),
  checkIn: (body: unknown) =>
    request('/check-in', { method: 'POST', body: JSON.stringify(body) }),
  clock: (body: unknown) =>
    request('/clock', { method: 'POST', body: JSON.stringify(body) }),
  insights: () => request('/insights'),
  attendanceReportCsvUrl: '/api/reports/attendance?format=csv',
};
