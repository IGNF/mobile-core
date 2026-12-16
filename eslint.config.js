import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import { defineConfig, globalIgnores } from 'eslint/config';

export default defineConfig([
  // dist/ holds the build committed for the applications, coverage/ the report of `npm run test:coverage`.
  globalIgnores(['dist', 'coverage']),
  {
    files: ['**/*.ts'],
    extends: [js.configs.recommended, tseslint.configs.recommended],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
      // The rules on promises below need the types: ESLint reads them from the tsconfig.json closest to each file.
      parserOptions: {
        projectService: {
          allowDefaultProject: ['*.config.ts'],
        },
      },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      // A name starting with _ marks a variable or a parameter kept on purpose although unused.
      '@typescript-eslint/no-unused-vars': ['error', { varsIgnorePattern: '^_', argsIgnorePattern: '^_' }],
      // A promise neither awaited nor caught hides its error, and the code after it runs before it ends.
      '@typescript-eslint/no-floating-promises': 'error',
      // An async function given where a plain callback is expected: nobody waits for it or catches its error.
      '@typescript-eslint/no-misused-promises': 'error',
    },
  },
]);
