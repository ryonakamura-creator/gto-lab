import { useEffect, useState, type FormEvent } from 'react';
import { ApiError } from '../api/client';
import { useAuth } from './auth';

const PREFIX = '#reset/';
const tokenFromHash = () => (location.hash.startsWith(PREFIX) ? location.hash.slice(PREFIX.length) : '');

/** 再設定のメールのリンク（#reset/トークン）から開くページ。 */
export function ResetPasswordView() {
  const { backend, resetPassword } = useAuth();
  const [token, setToken] = useState(tokenFromHash);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  // 読み取ったトークンは、履歴や画面の共有で漏れないようにアドレス欄から消す
  useEffect(() => {
    const read = () => {
      const t = tokenFromHash();
      if (!t) return;
      setToken(t); setError(''); setDone(false);
      history.replaceState(history.state, '', '#reset');
    };
    read();
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try { await resetPassword(token, password); setPassword(''); setDone(true); } catch (err) {
      setError(err instanceof ApiError ? err.message : '通信できませんでした。もう一度試してください。');
    } finally { setBusy(false); }
  };

  return (
    <section className="panel reset">
      <h2>パスワードの再設定</h2>
      {done ? <p role="status">パスワードを変えて、ログインしました。<a href="#play">対戦へ</a></p>
        : !token ? <p>メールに書かれたリンクを、もう一度開いてください。</p>
        : (
          <form onSubmit={submit}>
            <div className="field"><label htmlFor="reset-pw">新しいパスワード（8 文字以上）</label><input id="reset-pw" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} /></div>
            {error && <p className="error" role="alert">{error}</p>}
            {backend === 'offline' && <p className="error" role="alert">サーバーにつながりません。時間をおいて、リンクを開き直してください。</p>}
            <button className="btn" type="submit" disabled={busy || backend !== 'online'}>{busy ? '送信中…' : backend === 'checking' ? 'サーバー起動中…' : 'パスワードを変える'}</button>
          </form>
        )}
    </section>
  );
}
