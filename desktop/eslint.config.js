import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import speculate from './eslint-rules/speculate.mjs';

export default tseslint.config(
  {
    ignores: [
      'dist',
      'dist-electron',
      'node_modules',
      'test-results',
      'playwright-report',
      'src/api/generated',
    ],
  },
  js.configs.recommended,
  {
    files: ['scripts/**/*.mjs', 'tests/**/fixtures/*.mjs'],
    languageOptions: {
      globals: {
        process: 'readonly',
        console: 'readonly',
        Buffer: 'readonly',
        URL: 'readonly',
        setTimeout: 'readonly',
        setInterval: 'readonly',
        fetch: 'readonly',
        AbortSignal: 'readonly',
      },
    },
  },
  ...tseslint.configs.recommended,
  {
    // Wording rules over the strings people read: screens, shell and the shared UI kit. Tests and the kit page are exempt.
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/kit/**', 'src/api/**', 'src/mock/**'],
    plugins: { speculate },
    rules: {
      'speculate/sentence-case': 'error',
      'speculate/one-verb': 'error',
    },
  },
);
