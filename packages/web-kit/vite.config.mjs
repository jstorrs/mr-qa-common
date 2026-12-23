import { defineConfig } from 'vite';

export default defineConfig({
  define: { __DCM2NIIX_VERSION__: JSON.stringify('test') },
  test: { include: ['test/unit/**/*.test.{ts,mjs}'], environment: 'node', testTimeout: 30_000 },
});
