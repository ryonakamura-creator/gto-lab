import { useState, type FormEvent } from 'react';
import { ApiError, isRemoteApi, requestPasswordReset } from '../api/client';
import { useAuth } from './auth';
import { HeaderMenu } from './HeaderMenu';

/** ヘッダー右上のログイン / 登録とメニュー。バックエンドがない環境ではメニューだけを出す。 */
export function AccountMenu() {
  const { backend, backendInfo, user, expired, login, signup, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'login' | 'signup' | 'forgot'>('login');
  /** 再設定のメールを頼み終えたか */
  const [sent, setSent] = useState(false);
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [left, setLeft] = useState(false);

  const menu = <HeaderMenu userName={backend === 'online' ? user?.name : undefined} owner={user?.owner} onLogout={logout} onLeave={() => setLeaving(true)} />;
  if (backend !== 'online') {
    return <div className="account">{backend === 'checking' && isRemoteApi && <span className="muted">サーバー起動中…</span>}{menu}</div>;
  }
  if (user) {
    return (
      <div className="account">
        {menu}
        {leaving && <DeleteAccountModal onClose={() => setLeaving(false)} onDone={() => { setLeaving(false); setLeft(true); }} />}
      </div>
    );
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      if (mode === 'forgot') { await requestPasswordReset(email); setSent(true); return; }
      if (mode === 'login') await login(email, password);
      else await signup(email, name, password);
      setOpen(false); setLeft(false); setPassword('');
    } catch (err) {
      setError((err as Error).message);
    } finally { setBusy(false); }
  };

  const go = (m: typeof mode) => { setMode(m); setError(''); setSent(false); };
  const title = { login: 'ログイン', signup: 'アカウント登録', forgot: 'パスワードの再設定' }[mode];

  return (
    <div className="account">
      {expired && <span className="error" role="alert">ログインの期限が切れました。もう一度ログインしてください。</span>}
      {left && <span role="status">退会しました。保存したデータを消しました。</span>}
      <button className="btn small" onClick={() => setOpen(true)}>ログイン / 登録</button>
      {menu}
      {open && (
        <div className="modal-backdrop" onClick={() => setOpen(false)}>
          <form className="modal panel" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
            <h2>{title}</h2>
            <p className="sub">{mode === 'forgot' ? '登録したメールアドレスに、再設定のリンクを送ります。' : 'ログインすると、CPU 対戦の全ハンドがサーバー（Rails）に保存され、「成績分析」で苦手な場面を分析・復習できます。'}</p>
            {mode === 'signup' && (
              <div className="field"><label htmlFor="acc-name">表示名</label><input id="acc-name" type="text" value={name} onChange={(e) => setName(e.target.value)} required maxLength={30} /></div>
            )}
            <div className="field"><label htmlFor="acc-email">メールアドレス</label><input id="acc-email" type="text" inputMode="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></div>
            {mode !== 'forgot' && <div className="field"><label htmlFor="acc-pw">パスワード（8 文字以上）</label><input id="acc-pw" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} /></div>}
            {mode === 'login' && backendInfo?.password_reset && <button className="link-btn" type="button" onClick={() => go('forgot')}>パスワードを忘れた</button>}
            {sent && <p className="sub" role="status">登録があれば、数分以内にメールが届きます。リンクは 30 分間使えます。届かないときは、迷惑メールとアドレスの間違いを確認してください。</p>}
            {mode === 'signup' && (
              <p className="hint">
                {backendInfo?.password_reset ? 'パスワードを忘れたときに使うので、メールアドレスは正しく入力してください。' : 'パスワードの再設定はまだできないので、忘れないように保管してください。'}登録する前に
                <a href="#privacy" onClick={() => setOpen(false)}>個人情報の扱い</a>をご確認ください。
              </p>
            )}
            {error && <p className="error">{error}</p>}
            <div className="row" style={{ marginTop: 6 }}>
              <button className="btn" type="submit" disabled={busy || sent}>{busy ? '送信中…' : { login: 'ログイン', signup: '登録', forgot: 'メールを送る' }[mode]}</button>
              <button className="btn secondary" type="button" onClick={() => go(mode === 'login' ? 'signup' : 'login')}>
                {mode === 'login' ? 'アカウントを作る' : 'ログインに戻る'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

/** 退会の確認。取り消せないので、消えるものを示してパスワードを入れてもらう。 */
function DeleteAccountModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { deleteAccount } = useAuth();
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try { await deleteAccount(password); onDone(); } catch (err) { setError(err instanceof ApiError ? err.message : '通信できませんでした。もう一度試してください。'); setBusy(false); }
  };

  return (
    <div className="modal-backdrop" onClick={() => { if (!busy) onClose(); }}>
      <form className="modal panel" role="dialog" aria-label="退会" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <h2>退会しますか？</h2>
        <p className="sub">アカウントと、保存したハンド・成績・復習の記録をすべて消します。<b>元には戻せません。</b></p>
        <div className="field"><label htmlFor="leave-pw">確認のため、パスワードを入力してください</label><input id="leave-pw" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></div>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="row" style={{ marginTop: 6 }}>
          <button className="btn bad-btn" type="submit" disabled={busy}>{busy ? '削除中…' : 'すべて消して退会する'}</button>
          <button className="btn secondary" type="button" disabled={busy} onClick={onClose}>やめる</button>
        </div>
      </form>
    </div>
  );
}
