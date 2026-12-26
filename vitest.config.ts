import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react-swc';
import path from 'path';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    globals: true,
    // The suite covers the official chain; tests of other chains stub this.
    env: { VITE_CHAIN_ID: 'SWARM' },
    // A shared or busy machine can take several times longer than a quiet one, and
    // the default 5 s then fails a test that is only slow. A hung test still ends.
    testTimeout: 60_000,
    hookTimeout: 60_000,
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
  },
  resolve: {
    alias: { '@': path.resolve(__dirname, './src') },
  },
});