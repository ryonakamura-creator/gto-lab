import { loadEnv, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { GUIDES, renderGuide, renderSitemap } from './src/guides';

/**
 * 本番ビルドにだけ Content-Security-Policy を入れる（開発サーバーは HMR のためにインラインスクリプトを使うので除外）。
 * トークンを localStorage に置いているので、万一 XSS があっても外部のスクリプトを読み込めず、
 * 盗んだトークンを外部に送れないようにしておく（通信先は自分のオリジンと、設定した API だけ）。
 */
function contentSecurityPolicy(apiUrl: string): Plugin {
  const connect = ["'self'", apiUrl].filter(Boolean).join(' ');
  const policy = [
    "default-src 'self'",
    "script-src 'self'",
    "worker-src 'self'",
    `connect-src ${connect}`,
    // React の style 属性（席の位置・グラフの幅など）を使うので、style だけはインラインを許可する
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
  return {
    name: 'content-security-policy',
    apply: 'build',
    transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: policy }, injectTo: 'head-prepend' }],
  };
}

/** 解説ページ（guide/<slug>/index.html）に共通の <head>・ヘッダー・フッターを入れ、サイトマップも作る。 */
function guidePages(): Plugin {
  return {
    name: 'guide-pages',
    transformIndexHtml: {
      order: 'pre',
      handler: (html, ctx) => {
        const slug = /^\/guide\/([^/]+)\//.exec(ctx.path)?.[1];
        return slug ? renderGuide(html, slug) : html;
      },
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: renderSitemap() });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  return {
    base: './',
    plugins: [react(), guidePages(), contentSecurityPolicy(env.VITE_API_URL ?? '')],
    build: {
      // 対応ブラウザは Vite 5 の初期設定と同じにしておく（Vite 8 の初期設定だと Safari 16.4 より古い iPhone などが外れる）
      target: ['es2020', 'edge88', 'firefox78', 'chrome87', 'safari14'],
      rolldownOptions: {
        input: { app: 'index.html', ...Object.fromEntries(GUIDES.map((g) => [g.slug, `guide/${g.slug}/index.html`])) },
      },
    },
    // 大きい答えのファイルは、JS の式ではなく文字列として持つ（読み込みが速い）
    json: { stringify: true },
    worker: { format: 'es' },
    // 開発時は /api を Rails（docker compose の api サービス）に転送する
    server: { proxy: { '/api': process.env.API_PROXY ?? 'http://localhost:3000' } },
    test: { environment: 'node', testTimeout: 20_000, include: ['{src,scripts}/**/*.test.{ts,tsx}'] },
  };
});
