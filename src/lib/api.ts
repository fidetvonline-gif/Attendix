import type { AttendanceRecord, Course, DashboardStats, Department, Insight, Member, Organisation, SessionRecord, StaffUser, Team } from './types';

const BASE = '/api';
export class ApiError extends Error {
  status: number; data: any;
  constructor(message: string, status: number, data: any) { super(message); this.status = status; this.data = data; }
}
async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    credentials: 'include',
    headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
    ...init,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError((data as any).error ?? (data as any).reasons?.join(' ') ?? `Request failed (${res.status})`, res.status, data);
  return data as T;
}
const post = <T>(path: string, body?: unknown) => request<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });
const patch = <T>(path: string, body: unknown) => request<T>(path, { method: 'PATCH', body: JSON.stringify(body) });
const del = <T>(path: string) => request<T>(path, { method: 'DELETE' });
const qs = (params: Record<string, string | undefined>) => {
  const p = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => { if (v) p.set(k, v); });
  const s = p.toString(); return s ? `?${s}` : '';
};

export const api = {
  health: () => request<{ ok: boolean }>('/health'),
  createOrganisation: (body: unknown) => post<{ organisation: Organisation; user: StaffUser; emailVerification?: { required: boolean; email: string; delivery: string; provider: string | null; expiresMinutes: number } }>('/organisations', body),
  verifyEmail: (email: string, code: string, token?: string) => post<{ ok: boolean; alreadyVerified?: boolean }>('/auth/verify-email', { email, code, token }),
  resendVerification: (email: string) => post<{ ok: boolean; delivery: string; provider?: string | null; expiresMinutes?: number }>('/auth/resend-verification', { email }),
  login: (email: string, password: string, organisationId?: string) => post<{ user: StaffUser; organisation: Organisation | null }>('/auth/login', { email, password, organisationId }),
  logout: () => post<{ ok: boolean }>('/auth/logout'),
  changePassword: (currentPassword: string, newPassword: string) => post<{ ok: boolean }>('/auth/change-password', { currentPassword, newPassword }),
  updateOrganisation: (body: unknown) => patch<{ organisation: Organisation }>('/organisation', body),
  setProfilePicture: (target: 'self' | 'organisation' | 'user' | 'member', image: string | null, id?: string) =>
    post<{ ok: boolean; image: string | null }>('/profile-picture', { target, image, id }),
  updateDepartment: (id: string, body: unknown) => patch(`/departments/${id}`, body),
  bulkImportMembers: (body: unknown) => post<{ created: number; skipped: number; failed: number; total: number; results: { row: number; externalId: string | null; status: string; reason?: string }[] }>('/members/bulk', body),
  setMemberTeams: (id: string, teamIds: string[]) => post<any>(`/members/${id}/teams`, { teamIds }),
  manualCheckIn: (body: unknown) => post<any>('/attendance/manual-clock', body),
  me: () => request<{ user: StaffUser; organisation: Organisation | null }>('/auth/me'),
  dashboard: () => request<{ stats: DashboardStats; recent: AttendanceRecord[] }>('/dashboard'),
  departments: () => request<{ departments: Department[] }>('/departments'),
  createDepartment: (body: unknown) => post<{ id: string }>('/departments', body),
  deleteDepartment: (id: string) => del(`/departments/${id}`),
  courses: () => request<{ courses: Course[] }>('/courses'),
  createCourse: (body: unknown) => post<{ id: string }>('/courses', body),
  bulkImportCourses: (body: unknown) => post<{ created: number; skipped: number; failed: number; total: number; results: { row: number; courseCode: string | null; status: string; reason?: string }[] }>('/courses/bulk', body),
  updateCourse: (id: string, body: unknown) => patch(`/courses/${id}`, body),
  deleteCourse: (id: string) => del(`/courses/${id}`),
  teams: () => request<{ teams: Team[] }>('/teams'),
  createTeam: (body: unknown) => post<{ id: string }>('/teams', body),
  updateTeam: (id: string, body: unknown) => patch(`/teams/${id}`, body),
  deleteTeam: (id: string) => del(`/teams/${id}`),
  members: () => request<{ members: Member[] }>('/members'),
  createMember: (body: unknown) => post<{ id: string }>('/members', body),
  updateMember: (id: string, body: unknown) => patch(`/members/${id}`, body),
  deleteMember: (id: string) => del(`/members/${id}`),
  enrollments: () => request<{ enrollments: any[] }>('/enrollments'),
  memberDetail: (id: string) => request<any>(`/members/${id}`),
  assignMemberCourses: (id: string, body: unknown) => post<any>(`/members/${id}/courses`, body),
  dropMemberCourse: (id: string, courseId: string) => del<any>(`/members/${id}/courses/${courseId}`),
  dropAllMemberCourses: (id: string) => post<any>(`/members/${id}/courses/drop-all`, {}),
  teamMembers: () => request<{ teamMembers: { member_id: string; team_id: string; team_name: string }[] }>('/team-members'),
  users: () => request<{ users: StaffUser[] }>('/users'),
  createUser: (body: unknown) => post<{ id: string }>('/users', body),
  updateUser: (id: string, body: unknown) => patch(`/users/${id}`, body),
  deleteUser: (id: string) => del(`/users/${id}`),
  resetUserPassword: (id: string, sendEmail = false) =>
    post<{ ok: boolean; temporaryPassword: string; mustChangePassword: boolean; delivery: string; user: { id: string; name: string; email: string } }>(
      `/users/${id}/reset-password`, { sendEmail }),
  sessions: () => request<{ sessions: SessionRecord[] }>('/sessions'),
  session: (id: string) => request<{ session: SessionRecord; enrolled: Member[]; attendance: AttendanceRecord[] }>(`/sessions/${id}`),
  startSession: (body: unknown) => post<{ id: string; code: string; radiusM: number }>('/sessions', body),
  sessionCode: (id: string) => request<{ code: string; rotatesInSeconds: number }>(`/sessions/${id}/code`),
  endSession: (id: string) => post(`/sessions/${id}/end`),
  checkIn: (body: unknown) => post<any>('/check-in', body),
  staffCheckIn: (body: unknown) => post<any>('/clock', body), // endpoint kept stable
  manualAttendance: (body: unknown) => post<any>('/attendance/manual', body),
  manualScan: (body: unknown) => post<any>('/attendance/manual-scan', body),
  manualCheckInScan: (body: unknown) => post<any>('/attendance/manual-clock-scan', body),
  analysis: (scope: string, id: string, threshold: number) =>
    request<{ analysis: any }>(`/analysis?scope=${encodeURIComponent(scope)}&id=${encodeURIComponent(id)}&threshold=${threshold}`),
  analysisCsvUrl: (scope: string, id: string, threshold: number) =>
    `/api/analysis?scope=${encodeURIComponent(scope)}&id=${encodeURIComponent(id)}&threshold=${threshold}&format=csv`,
  reviewAttendance: (id: string, decision: 'accept' | 'reject', note?: string) => post(`/attendance/${id}/review`, { decision, note }),
  attendance: (params: Record<string, string | undefined> = {}) => request<{ attendance: AttendanceRecord[] }>(`/attendance${qs(params)}`),
  insights: () => request<{ insights: Insight[]; modelGenerated: boolean; note: string }>('/insights'),
  dismissInsight: (id: string, note?: string) => post(`/insights/${id}/dismiss`, { note }),
  audit: (params: Record<string, string | undefined> = {}) => request<{ audit: any[] }>(`/audit${qs(params)}`),
  monthly: (month: string) => request<{ month: string; summary: any[] }>(`/reports/monthly?month=${encodeURIComponent(month)}`),
  courseAttendance: () => request<{ courseAttendance: any[] }>('/reports/course-attendance'),
  attendanceCsvUrl: '/api/reports/attendance?format=csv',
  monthlyCsvUrl: (month: string) => `/api/reports/monthly?month=${encodeURIComponent(month)}&format=csv`,
  resolveInstitution: (regulator: string, profileCode: string) => request<{ registered: boolean; profileCode: string; regulator: string; organisation: Organisation | null }>(`/public/institutions/${encodeURIComponent(regulator)}/${encodeURIComponent(profileCode)}`),
  linkInstitutionProfile: (body: unknown) => post<{ organisation: Organisation }>('/organisation/profile-link', body),
  publicOrganisation: (code: string) => request<{ organisation: Organisation }>(`/public/organisations/${encodeURIComponent(code)}`),
  publicCourses: (code: string) => request<{ organisation: Organisation; courses: Course[] }>(`/public/organisations/${encodeURIComponent(code)}/courses`),
  publicTeams: (code: string) => request<{ organisation: Organisation; teams: Team[] }>(`/public/organisations/${encodeURIComponent(code)}/teams`),
  publicRegister: (code: string, body: unknown) => post<any>(`/public/organisations/${encodeURIComponent(code)}/register`, body),
  publicMember: (code: string, externalId: string) => request<any>(`/public/organisations/${encodeURIComponent(code)}/member?externalId=${encodeURIComponent(externalId)}`),
  publicCourseRegister: (code: string, externalId: string) => post<any>(`/public/organisations/${encodeURIComponent(code)}/member/courses/register`, { externalId }),
  publicCourseAdd: (code: string, body: unknown) => post<any>(`/public/organisations/${encodeURIComponent(code)}/member/courses/add`, body),
  publicCourseDrop: (code: string, body: unknown) => post<any>(`/public/organisations/${encodeURIComponent(code)}/member/courses/drop`, body),
  webauthnRegisterOptions: (memberId: string) => post<any>('/webauthn/register/options', { memberId }),
  webauthnRegisterVerify: (memberId: string, response: unknown) => post<any>('/webauthn/register/verify', { memberId, response }),
  webauthnAuthOptions: (memberId: string) => post<any>('/webauthn/auth/options', { memberId }),
  superStatus: () => request<{ setupAvailable: boolean; migrated: boolean }>('/super/status'),
  superSetup: (body: unknown) => post<{ user: StaffUser; organisation: null }>('/super/setup', body),
  superOverview: () => request<{ overview: any }>('/super/overview'),
  superOrganisations: (params: Record<string, string | undefined> = {}) =>
    request<{ organisations: any[] }>(`/super/organisations${qs(params)}`),
  superOrganisation: (id: string) => request<any>(`/super/organisations/${id}`),
  superOrganisationAction: (id: string, action: string, reason?: string) =>
    post<any>(`/super/organisations/${id}/${action}`, { reason }),
  superManageOrganisation: (id: string) =>
    post<{ user: StaffUser; organisation: Organisation }>(`/super/organisations/${id}/manage`, {}),
  superExitManage: () =>
    post<{ user: StaffUser; organisation: null }>('/super/exit-manage', {}),
  superDeleteOrganisation: (id: string, confirmName: string) =>
    request<any>(`/super/organisations/${id}`, { method: 'DELETE', body: JSON.stringify({ confirmName }) }),
  superUpdateUser: (id: string, body: unknown) => patch(`/super/users/${id}`, body),
  superDeleteUser: (id: string) => del(`/super/users/${id}`),
  superResetUserPassword: (id: string, sendEmail = false) =>
    post<{ ok: boolean; temporaryPassword: string; mustChangePassword: boolean; delivery: string; user: { id: string; name: string; email: string } }>(
      `/super/users/${id}/reset-password`, { sendEmail }),
  superUsers: (q?: string) => request<{ users: any[] }>(`/super/users${qs({ q })}`),
  superAudit: (params: Record<string, string | undefined> = {}) =>
    request<{ audit: any[] }>(`/super/audit${qs(params)}`),
  superHealth: () => request<{ health: any }>('/super/health'),
};
