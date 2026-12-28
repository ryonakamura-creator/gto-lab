import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import * as api from '../api/client';
import { recordVisit, stopCounting } from '../api/visits';

type Backend = 'checking' | 'online' | 'offline';
interface AuthState {
  backend: Backend;
  backendInfo: api.Health | null;
  user: api.User | null;
  /** ログインの期限が切れて、自動でログアウトしたか。ログインし直すと false に戻る。 */
  expired: boolean;
  login: (email: string, password: string) => Promise<void>;
  signup: (email: string, name: string, password: string) => Promise<void>;
  resetPassword: (token: string, password: string) => Promise<void>;
  logout: () => void;
  deleteAccount: (password: string) => Promise<void>;
}

const Ctx = createContext<AuthState | null>(null);

/** バックエンドの有無とログイン状態をアプリ全体に配る。 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [backend, setBackend] = useState<Backend>('checking');
  const [backendInfo, setBackendInfo] = useState<AuthState['backendInfo']>(null);
  const [user, setUser] = useState<api.User | null>(null);
  const [expired, setExpired] = useState(false);

  useEffect(() => {
    api.setSessionExpiredHandler(() => { setUser(null); setExpired(true); });
    void (async () => {
      if (api.isRemoteApi) void recordVisit('open');
      const h = await api.health();
      setBackend(h ? 'online' : 'offline');
      setBackendInfo(h);
      if (h && api.getToken()) {
        // トークンが無効なら、api 側が消して知らせてくる。サーバーの一時的なエラーではログアウトさせない
        try { setUser((await api.me()).user); } catch { /* ログインしていない状態のまま続ける */ }
      }
      // サーバーの起動中で届いていなければ、ここで送り直す
      if (h) void recordVisit('open');
    })();
  }, []);
  // 運営者のブラウザは、利用者数に入れない
  useEffect(() => { if (user?.owner) stopCounting(); }, [user]);

  const login = useCallback(async (email: string, password: string) => {
    const r = await api.login(email, password);
    api.setToken(r.token);
    setUser(r.user);
    setExpired(false);
  }, []);
  const signup = useCallback(async (email: string, name: string, password: string) => {
    const r = await api.signup(email, name, password);
    api.setToken(r.token);
    setUser(r.user);
    setExpired(false);
  }, []);
  const resetPassword = useCallback(async (token: string, password: string) => {
    const r = await api.resetPassword(token, password);
    api.setToken(r.token);
    setUser(r.user);
    setExpired(false);
  }, []);
  const logout = useCallback(() => { api.setToken(null); setUser(null); setExpired(false); }, []);
  const deleteAccount = useCallback(async (password: string) => { await api.deleteAccount(password); logout(); }, [logout]);

  const value = useMemo(() => ({ backend, backendInfo, user, expired, login, signup, resetPassword, logout, deleteAccount }), [backend, backendInfo, user, expired, login, signup, resetPassword, logout, deleteAccount]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth must be used inside AuthProvider');
  return v;
}
