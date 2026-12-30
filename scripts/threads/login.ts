const HOST = 'https://graph.threads.com';

/** 許可のあとに戻ってくる場所。Meta の設定に、これと 1 文字も違わないものを登録しておく。 */
export const REDIRECT = 'https://ryonakamura-creator.github.io/gto-lab/';

export const authorizeUrl = (appId: string, state: string) =>
  `https://threads.com/oauth/authorize?${new URLSearchParams({
    client_id: appId, redirect_uri: REDIRECT, scope: 'threads_basic,threads_content_publish', response_type: 'code', state,
  })}`;

/** 許可のあとの URL から、1 回だけ使えるコードを取り出す。 */
export function codeFrom(pasted: string, state: string): string {
  const url = pasted.trim();
  if (!URL.canParse(url)) throw new Error('URL を読めませんでした。アドレス欄の https:// から最後までを貼ってください');
  const q = new URL(url).searchParams;
  if (q.get('error')) throw new Error('許可がキャンセルされました');
  const code = q.get('code');
  if (!code) throw new Error('URL に code がありません。許可したあとに開いたページの URL を貼ってください');
  if (q.get('state') !== state) throw new Error('今回の許可の URL ではありません。最初からやり直してください');
  return code;
}

/** コードを、60 日使える鍵に替える。エラー文に秘密の値を出さない。 */
export async function longLivedToken(appId: string, secret: string, code: string): Promise<{ token: string; days: number }> {
  const hidden = [secret, code];
  const call = async (what: string, url: string, body?: URLSearchParams) => {
    try {
      const res = await fetch(url, { method: body ? 'POST' : 'GET', body, signal: AbortSignal.timeout(30_000) });
      const text = await res.text();
      if (!res.ok) throw new Error(`${res.status} ${text.slice(0, 300)}`);
      const json = JSON.parse(text) as { access_token?: string; expires_in?: number };
      if (!json.access_token) throw new Error('返事に鍵が入っていません');
      hidden.push(json.access_token);
      return { token: json.access_token, expires: json.expires_in ?? 0 };
    } catch (e) {
      const why = hidden.reduce((s, h) => s.replaceAll(h, '***').replaceAll(encodeURIComponent(h), '***'), e instanceof Error ? e.message : String(e));
      // eslint-disable-next-line preserve-caught-error -- 元のエラーには鍵が入っていることがあるので、cause には付けない
      throw new Error(`${what}に失敗しました: ${why}`);
    }
  };
  const short = await call('鍵の受け取り', `${HOST}/oauth/access_token`,
    new URLSearchParams({ client_id: appId, client_secret: secret, code, grant_type: 'authorization_code', redirect_uri: REDIRECT }));
  const long = await call('60 日の鍵への交換',
    `${HOST}/access_token?${new URLSearchParams({ grant_type: 'th_exchange_token', client_secret: secret, access_token: short.token })}`);
  return { token: long.token, days: Math.floor(long.expires / 86_400) };
}
