import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { AuthUser } from '@shared/types.ts';
import {
  api,
  getAuthToken,
  getDemoUserEmail,
  setActiveOrgId,
  setAuthToken,
  setDemoUserEmail,
} from '@/lib/api';
import { firebaseSignOut } from '@/lib/firebase';

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  isAuthenticated: boolean;
  refreshUser: () => Promise<void>;
  loginWithDemoEmail: (email: string) => Promise<void>;
  loginWithToken: (token: string) => Promise<void>;
  switchOrg: (orgId: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const qc = useQueryClient();

  const refreshUser = useCallback(async () => {
    const token = getAuthToken();
    const demoEmail = getDemoUserEmail();
    if (!token && !demoEmail) {
      setUser(null);
      setLoading(false);
      return;
    }
    try {
      const me = await api.get<AuthUser>('/auth/me');
      setUser(me);
      if (me.activeOrg?.id) setActiveOrgId(me.activeOrg.id);
    } catch {
      setUser(null);
      setAuthToken(null);
      setDemoUserEmail(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshUser();
  }, [refreshUser]);

  const loginWithDemoEmail = useCallback(
    async (email: string) => {
      setAuthToken(null);
      setDemoUserEmail(email);
      setActiveOrgId(null);
      setLoading(true);
      await refreshUser();
      qc.clear();
    },
    [qc, refreshUser],
  );

  const loginWithToken = useCallback(
    async (token: string) => {
      setDemoUserEmail(null);
      setAuthToken(token);
      setLoading(true);
      await refreshUser();
      qc.clear();
    },
    [qc, refreshUser],
  );

  const switchOrg = useCallback(
    async (orgId: string) => {
      setActiveOrgId(orgId);
      await refreshUser();
      qc.clear();
    },
    [qc, refreshUser],
  );

  const logout = useCallback(async () => {
    await firebaseSignOut().catch(() => undefined);
    setAuthToken(null);
    setDemoUserEmail(null);
    setActiveOrgId(null);
    setUser(null);
    qc.clear();
  }, [qc]);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        isAuthenticated: Boolean(user),
        refreshUser,
        loginWithDemoEmail,
        loginWithToken,
        switchOrg,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
