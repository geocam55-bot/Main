import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config';

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: 'node',
      environmentMatchGlobs: [
        ['**/*.test.tsx', 'jsdom'],
        ['**/tests/**/*.tsx', 'jsdom'],
      ],
    },
  }),
);
