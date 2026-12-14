import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig({
  plugins: [react()],
  optimizeDeps: {
    // This alias points to app source with a Vite-only ?url worker import.
    // Let Vite transform it instead of bundling it into @pdfme/ui with esbuild.
    exclude: ['@pdfme/converter'],
  },
  resolve: {
    alias: [
      { find: /^@pdfme\/converter$/, replacement: fileURLToPath(new URL('./src/features/forms/pdfmeConverter.ts', import.meta.url)) },
      { find: /^bwip-js$/, replacement: fileURLToPath(new URL('../../packages/shared/src/qrBarcodeEngine.ts', import.meta.url)) },
    ],
  },
  build: {
    rollupOptions: {
      output: {
        /**
         * แยก dependency ที่แทบไม่เปลี่ยนออกจากโค้ดของแอป
         *
         * เดิม bundle ก้อนหลักอยู่ที่ 764 kB (gzip 210 kB) เกินเกณฑ์เตือน 500 kB ของ Vite
         * และเพราะรวมทุกอย่างไว้ก้อนเดียว การแก้โค้ดแอปเพียงบรรทัดเดียวก็ทำให้ผู้ใช้ต้องดาวน์โหลด
         * React/Supabase ใหม่ทั้งหมด ทั้งที่ไลบรารีเหล่านั้นไม่ได้เปลี่ยน
         * (พบตอน Pre-production QA audit 2026-08-13)
         */
        manualChunks: (id) => {
          const normalizedId = id.replaceAll('\\', '/');
          // Vite's preload helper is used by every lazy route. Capturing it in
          // a PDF chunk makes that entire chunk an eager entry dependency.
          if (normalizedId.includes('vite/preload-helper') || normalizedId.includes('commonjsHelpers')) return 'vendor-runtime';
          // DOMPurify is shared by the app and PDF schemas. Give it its own
          // chunk so importing the sanitizer does not pull in the PDF engine.
          if (normalizedId.includes('/node_modules/dompurify/')) return 'vendor-sanitize';
          if (normalizedId.includes('/node_modules/@pdfme/ui/')) return 'pdf-designer';
          if (normalizedId.includes('/node_modules/@pdfme/schemas/') || normalizedId.includes('/node_modules/@pdfme/generator/')) return 'pdf-engine';
          if (normalizedId.endsWith('/packages/shared/src/formFont.ts')) return 'vendor-form-font';
          if (normalizedId.includes('/node_modules/react/') || normalizedId.includes('/node_modules/react-dom/') || normalizedId.includes('/node_modules/react-router-dom/')) return 'vendor-react';
          if (normalizedId.includes('/node_modules/@supabase/supabase-js/')) return 'vendor-supabase';
          if (normalizedId.includes('/node_modules/@tanstack/react-query/')) return 'vendor-query';
          if (normalizedId.includes('/node_modules/react-hook-form/') || normalizedId.includes('/node_modules/@hookform/resolvers/') || normalizedId.includes('/node_modules/zod/')) return 'vendor-forms';
          if (normalizedId.includes('/node_modules/lucide-react/')) return 'vendor-icons';
          if (normalizedId.includes('/node_modules/date-fns/')) return 'vendor-date';
          return undefined;
        },
      },
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/setupTests.ts'],
    css: true,
    exclude: ['**/node_modules/**', '**/dist/**', './e2e/**'],
    /**
     * ค่าหลอกสำหรับเทสต์เท่านั้น — ไม่ใช่ความลับ และไม่ชี้ไปยังระบบจริงใด ๆ
     *
     * lib/supabase.ts เรียก createClient() ตั้งแต่ระดับ module ซึ่งจะโยน "supabaseUrl is required"
     * ทันทีที่ค่าว่าง เทสต์ที่ import หน้าจอใด ๆ ที่ใช้ apiClient จึงพังตั้งแต่ตอนโหลดไฟล์
     * เดิมมันผ่านบนเครื่องนักพัฒนาเพราะบังเอิญมี apps/web/.env.local อยู่ แต่ไฟล์นั้นถูก gitignore
     * เทสต์ชุดเดียวกันจึงล้มบน CI ที่ checkout มาสะอาด ๆ (พบตอนเปิด PR ก่อน go-live 2026-08-14)
     *
     * ตรึงค่าไว้ที่นี่เพื่อให้เทสต์ให้ผลเหมือนกันทุกเครื่อง และกันไม่ให้ unit test เผลอยิงไปยัง
     * Supabase จริงของใครก็ตามที่ตั้ง .env.local ไว้
     */
    env: {
      VITE_SUPABASE_URL: 'http://localhost:54321',
      VITE_SUPABASE_ANON_KEY: 'test-anon-key-not-a-real-credential',
      VITE_API_BASE_URL: 'http://localhost:8787',
      VITE_TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
    },
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      reporter: ['text-summary', 'json-summary'],
      reportsDirectory: 'coverage',
      thresholds: {
        lines: 27,
        statements: 24,
        functions: 17,
        branches: 20,
        'src/components/**': { lines: 61, statements: 59, functions: 57, branches: 59 },
        'src/hooks/**': { lines: 50, statements: 53, functions: 50, branches: 57 },
        'src/utils/**': { lines: 95, statements: 88, functions: 83, branches: 78 },
      },
    },
  },
});
