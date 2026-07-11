import tseslint from 'typescript-eslint';

export default [
  ...tseslint.configs.recommended,
  {
    ignores: ['dist/**', 'node_modules/**'],
  },
  {
    // The engine is the product; it stays pure. Nothing under src/engine/ may
    // reach into the UI or the simulator — both are consumers of the engine.
    files: ['src/engine/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/ui/**', '**/sim/**', '*.css'],
              message:
                'Engine purity violation: src/engine/ must not import from ui/ or sim/. The engine is a pure library; UI and sim depend on it, never the reverse.',
            },
          ],
        },
      ],
    },
  },
];
