import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { releaseChecks } from './worker/checks.ts';
import { serviceWorker } from './worker/plugin.ts';

export default defineConfig({
  plugins: [react(), serviceWorker(), releaseChecks()],
  test: {
    environment: 'jsdom',
    include: ['{src,worker}/**/*.test.{ts,tsx}'],
    setupFiles: ['src/testSetup.ts'],
    restoreMocks: true,
  },
});
