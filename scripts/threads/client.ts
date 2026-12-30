import type { Published } from './plan';

const API = 'https://graph.threads.com/v1.0';
const TIMEOUT = 30_000;
const PAGE_LIMIT = 20;

/** Threads の公式 API のうち、使う分だけ。鍵がエラー文やログに出ないように、ここから外へは渡さない。 */
export class Threads {
  constructor(private readonly token: string, private readonly wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))) {}

  me() {
    return this.call<{ id: string; username: string }>('GET', '/me', { fields: 'id,username' });
  }

  /** 自分の投稿を全部読む。読み切れないと同じものを 2 回出すおそれがあるので、途中で終わったら失敗にする。 */
  async published(): Promise<Published[]> {
    const all: Published[] = [];
    let after = '';
    for (let i = 0; i < PAGE_LIMIT; i++) {
      const page = await this.call<{ data: Published[]; paging?: { cursors?: { after?: string } } }>(
        'GET', '/me/threads', { fields: 'id,text,timestamp', limit: '100', ...(after && { after }) });
      if (!Array.isArray(page.data)) throw new Error('投稿の一覧を読めませんでした');
      all.push(...page.data);
      const next = page.paging?.cursors?.after;
      if (!page.data.length || !next || next === after) return all;
      after = next;
    }
    throw new Error('投稿が多すぎて、一覧を読み切れませんでした');
  }

  /** 画像つきで投稿する。画像の準備ができてから公開する。2 枚以上なら、1 枚ずつ用意してからまとめる。 */
  async publish(userId: string, p: { text: string; images: { url: string; alt: string }[]; topic: string; quoteId?: string }): Promise<string> {
    const create = async (params: Record<string, string>) => (await this.call<{ id: string }>('POST', `/${userId}/threads`, params)).id;
    const items = p.images.map((i) => ({ media_type: 'IMAGE', image_url: i.url, alt_text: i.alt }));
    let media: Record<string, string> = items[0];
    if (items.length > 1) {
      const children: string[] = [];
      for (const i of items) children.push(await create({ ...i, is_carousel_item: 'true' }));
      await Promise.all(children.map((c) => this.ready(c)));
      media = { media_type: 'CAROUSEL', children: children.join(',') };
    }
    const creation = await create({ ...media, text: p.text, topic_tag: p.topic, ...(p.quoteId && { quote_post_id: p.quoteId }) });
    await this.ready(creation);
    return (await this.call<{ id: string }>('POST', `/${userId}/threads_publish`, { creation_id: creation })).id;
  }

  private async ready(id: string) {
    for (let i = 0; i < 10; i++) {
      await this.wait(30_000);
      const s = await this.call<{ status: string; error_message?: string }>('GET', `/${id}`, { fields: 'status,error_message' });
      if (s.status === 'FINISHED') return;
      if (s.status !== 'IN_PROGRESS') throw new Error(`画像の準備に失敗しました（${s.status} ${s.error_message ?? ''}）`);
    }
    throw new Error('画像の準備が、時間内に終わりませんでした');
  }

  private async call<T>(method: 'GET' | 'POST', path: string, params: Record<string, string>): Promise<T> {
    const query = new URLSearchParams({ ...params, access_token: this.token });
    const get = method === 'GET';
    try {
      const res = await fetch(`${API}${path}${get ? `?${query}` : ''}`, { method, body: get ? undefined : query, signal: AbortSignal.timeout(TIMEOUT) });
      const body = await res.text();
      if (!res.ok) throw new Error(`${res.status} ${body.slice(0, 300)}`);
      return JSON.parse(body) as T;
    } catch (e) {
      const why = (e instanceof Error ? e.message : String(e)).replaceAll(this.token, '***').replaceAll(encodeURIComponent(this.token), '***');
      // eslint-disable-next-line preserve-caught-error -- 元のエラーには鍵が入っていることがあるので、cause には付けない
      throw new Error(`Threads への ${method} ${path} が失敗しました: ${why}`);
    }
  }
}
