import { cleanup, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { vi } from 'vitest';
import type { User } from '../api/client';
import { AuthProvider } from './auth';

/** 画面のテストで使う部品。サーバーの代わりに、決めておいた返事を返す。 */

export interface Reply { status?: number; body?: unknown }
type Handler = Reply | ((body: unknown) => Reply | Promise<Reply>);
export interface Call { route: string; body: unknown }

export const USER: User = { id: 1, email: 'test@example.com', name: 'テスト', owner: false };

/** 'POST /login' のような名前ごとに返事を決める。決めていない通信は 404 になる。呼ばれた通信の一覧を返す。 */
export function fakeServer(routes: Record<string, Handler>): Call[] {
  const all: Record<string, Handler> = { 'GET /health': { body: { ok: true, rails: '8', ruby: '3', password_reset: true } }, 'POST /visits': { body: null }, ...routes };
  const calls: Call[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const route = `${init?.method ?? 'GET'} ${url.replace(/^.*\/api/, '')}`;
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ route, body });
    const h = all[route] ?? { status: 404, body: { error: `返事を決めていない通信: ${route}` } };
    const { status = 200, body: reply = null } = typeof h === 'function' ? await h(body) : h;
    return new Response(JSON.stringify(reply), { status, headers: { 'content-type': 'application/json' } });
  }));
  return calls;
}

/** サーバーにつながらない状態。 */
export const noServer = () => vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));

export const show = (ui: ReactNode) => render(<AuthProvider>{ui}</AuthProvider>);

/** テストごとに、画面・保存した値・偽のサーバーを片付ける。 */
export function reset() {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
  location.hash = '';
}
