import { createContext, useContext, useState, useEffect, useCallback, type ReactNode } from 'react';
import { supabase } from '../lib/supabase';
import type { User, Session } from '@supabase/supabase-js';
import type { Profile } from '../types/database';

// ─── Local Storage Keys (offline cache) ──────────────────────────────────
const CACHE_PROFILE = 'medfield_cached_profile';
const CACHE_USER = 'medfield_cached_user';

function cacheToStorage(key: string, data: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(data));
  } catch { /* quota exceeded or private mode */ }
}

// Remove everything saved on this device about a customer
function clearPersonalCache() {
  try {
    Object.keys(localStorage)
      .filter((key) => key.startsWith('medfield_cached_') && key !== 'medfield_cached_products')
      .forEach((key) => localStorage.removeItem(key));
  } catch { /* storage unavailable */ }
}

function readFromStorage<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

// ─── Context Type ─────────────────────────────────────────────────────────
interface AuthContextType {
  user: User | null;
  profile: Profile | null;
  session: Session | null;
  loading: boolean;
  isOnline: boolean;
  signUp: (email: string, password: string, name: string, phone?: string) => Promise<{ error: string | null; needsConfirmation?: boolean }>;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  signInWithGoogle: () => Promise<{ error: string | null }>;
  signOut: () => Promise<void>;
  updateProfile: (data: Partial<Pick<Profile, 'name' | 'phone' | 'avatar_url'>>) => Promise<{ error: string | null }>;
  refreshProfile: () => Promise<void>;
  resetPassword: (email: string) => Promise<{ error: string | null }>;
  updatePassword: (password: string) => Promise<{ error: string | null }>;
}

/** Turns Supabase's reset-email errors into something a person can act on. */
function resetEmailError(message: string, status?: number): string {
  if (status === 429) return 'Too many reset emails were requested. Please wait a while, then try again.';
  if (/sending recovery email/i.test(message)) return 'We could not send the email right now. Please try again later or contact support.';
  return message;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

// ─── Provider ─────────────────────────────────────────────────────────────
export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(readFromStorage<Profile>(CACHE_PROFILE));
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [isOnline, setIsOnline] = useState(navigator.onLine);

  // Track online/offline status
  useEffect(() => {
    const goOnline = () => setIsOnline(true);
    const goOffline = () => setIsOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  // ── Fetch profile from Supabase ──
  const fetchProfile = useCallback(async (userId: string, email?: string) => {
    let { data } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .maybeSingle();

    // If profile is missing (406 or no data), auto-create it to prevent FK constraint failures on addresses/orders
    if (!data) {
      console.log('Profile missing, auto-creating...');
      const { data: newProfile, error: insertError } = await supabase
        .from('profiles')
        .insert({
          id: userId,
          name: email ? email.split('@')[0] : 'User',
          member_tier: 'standard',
        } as any)
        .select()
        .maybeSingle();
      
      if (!insertError && newProfile) {
        data = newProfile;
      }
    }

    if (data) {
      setProfile(data);
      cacheToStorage(CACHE_PROFILE, data);
    }
    return data;
  }, []);

  // ── Initialize: restore session ──
  useEffect(() => {
    let mounted = true;

    const initAuth = async () => {
      try {
        const { data: { session: currentSession } } = await supabase.auth.getSession();
        if (!mounted) return;

        if (currentSession?.user) {
          setSession(currentSession);
          setUser(currentSession.user);
          cacheToStorage(CACHE_USER, currentSession.user);
          await fetchProfile(currentSession.user.id, currentSession.user.email);
        } else {
          // Offline fallback: use cached user
          const cachedUser = readFromStorage<User>(CACHE_USER);
          if (cachedUser && !navigator.onLine) {
            setUser(cachedUser);
            // profile already loaded from cache in useState init
          } else if (navigator.onLine) {
            clearPersonalCache();
            setProfile(null);
          }
        }
      } catch {
        // Network error — use cached data
        const cachedUser = readFromStorage<User>(CACHE_USER);
        if (cachedUser) {
          setUser(cachedUser);
        }
      } finally {
        if (mounted) setLoading(false);
      }
    };

    initAuth();

    // Listen for auth state changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      async (event, newSession) => {
        if (!mounted) return;

        setSession(newSession);
        setUser(newSession?.user ?? null);

        if (newSession?.user) {
          cacheToStorage(CACHE_USER, newSession.user);
          await fetchProfile(newSession.user.id, newSession.user.email);
        } else if (event === 'SIGNED_OUT') {
          setProfile(null);
          clearPersonalCache();
        }
      }
    );

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [fetchProfile]);

  // ── Sign Up ──
  const signUp = useCallback(async (
    email: string,
    password: string,
    name: string,
    phone?: string,
  ): Promise<{ error: string | null; needsConfirmation?: boolean }> => {
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: { name, phone: phone || '' },
      },
    });

    if (error) return { error: error.message };

    // No session means Supabase is waiting for the customer to confirm their email
    if (!data.session) return { error: null, needsConfirmation: true };

    // The database creates the profile row when the account is created
    if (data.user) await fetchProfile(data.user.id, email);

    return { error: null };
  }, [fetchProfile]);

  // ── Sign In ──
  const signIn = useCallback(async (
    email: string,
    password: string,
  ): Promise<{ error: string | null }> => {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) return { error: error.message };
    return { error: null };
  }, []);

  // ── Sign In with Google OAuth ──
  const signInWithGoogle = useCallback(async (): Promise<{ error: string | null }> => {
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: window.location.origin,
      },
    });
    if (error) return { error: error.message };
    return { error: null };
  }, []);

  // ── Sign Out ──
  const signOut = useCallback(async () => {
    await supabase.auth.signOut();
    setUser(null);
    setProfile(null);
    setSession(null);
    clearPersonalCache();
  }, []);

  // ── Update Profile ──
  const updateProfile = useCallback(async (
    data: Partial<Pick<Profile, 'name' | 'phone' | 'avatar_url'>>,
  ): Promise<{ error: string | null }> => {
    if (!user) return { error: 'Not authenticated' };

    const { error } = await supabase
      .from('profiles')
      .update({ ...data, updated_at: new Date().toISOString() })
      .eq('id', user.id);

    if (error) return { error: error.message };

    await fetchProfile(user.id, user.email);
    return { error: null };
  }, [user, fetchProfile]);

  // ── Refresh Profile ──
  const refreshProfile = useCallback(async () => {
    if (user) {
      await fetchProfile(user.id, user.email);
    }
  }, [user, fetchProfile]);

  // ── Reset Password (Forgot Password) ──
  const resetPassword = useCallback(async (email: string): Promise<{ error: string | null }> => {
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/update-password`,
    });
    return { error: error ? resetEmailError(error.message, error.status) : null };
  }, []);

  // ── Update Password (After Reset) ──
  const updatePassword = useCallback(async (password: string): Promise<{ error: string | null }> => {
    const { error } = await supabase.auth.updateUser({ password });
    if (error) return { error: error.message };
    // Whoever knew the old password should not stay signed in elsewhere
    await supabase.auth.signOut({ scope: 'others' });
    return { error: null };
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        session,
        loading,
        isOnline,
        signUp,
        signIn,
        signInWithGoogle,
        signOut,
        updateProfile,
        refreshProfile,
        resetPassword,
        updatePassword,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

// ─── Hook ──────────────────────────────────────────────────────────────────
export function useAuth(): AuthContextType {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
