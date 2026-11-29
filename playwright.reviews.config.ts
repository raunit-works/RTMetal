import { defineConfig, devices } from '@playwright/test';

const externalBaseUrl = process.env.PW_BASE_URL;
const baseURL = externalBaseUrl ?? 'http://localhost:3013';

export default defineConfig({
  testDir: './tests',
  testMatch: /review-(ui|acceptance|product-page).*\.spec\.ts/,
  outputDir: './test-results/phase3a',
  reporter: 'list',
  workers: 1,
  timeout: 60000,
  use: {
    baseURL,
    trace: 'on-first-retry',
    actionTimeout: 15000,
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'mobile-chrome',
      use: { ...devices['Pixel 5'] },
    },
  ],
  webServer: externalBaseUrl
    ? undefined
    : {
        command: 'npm run dev',
        url: 'http://localhost:3013/dev/reviews-harness',
        reuseExistingServer: !process.env.CI,
        timeout: 120000,
        env: {
          PORT: '3013',
          NEXT_PUBLIC_ENABLE_REVIEW_UI: 'true',
          REVIEW_TEST_ROUTE_SOURCE: '1',
        },
      },
});
