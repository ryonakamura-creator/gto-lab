import { createHmac, randomBytes } from 'node:crypto';
import type { Published } from './plan';

const API = 'https://api.x.com/2';
const TIMEOUT = 60_000;
export interface Keys { apiKey: string; apiSecret: string; token: string; tokenSecret: string }

const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** OAuth 1.0a の署名。本文が JSON のときは、URL の ? の後と oauth_ の値だけを署名に入れる決まり。 */
export function authorization(method: string, url: string, k: Keys, nonce = randomBytes(16).toString('hex'), time = Math.floor(Date.now() / 1000)): string {
  const u = new URL(url);
  const oauth: [string, string][] = [
    ['oauth_consumer_key', k.apiKey], ['oauth_nonce', nonce], ['oauth_signature_method', 'HMAC-SHA1'], ['oauth_timestamp', String(time)], ['oauth_token', k.token], ['oauth_version', '1.0'],
  ];
  const params = [...oauth, ...u.searchParams].map(([a, b]) => [enc(a), enc(b)]).sort(([a, x], [b, y]) => (a < b ? -1 : a > b ? 1 : x < y ? -1 : 1)).map((p) => p.join('=')).join('&');
  const base = [method, enc(`${u.origin}${u.pathname}`), enc(params)].join('&');
  const signature = createHmac('sha1', `${enc(k.apiSecret)}&${enc(k.tokenSecret)}`).update(base).digest('base64');
  return `OAuth ${[...oauth, ['oauth_signature', signature]].map(([a, b]) => `${a}="${enc(b)}"`).join(', ')}`;
}

/** X の公式 API のうち、使う分だけ。返信・いいね・フォローをする機能は、わざと作らない。 */
export class X {
  constructor(private readonly keys: Keys) {}

  async me() {
    return (await this.call<{ data: { id: string; username: string } }>('GET', '/users/me')).data;
  }

  /** 最近の自分の投稿。読んだ件数だけ料金がかかるので、20 件だけ読む。 */
  async recent(userId: string): Promise<Published[]> {
    const r = await this.call<{ data?: Published[]; meta?: { result_count: number } }>('GET', `/users/${userId}/tweets?max_results=20&exclude=replies,retweets&tweet.fields=created_at,public_metrics`);
    if (!r.data && r.meta?.result_count !== 0) throw new Error('投稿の一覧を読めませんでした');
    return r.data ?? [];
  }

  async upload(image: Buffer): Promise<string> {
    return (await this.call<{ data: { id: string } }>('POST', '/media/upload', { media: image.toString('base64'), media_category: 'tweet_image' })).data.id;
  }

  async describe(id: string, alt: string) {
    await this.call('POST', '/media/metadata', { id, metadata: { alt_text: { text: alt } } });
  }

  async post(text: string, mediaId: string): Promise<string> {
    return (await this.call<{ data: { id: string } }>('POST', '/tweets', { text, media: { media_ids: [mediaId] } })).data.id;
  }

  private async call<T>(method: 'GET' | 'POST', path: string, json?: object): Promise<T> {
    const url = `${API}${path}`, where = `${method} ${path.split('?')[0]}`;
    try {
      const res = await fetch(url, {
        method, signal: AbortSignal.timeout(TIMEOUT), body: json && JSON.stringify(json),
        headers: { authorization: authorization(method, url, this.keys), ...(json && { 'content-type': 'application/json' }) },
      });
      const body = await res.text();
      if (!res.ok) throw new Error(`${res.status} ${body.slice(0, 300)}`);
      return JSON.parse(body) as T;
    } catch (e) {
      const why = [this.keys.apiKey, this.keys.apiSecret, this.keys.token, this.keys.tokenSecret].reduce((s, k) => s.replaceAll(k, '***'), e instanceof Error ? e.message : String(e));
      // eslint-disable-next-line preserve-caught-error -- 元のエラーには鍵が入っていることがあるので、cause には付けない
      throw new Error(`X への ${where} が失敗しました: ${why}`);
    }
  }
}
