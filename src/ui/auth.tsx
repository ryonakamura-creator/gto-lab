import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import * as api from '../api/client';

type Backend = 'checking' | 'online' | 'offline';
interface AuthState {
  backend: Backend;
  backendInfo: { rails: string; ruby: string } | null;
  user: api.User | null;
  login: (email: string, password: string) => Promise<void>;
  signup: (email: string, name: string, password: string) => Promise<void>;
  logout: () => void;
}

const Ctx = createContext<AuthState | null>(null);

/** バックエンドの有無とログイン状態をアプリ全体に配る。 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [backend, setBackend] = useState<Backend>('checking');
  const [backendInfo, setBackendInfo] = useState<AuthState['backendInfo']>(null);
  const [user, setUser] = useState<api.User | null>(null);

  useEffect(() => {
    void (async () => {
      const h = await api.health();
      setBackend(h ? 'online' : 'offline');
      setBackendInfo(h);
      if (h && api.getToken()) {
        try { setUser((await api.me()).user); } catch (e) {
          // 消すのはトークンが無効なときだけ。サーバーの一時的なエラーでログアウトさせない
          if (e instanceof api.ApiError && e.status === 401) api.setToken(null);
        }
      }
    })();
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const r = await api.login(email, password);
    api.setToken(r.token);
    setUser(r.user);
  }, []);
  const signup = useCallback(async (email: string, name: string, password: string) => {
    const r = await api.signup(email, name, password);
    api.setToken(r.token);
    setUser(r.user);
  }, []);
  const logout = useCallback(() => { api.setToken(null); setUser(null); }, []);

  const value = useMemo(() => ({ backend, backendInfo, user, login, signup, logout }), [backend, backendInfo, user, login, signup, logout]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth must be used inside AuthProvider');
  return v;
}
