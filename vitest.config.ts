import { defineConfig } from 'vitest/config'

// 20 s: whole-import tests load the PDF and OCR code first, which takes over 5 s while other work keeps the PC busy.
export default defineConfig({ test: { include: ['tests/unit/**/*.test.ts'], environment: 'node', testTimeout: 20_000 } })
