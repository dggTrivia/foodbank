import { defineConfig } from '@playwright/test';

const origin = 'http://127.0.0.1:5189';
export default defineConfig({
  testDir: './tests/browser',
  use: { baseURL: origin, viewport: { width: 390, height: 844 } },
  webServer: [{
    command: 'node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5189 --strictPort --mode test',
    url: origin,
    env: { VITE_SUPABASE_URL: '', VITE_SUPABASE_PUBLISHABLE_KEY: '' },
  }, {
    command: 'node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5190 --strictPort --mode test',
    url: 'http://127.0.0.1:5190',
    env: { VITE_SUPABASE_URL: 'https://foodbank-test.supabase.co', VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test' },
  }],
});
