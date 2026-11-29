import { defineConfig } from 'vitest/config';

// Integration tests create throwaway databases; run test files one at a time to avoid template locks.
export default defineConfig({
  test: { fileParallelism: false },
});
