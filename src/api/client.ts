import type { VisitEvent } from './visits';
/**
 * Rails API のクライアント。
 *
 * 開発時は Vite が /api を Rails（localhost:3000）にプロキシする。
 * GitHub Pages の公開版のようにバックエンドがない環境では health が失敗するので、
 * 呼び出し側はログインや成績保存の機能を隠して、これまでどおりオフラインで動く。
 */
const BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? '';
const TOKEN_KEY = 'gto-lab:token';

export interface User { id: number; email: string; name: string; /** 運営者か（利用者数を見られる） */ owner?: boolean }

export class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (t: string | null) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY));

let onSessionExpired: () => void = () => {};
/** ログインの期限が切れたとき（送ったトークンをサーバーが拒否したとき）に呼ぶ処理を登録する。 */
export const setSessionExpiredHandler = (fn: () => void) => { onSessionExpired = fn; };

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token = getToken();
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = res.status === 204 ? null : await res.json().catch(() => null) as unknown;
  // ログイン自体の 401 は「パスワード違い」なので除く。返事を待つ間にログインし直していたら、新しいトークンは消さない
  if (res.status === 401 && token && path !== '/login' && getToken() === token) {
    setToken(null);
    onSessionExpired();
  }
  if (!res.ok) throw new ApiError((data as { error?: string } | null)?.error ?? `HTTP ${res.status}`, res.status);
  return data as T;
}

/** API が別のサーバーにあるか（公開版）。無料プランのサーバーは寝ているので、起動を待つ必要がある。 */
export const isRemoteApi = BASE !== '';

export interface Health { ok: boolean; rails: string; ruby: string; password_reset?: boolean }

/** 1 回だけ確認する。502・通信失敗・時間切れ・JSON 以外の応答は、すべて null にする。 */
async function checkHealth(timeoutMs: number): Promise<Health | null> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${BASE}/api/health`, { signal: ctrl.signal });
    if (!res.ok || !res.headers.get('content-type')?.includes('json')) return null;
    return await res.json() as Health;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

/**
 * バックエンドが動いているか。
 * 開発時は 1 回だけ、8 秒まで待つ。
 * 公開版は、合計 120 秒まで 3 秒おきに確認し直す。Render の無料プランは 15 分アクセスがないと止まり、
 * 起動に 1 分ほどかかる。その間に 502 が返ることがあり、CORS のヘッダーがない 502 は fetch の例外になるので、
 * 失敗の種類は区別せずに待ち続ける。
 */
export async function health(remote = isRemoteApi): Promise<Health | null> {
  if (!remote) return checkHealth(8000);
  const deadline = Date.now() + 120_000;
  for (;;) {
    const h = await checkHealth(deadline - Date.now());
    if (h) return h;
    if (Date.now() + 3000 >= deadline) return null;
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
}

export const signup = (email: string, name: string, password: string) =>
  request<{ token: string; user: User }>('POST', '/signup', { user: { email, name, password } });
export const login = (email: string, password: string) => request<{ token: string; user: User }>('POST', '/login', { email, password });
/** 再設定のメールを頼む。登録がないアドレスでも同じ返事が来る（登録の有無を教えないため）。 */
export const requestPasswordReset = (email: string) => request<null>('POST', '/password_resets', { email });
/** メールのリンクに入っているトークンで、新しいパスワードに変える。そのままログインする。 */
export const resetPassword = (token: string, password: string) => request<{ token: string; user: User }>('PATCH', '/password_resets', { token, password });
/** 退会。アカウントと保存したデータをすべて消す。 */
export const deleteAccount = (password: string) => request<null>('POST', '/me/deletion', { password });
export const me = () => request<{ user: User }>('GET', '/me');

export interface OptionEvDto { id: string; label: string; ev: number; stdErr: number; /** 大きすぎるので「最善」の対象にしないオールイン */ oversized?: boolean }
export interface DecisionDto {
  street: number; board: string; hole_cards: string; hero_button: boolean; pot_bb: number; to_call_bb: number;
  players_in_hand: number; position: string; raises_before: number;
  chosen_id: string; chosen_label: string; equity: number; pot_odds: number; options: OptionEvDto[];
}
export interface HandDto {
  /** ハンドごとの番号。同じ番号を送り直しても、サーバーは 1 回しか保存しない。 */
  client_key?: string;
  stack_bb: number; net_bb: number; hero_button: boolean; players: number; hero_position: string; hero_cards: string; cpu_cards: string | null; board: string;
  result: 'win' | 'lose' | 'split'; showdown: boolean; log: unknown[]; decisions: DecisionDto[];
}
export const saveHand = (hand: HandDto) => request('POST', '/hands', { hand });

export interface SavedDecision extends DecisionDto {
  id: number; street_name: string; best_id: string; best_label: string; chosen_ev: number; best_ev: number; ev_loss: number;
  spot_type: string; spot_label: string; grade: 'best' | 'close' | 'mistake';
  coach?: CoachResult | null;
  /** 次に復習で出題する日（YYYY-MM-DD）。卒業したら null。サンプルにはない。 */
  next_review_on?: string | null;
  /** あと何回続けて正解すると卒業か */
  correct_answers_left?: number;
}
export interface Stats {
  summary: { hands: number; net_bb: number; bb_per_100: number; decisions: number; avg_ev_loss: number; good_rate: number;
    /** 今日出題する復習の数 */
    due_reviews: number;
    /** 復習したが、次の出題日がまだ来ていない数と、一番早い出題日 */
    waiting_reviews?: number; next_review_on?: string | null;
  };
  spots: { spot_type: string; label: string; count: number; avg_ev_loss: number; total_ev_loss: number; mistake_rate: number }[];
  daily: { date: string; hands: number; net_bb: number }[];
}
export const fetchStats = () => request<Stats>('GET', '/stats');
export const fetchReviews = () => request<SavedDecision[]>('GET', '/reviews');
export const answerReview = (id: number, choiceId: string) =>
  request<{ correct: boolean; loss: number; decision: SavedDecision }>('PATCH', `/reviews/${id}`, { choice_id: choiceId });

/** AI コーチの解説。数字は GTO Lab の計算結果と照合済みで、合わなかったときは本文（answer）を返さない。 */
export interface CoachAnswer {
  verdict: string;
  best_action_id: string;
  points: { text: string; figures: { fact: string; value: number }[] }[];
  tip: string;
}
export interface CoachResult {
  status: 'verified' | 'rejected';
  answer: CoachAnswer | null;
  problems: string[];
  attempts: number;
  model: string;
}
export const askCoach = (decisionId: number) => request<CoachResult>('POST', `/decisions/${decisionId}/coach`);

/**
 * 利用者数を 1 人分足す（誰かは送らない。src/api/visits.ts）。
 * サーバーが寝ている間に画面を閉じられても届きやすいように、事前確認（CORS のプリフライト）が要らない形で送り、keepalive を付ける。
 */
export async function postVisit(event: VisitEvent, firstInWeek: boolean, repeater: boolean): Promise<void> {
  const body = new URLSearchParams({ event, first_in_week: firstInWeek ? '1' : '0', repeater: repeater ? '1' : '0' });
  const res = await fetch(`${BASE}/api/visits`, { method: 'POST', body, keepalive: true, credentials: 'omit' });
  if (!res.ok) throw new ApiError(`HTTP ${res.status}`, res.status);
}
export interface VisitReport {
  /** 新しい順。drill は、サーバーが古い間は付いてこない。repeaters は open のうち、前の日までに来たことがある人 */
  days: { date: string; open: number; play: number; drill?: number; repeaters: number }[];
  weeks: { start: string; open: number; play: number; drill?: number }[];
}
export const fetchVisits = () => request<VisitReport>('GET', '/visits');
