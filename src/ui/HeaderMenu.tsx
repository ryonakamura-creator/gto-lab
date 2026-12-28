import { useEffect, useRef, useState } from 'react';
import { CONTACT_URL } from '../links';

/** 右上のメニュー。ログイン中だけ、ログアウトと退会も出す。運営者には利用者数も出す。 */
export function HeaderMenu({ userName, owner, onLogout, onLeave }: { userName?: string; owner?: boolean; onLogout: () => void; onLeave: () => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const close = () => setOpen(false);

  // メニューの外を押すか、Esc キーで閉じる
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); button.current?.focus(); } };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  return (
    <div className="menu" ref={box}>
      <button ref={button} className="btn secondary small menu-button" aria-expanded={open} aria-controls="header-menu" onClick={() => setOpen(!open)}>
        <span className="menu-name">{userName ?? 'メニュー'}</span> <span aria-hidden="true">▾</span>
      </button>
      {open && (
        <div className="menu-list" id="header-menu">
          <a href={CONTACT_URL} target="_blank" rel="noreferrer" onClick={close}>お問い合わせ ↗</a>
          <a href="#privacy" onClick={close}>個人情報の扱い</a>
          {owner && <a href="#visits" onClick={close}>利用者数</a>}
          {userName !== undefined && (
            <>
              <button onClick={() => { close(); onLogout(); }}>ログアウト</button>
              <button className="danger" onClick={() => { close(); onLeave(); }}>退会</button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
