import { useState, type FormEvent } from 'react';
import { isRemoteApi } from '../api/client';
import { useAuth } from './auth';

/** ヘッダー右上のログイン / 登録。バックエンドがない環境では何も出さない。 */
export function AccountMenu() {
  const { backend, user, expired, login, signup, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (backend === 'checking' && isRemoteApi) return <div className="account muted">サーバー起動中…</div>;
  if (backend !== 'online') return null;
  if (user) {
    return (
      <div className="account">
        <span className="muted">ログイン中:</span> <b>{user.name}</b>
        <button className="btn secondary small" onClick={logout}>ログアウト</button>
      </div>
    );
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      if (mode === 'login') await login(email, password);
      else await signup(email, name, password);
      setOpen(false);
    } catch (err) {
      setError((err as Error).message);
    } finally { setBusy(false); }
  };

  return (
    <div className="account">
      {expired && <span className="error" role="alert">ログインの期限が切れました。もう一度ログインしてください。</span>}
      <button className="btn small" onClick={() => setOpen(true)}>ログイン / 登録</button>
      {open && (
        <div className="modal-backdrop" onClick={() => setOpen(false)}>
          <form className="modal panel" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
            <h2>{mode === 'login' ? 'ログイン' : 'アカウント登録'}</h2>
            <p className="sub">ログインすると、CPU 対戦の全ハンドがサーバー（Rails）に保存され、「成績分析」で苦手な場面を分析・復習できます。</p>
            {mode === 'signup' && (
              <div className="field"><label htmlFor="acc-name">表示名</label><input id="acc-name" type="text" value={name} onChange={(e) => setName(e.target.value)} required maxLength={30} /></div>
            )}
            <div className="field"><label htmlFor="acc-email">メールアドレス</label><input id="acc-email" type="text" inputMode="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></div>
            <div className="field"><label htmlFor="acc-pw">パスワード（8 文字以上）</label><input id="acc-pw" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} /></div>
            {error && <p className="error">{error}</p>}
            <div className="row" style={{ marginTop: 6 }}>
              <button className="btn" type="submit" disabled={busy}>{busy ? '送信中…' : mode === 'login' ? 'ログイン' : '登録'}</button>
              <button className="btn secondary" type="button" onClick={() => { setMode(mode === 'login' ? 'signup' : 'login'); setError(''); }}>
                {mode === 'login' ? 'アカウントを作る' : 'ログインに戻る'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
