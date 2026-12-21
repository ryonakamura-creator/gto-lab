import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: './',
  plugins: [react()],
  worker: { format: 'es' },
  // 開発時は /api を Rails（docker compose の api サービス）に転送する
  server: { proxy: { '/api': process.env.API_PROXY ?? 'http://localhost:3000' } },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
} as never);
