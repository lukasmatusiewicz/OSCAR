import fs from 'node:fs';
import { defineConfig, devices } from '@playwright/test';

const WINDOWS_CHROME_EXECUTABLE_PATHS = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
] as const;
const WINDOWS_PLATFORM = 'win32';
const CHROME_CHANNEL = 'chrome';

const SERVER_PORT = 3000;
const CLIENT_PORT = 5173;
const SERVER_HEALTH_URL = `http://localhost:${SERVER_PORT}/api/health`;
const CLIENT_BASE_URL = `http://localhost:${CLIENT_PORT}`;
const WEB_SERVER_TIMEOUT_MS = 60_000;
const TEST_TIMEOUT_MS = 30_000;
const EXPECT_TIMEOUT_MS = 10_000;
const TEST_DIR = './e2e';
const RETRIES = 0;
const WORKERS = 1;

function buildServerEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === 'string') {
      env[key] = value;
    }
  }
  return {
    ...env,
    NODE_ENV: 'development',
    PORT: String(SERVER_PORT),
    CORS_ORIGIN: CLIENT_BASE_URL,
    GEMINI_API_KEY: '',
    FIREBASE_PROJECT_ID: '',
    OSCAR_ALLOW_AUTH_BYPASS: '1',
    K_SERVICE: '',
  };
}

function buildClientEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === 'string') {
      env[key] = value;
    }
  }
  return {
    ...env,
    VITE_API_URL: '',
    VITE_API_BASE_URL: '',
    VITE_GATEWAY_URL: '',
    VITE_FIREBASE_API_KEY: '',
    VITE_NER_WORKER_URL: 'http://127.0.0.1:4199',
  };
}

function resolveChromiumChannel(): 'chrome' | undefined {
  if (process.env.CI) {
    return undefined;
  }
  if (
    process.platform === WINDOWS_PLATFORM &&
    WINDOWS_CHROME_EXECUTABLE_PATHS.some((executablePath) => fs.existsSync(executablePath))
  ) {
    return CHROME_CHANNEL;
  }
  return undefined;
}

const chromiumChannel = resolveChromiumChannel();

export default defineConfig({
  testDir: TEST_DIR,
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: RETRIES,
  workers: WORKERS,
  timeout: TEST_TIMEOUT_MS,
  expect: { timeout: EXPECT_TIMEOUT_MS },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: CLIENT_BASE_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        ...(chromiumChannel ? { channel: chromiumChannel } : {}),
      },
    },
  ],
  webServer: [
    {
      command:
        'npm --prefix server exec -- tsx --tsconfig server/tsconfig.json server/src/index.ts',
      url: SERVER_HEALTH_URL,
      reuseExistingServer: false,
      timeout: WEB_SERVER_TIMEOUT_MS,
      env: buildServerEnv(),
    },
    {
      command: `npm --prefix client run dev -- --port ${CLIENT_PORT} --strictPort`,
      url: CLIENT_BASE_URL,
      reuseExistingServer: false,
      timeout: WEB_SERVER_TIMEOUT_MS,
      env: buildClientEnv(),
    },
  ],
});
