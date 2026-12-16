import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

const noTrystero = {
  group: ['trystero', 'trystero/*', '@trystero-p2p/*'],
  message: 'Use src/net instead. Only src/net may import Trystero.',
};

export default defineConfig([
  globalIgnores(['dist/', 'node_modules/']),
  js.configs.recommended,
  ...tseslint.configs.recommended,
  reactHooks.configs.flat.recommended,
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
  },
  {
    // Trystero stays behind src/net, so the relay strategy can be swapped in one place.
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/net/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [noTrystero],
        },
      ],
    },
  },
  {
    // Rules, boards and the table reach the network only through the TableLink they are given.
    files: ['src/{games,boards,table}/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            noTrystero,
            { group: ['**/net', '**/net/**'], message: 'Games know nothing about the network. Use TableLink from src/table.' },
          ],
        },
      ],
    },
  },
  {
    files: ['worker/sw.ts'],
    languageOptions: { globals: globals.serviceworker },
  },
  {
    files: ['*.config.ts', 'worker/plugin.ts', 'worker/checks.ts', 'worker/*.test.ts'],
    languageOptions: { globals: globals.node },
  },
]);
