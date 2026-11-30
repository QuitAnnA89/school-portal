import tsconfigPaths from 'vite-tsconfig-paths';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    globalSetup: ['./test/global-setup.ts'],
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
  },
});
