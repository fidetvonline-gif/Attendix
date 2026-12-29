import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api } from './api';
import type { Organisation, StaffUser } from './types';

interface AuthState {
  user: StaffUser | null; organisation: Organisation | null; loading: boolean;
  refresh: () => Promise<void>;
  login: (email: string, password: string) => Promise<{ user: StaffUser; organisation: Organisation | null }>;
  setup: (body: unknown) => Promise<{ user: StaffUser; organisation: Organisation; emailVerification?: { required: boolean; email: string; delivery: string; provider: string | null; expiresMinutes: number } }>;
  logout: () => Promise<void>;
  managing: boolean;
  manageOrganisation: (id: string) => Promise<void>;
  exitManage: () => Promise<void>;
}
const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<StaffUser | null>(null);
  const [organisation, setOrganisation] = useState<Organisation | null>(null);
  const [loading, setLoading] = useState(true);
  const refresh = async () => {
    try { const me = await api.me(); setUser(me.user); setOrganisation(me.organisation); }
    catch { setUser(null); setOrganisation(null); }
    finally { setLoading(false); }
  };
  useEffect(() => { void refresh(); }, []);
  const value: AuthState = {
    user, organisation, loading, refresh,
    login: async (email, password) => { const r = await api.login(email, password); setUser(r.user); setOrganisation(r.organisation); return r; },
    setup: async (body) => { const r = await api.createOrganisation(body); if (!r.emailVerification?.required) { setUser(r.user); setOrganisation(r.organisation); } return r; },
    logout: async () => { await api.logout().catch(() => {}); setUser(null); setOrganisation(null); },
    managing: Boolean(user?.role === 'super_admin' && user.managing && organisation),
    manageOrganisation: async (id) => {
      const r = await api.superManageOrganisation(id);
      setUser(r.user); setOrganisation(r.organisation);
    },
    exitManage: async () => {
      const r = await api.superExitManage();
      setUser(r.user); setOrganisation(null);
    },
  };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
