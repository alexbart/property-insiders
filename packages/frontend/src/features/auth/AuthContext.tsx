import { createContext, useContext, useState, useEffect, useCallback, type ReactNode } from 'react';
import { apiClient } from '@/lib/api';
import { env } from '@/lib/api/env';
import { clearLocalUatToken, localUatOrigin, setLocalUatToken, uatPasswordEnabled } from '@/lib/uat-password';
import type { AuthMeResponse } from './types';
import { fetchCurrentUser, logout as apiLogout, updateProfile as apiUpdateProfile } from './api';
import { supabase, onAuthStateChange, signInWithPassword, signOut as supabaseSignOut } from '@/lib/supabase/client';

interface AuthContextValue {
  user: AuthMeResponse | null;
  loading: boolean;
  error: Error | null;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  updateProfile: (data: { email?: string; password?: string; currentPassword?: string }) => Promise<void>;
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

  const login = useCallback(async (email: string, password: string) => {
    try {
      setLoading(true);
      setError(null);
      
      if (uatPasswordEnabled) {
        const origin = localUatOrigin(env.VITE_API_URL);
        const { data } = await apiClient.post<{ accessToken: string }>('/auth/login', { email, password });
        setLocalUatToken(data.accessToken, origin);
        try {
          setUser(await fetchCurrentUser());
        } catch (err) {
          clearLocalUatToken();
          setUser(null);
          throw err;
        }
        return;
      }

      // Sign in with Supabase
      const { error: signInError } = await signInWithPassword(email, password);
      
      if (signInError) {
        throw new Error(signInError.message);
      }
      
      // Fetch user profile from backend
      try {
        const profile = await fetchCurrentUser();
        setUser(profile);
      } catch (err) {
        await supabase?.auth.signOut({ scope: 'local' }).catch(() => undefined);
        setUser(null);
        throw err;
      }
    } catch (err) {
      setError(err as Error);
      throw err;
    } finally {
      setLoading(false);
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      setLoading(true);
      // Record the logout while the access token is still available.
      await apiLogout().catch(() => undefined);
      if (uatPasswordEnabled) {
        clearLocalUatToken();
        setUser(null);
        return;
      }
      const { error: signOutError } = await supabaseSignOut();
      if (signOutError) throw signOutError;
      setUser(null);
    } catch (err) {
      setError(err as Error);
    } finally {
      setLoading(false);
    }
  }, []);

  const updateProfile = useCallback(async (data: { email?: string; password?: string; currentPassword?: string }) => {
    try {
      setLoading(true);
      setError(null);
      if (uatPasswordEnabled) throw new Error('Local UAT credentials are managed by the seed operator');
      const updatedUser = await apiUpdateProfile(data);
      setUser(updatedUser);
    } catch (err) {
      setError(err as Error);
      throw err;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (uatPasswordEnabled) {
      setLoading(false);
      return;
    }
    // Initial session check
    let mounted = true;
    
    const initAuth = async () => {
      try {
        const session = await supabase?.auth.getSession();
        if (session?.data?.session) {
          await refreshUser();
        } else {
          setLoading(false);
        }
      } catch {
        setLoading(false);
      }
    };

    void initAuth();

    // Listen for auth state changes
    const { data: { subscription } } = onAuthStateChange((_event, session) => {
      if (!mounted) return;
      
      if (session) {
        // The HTTP interceptor reads the session. Run after Supabase releases its auth lock.
        setTimeout(() => {
          if (mounted) void refreshUser();
        }, 0);
      } else {
        setUser(null);
        setLoading(false);
      }
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [refreshUser]);

  const isAuthenticated = user !== null;

  const hasRole = useCallback((role: string) => {
    return user?.roles.includes(role) ?? false;
  }, [user]);

  const hasPermission = useCallback((permission: string) => {
    return user?.permissions.includes(permission) ?? false;
  }, [user]);

  return (
    <AuthContext.Provider value={{ user, loading, error, login, logout, refreshUser, updateProfile, isAuthenticated, hasRole, hasPermission }}>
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