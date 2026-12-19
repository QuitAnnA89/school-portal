import tsconfigPaths from 'vite-tsconfig-paths';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    globalSetup: ['./test/global-setup.ts'],
    globals: true,
    fileParallelism: false,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // На Windows пул forks на Node 24.15 роняет воркеры
    // («Worker exited unexpectedly»), поэтому используем threads.
    // На остальных ОС оставляем значение по умолчанию.
    ...(process.platform === 'win32' ? { pool: 'threads' as const } : {}),
  },
});
