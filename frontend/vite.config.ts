/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    // Each test starts from fresh mocks: mockReset clears call history and
    // implementations (including vi.mock factory fns), restoreMocks puts
    // vi.spyOn targets such as console.error back.
    mockReset: true,
    restoreMocks: true,
  },
})
