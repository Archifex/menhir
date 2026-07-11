/// <reference types="vitest/config" />
import { defineConfig } from 'vite';

export default defineConfig({
  // Static-site deploy (GitHub Pages) serves from a subpath; relative base keeps assets working.
  base: './',
  test: {
    include: ['tests/**/*.test.ts', 'src/**/*.test.ts'],
  },
});
