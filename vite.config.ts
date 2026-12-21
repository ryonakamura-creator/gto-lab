import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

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

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  return {
    base: './',
    plugins: [react(), contentSecurityPolicy(env.VITE_API_URL ?? '')],
    worker: { format: 'es' },
    // 開発時は /api を Rails（docker compose の api サービス）に転送する
    server: { proxy: { '/api': process.env.API_PROXY ?? 'http://localhost:3000' } },
    test: { environment: 'node', include: ['src/**/*.test.ts'] },
  } as never;
});
