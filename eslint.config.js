// Pen & Ink guardrails: accessibility, future-proofing, consistency.
import js from '@eslint/js';
import globals from 'globals';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';

export default [
  {
    // The WellHeard apps at /Reid, /Reid2, /Reid3, /talktest and /try are hand-built single pages: left as they are.
    // Vendored libraries and generated data aren't ours to lint.
    ignores: [
      'node_modules/**',
      'prep/new/**',
      'prep/ai/**',
      'prep/simple/**',
      'prep/duplex/**',
      'prep/*.min.js',
      'prep/qrcode.js',
      'data/**',
      'work/**',
      '.vercel/**',
    ],
  },
  js.configs.recommended,
  // Accessibility (strict). It checks JSX markup; the plain HTML pages here are reviewed by hand.
  { files: ['**/*.{jsx,tsx}'], ...jsxA11y.flatConfigs.strict },
  ...tseslint.configs.recommended.map((c) => ({ ...c, files: ['**/*.{ts,tsx}'] })),
  {
    files: ['api/**/*.js', 'scripts/**/*.{js,mjs}', 'test/**/*.js', '*.config.js'],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['prep/**/*.js', 'pilot/**/*.js', 'presentcare/**/*.js'],
    languageOptions: { sourceType: 'script', globals: globals.browser },
  },
  {
    rules: {
      'no-empty': ['error', { allowEmptyCatch: false }], // never swallow an error silently
      'no-control-regex': 'off', // the input cleaners strip control characters on purpose
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none' }],
    },
  },
  {
    files: ['**/*.{ts,tsx}'],
    rules: { '@typescript-eslint/no-explicit-any': 'warn' },
  },
  prettier, // last: turns off style rules Prettier handles
];
