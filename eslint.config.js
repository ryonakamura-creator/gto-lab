import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';

// 書き方の自動チェック（npm run lint）。型の情報も使い、await の付け忘れなどを見つける。
export default defineConfig(
  globalIgnores(['dist', 'backend']),
  { linterOptions: { reportUnusedDisableDirectives: 'error' } },
  {
    files: ['**/*.{ts,tsx}'],
    extends: [js.configs.recommended, tseslint.configs.recommendedTypeChecked],
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
      // onClick などに async 関数を渡すのは React では普通の書き方なので、属性だけは許す
      '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: { attributes: false } }],
      // 役の強さは「ストレート以上」のように数字の大小で比べる
      '@typescript-eslint/no-unsafe-enum-comparison': 'off',
      // Promise を返す型に合わせるため、await のない async 関数を書くことがある
      '@typescript-eslint/require-await': 'off',
    },
  },
  // テストでは、偽の関数に置き換えるために vi.mocked(solver.analyze) のようにメソッドだけを取り出す
  { files: ['**/*.test.{ts,tsx}'], rules: { '@typescript-eslint/unbound-method': 'off' } },
);
