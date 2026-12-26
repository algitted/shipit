import js from '@eslint/js';
import globals from 'globals';

export default [
  js.configs.recommended,
  {
    languageOptions: { globals: globals.node },
    // Express needs 4 arguments to recognise an error handler, even if one is unused.
    rules: { 'no-unused-vars': ['error', { argsIgnorePattern: '^_' }] },
  },
];
