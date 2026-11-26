import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/**/*.spec.ts'],
    environment: 'node',
    // Beberapa file test memakai database test yang sama, jadi jangan dijalankan paralel.
    fileParallelism: false,
  },
})
