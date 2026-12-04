import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    // `__checks__` holds standalone dev verification scripts (run by hand via
    // tsx, never imported by the app). They print to stdout by design, so the
    // no-console rule doesn't apply — same rationale as `tests/**`.
    ignores: ['dist/**', 'node_modules/**', 'tests/**', 'src/**/__checks__/**', 'temp/**', 'uploads/**', 'pack-runtime/vendor/**', '*.js', 'eslint.config.mjs'],
  },
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.ts'],
    rules: {
      // ENGINEERING_STANDARDS: no `any`, logger not console.
      '@typescript-eslint/no-explicit-any': 'error',
      'no-console': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
    },
  },
);
