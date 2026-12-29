import { createContext, useContext, useState, useEffect, useCallback, type ReactNode } from 'react';
import { apiClient } from '@/lib/api';
import { env } from '@/lib/api/env';
import { clearLocalUatToken, localUatOrigin, setLocalUatToken, uatPasswordEnabled } from '@/lib/uat-password';
import type { AuthMeResponse } from './types';
import { fetchCurrentUser, logout as apiLogout } from './api';

interface AuthContextValue {
  user: AuthMeResponse | null;
  loading: boolean;
  error: Error | null;
  login: (email: string, password: string, newPassword?: string, otp?: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  isAuthenticated: boolean;
  hasRole: (role: string) => boolean;
  hasPermission: (permission: string) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }): JSX.Element {
  const [user, setUser] = useState<AuthMeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);

  const refreshUser = useCallback(async () => {
    try {
      setLoading(true);
      const userData = await fetchCurrentUser();
      setUser(userData);
      setError(null);
    } catch (err) {
      setUser(null);
      setError(err as Error);
    } finally {
      setLoading(false);
    }
  }, []);

  const login = useCallback(async (email: string, password: string, newPassword?: string, otp?: string) => {
    setError(null);
    if (uatPasswordEnabled) {
      const origin = localUatOrigin(env.VITE_API_URL);
      const { data } = await apiClient.post<{ accessToken: string }>('/auth/login', { email, password });
      setLocalUatToken(data.accessToken, origin);
    } else {
      await apiClient.post('/auth/login', { email, password, newPassword, otp }, {
        validateStatus: status => status === 204,
      });
    }
    try {
      setUser(await fetchCurrentUser());
    } catch (err) {
      if (uatPasswordEnabled) clearLocalUatToken();
      else await apiLogout().catch(() => undefined);
      throw err;
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      await apiLogout();
    } catch (err) {
      if (!uatPasswordEnabled && (err as { status?: number }).status !== 401) {
        setError(new Error('Sign out failed. Please try again.'));
        return;
      }
    }
    if (uatPasswordEnabled) clearLocalUatToken();
    setUser(null);
    setError(null);
  }, []);

  useEffect(() => {
    let mounted = true;
    const expire = () => {
      if (uatPasswordEnabled) clearLocalUatToken();
      setUser(null);
    };
    window.addEventListener('session:expired', expire);
    if (uatPasswordEnabled) setLoading(false);
    else void fetchCurrentUser()
      .then(profile => { if (mounted) setUser(profile); })
      .catch((err: unknown) => {
        if (mounted && err instanceof Error && (err as { status?: number }).status !== 401) setError(err);
      })
      .finally(() => { if (mounted) setLoading(false); });
    return () => {
      mounted = false;
      window.removeEventListener('session:expired', expire);
    };
  }, []);

  const isAuthenticated = user !== null;

  const hasRole = useCallback((role: string) => {
    return user?.roles.includes(role) ?? false;
  }, [user]);

  const hasPermission = useCallback((permission: string) => {
    return user?.permissions.includes(permission) ?? false;
  }, [user]);

  return (
    <AuthContext.Provider value={{ user, loading, error, login, logout, refreshUser, isAuthenticated, hasRole, hasPermission }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}