import { test, expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';

const SERVER_PORT = 3000;
const APP_ROOT_PATH = '/';
const MEMOS_API_PATH = '/api/memos';
const TASKS_API_PATH = '/api/tasks';
const TASKS_PATCH_PATH = '/api/tasks/';
const SERVER_TASKS_URL = `http://localhost:${SERVER_PORT}${TASKS_API_PATH}`;

const SESSION_STORAGE_KEY = 'oscar_session_key';
const ACTIVE_KEY_STATUS_TEXT = 'WebCrypto AES-256-GCM Active';
const ENCRYPTED_PLACEHOLDER_TEXT = '🔒 Encrypted Task Content';
const DETERMINISTIC_PROVENANCE_TITLE = 'Inference Provenance: DETERMINISTIC_FALLBACK';
const SIMULATED_OFFLINE_WARNING_TEXT = 'Simulated Offline mode active';

const HTTP_OK = 200;
const HTTP_CREATED = 201;
const ZERO_REQUESTS = 0;
const REQUEST_COUNT_INCREMENT = 1;

const HTTP_METHOD_GET = 'GET';
const HTTP_METHOD_POST = 'POST';
const HTTP_METHOD_PATCH = 'PATCH';

const SECURITY_STATUS_TEST_ID = 'security-status-box';
const MEMO_PREVIEW_LIST_TEST_ID = 'memo-token-preview-list';
const MEMO_OFFLINE_WARNING_TEST_ID = 'memo-offline-warning';
const UNDECRYPTABLE_TASKS_BANNER_TEST_ID = 'undecryptable-tasks-banner';
const FETCH_ERROR_BANNER_TEST_ID = 'fetch-error-banner';
const SIMULATE_OFFLINE_TOGGLE_TEST_ID = 'simulate-offline-toggle';

const TASK_CARD_SELECTOR = 'article[data-testid^="task-card-"]';
const TASK_STATUS_BADGE_SELECTOR = '[data-testid^="task-status-badge-"]';
const TASK_PROVENANCE_SELECTOR = '[data-testid^="task-provenance-"]';

const ARIA_ROLE_BUTTON = 'button';
const ARIA_ROLE_NOTE = 'note';
const ARIA_CHECKED_ATTR = 'aria-checked';
const ARIA_CHECKED_TRUE = 'true';
const PROVENANCE_TITLE_ATTR = 'title';

const MEMO_INPUT_LABEL = 'Confidential Memo Input';
const ENCRYPT_PROCESS_BUTTON = 'Encrypt & Process';
const CONFIRM_TASK_BUTTON = 'Confirm Task';

const STATUS_DRAFT = 'DRAFT';
const STATUS_PENDING = 'PENDING';

const MEMO_CONFIDENTIAL_INTAKE =
  'Call Alice Newman at alice.newman@example.com or +49 30 12345678 regarding the 1500 EUR invoice tomorrow.';
const ALICE_NAME = 'Alice Newman';
const ALICE_AMOUNT = '1500 EUR';
const TOKEN_PREVIEW_LABELS = ['Person', 'Email', 'Phone', 'Amount'] as const;

const MEMO_RELOAD_PERSISTENCE =
  'Review agreement with Bob Miller at bob.miller@example.com for 2400 USD.';
const BOB_NAME = 'Bob Miller';

const MEMO_OFFLINE_FALLBACK = 'Send budget of 950 EUR to Clara Novak at clara.novak@example.com.';
const CLARA_NAME = 'Clara Novak';
const CLARA_AMOUNT = '950 EUR';

interface TaskRecordSummary {
  id: string;
}

async function clearServerTasks(request: APIRequestContext): Promise<void> {
  const listResponse = await request.get(SERVER_TASKS_URL);
  expect(listResponse.status()).toBe(HTTP_OK);
  const tasks = (await listResponse.json()) as TaskRecordSummary[];
  for (const task of tasks) {
    const deleteResponse = await request.delete(`${SERVER_TASKS_URL}/${task.id}`);
    expect(deleteResponse.status()).toBe(HTTP_OK);
  }
}

async function openDashboardWithActiveKey(page: Page): Promise<void> {
  await page.goto(APP_ROOT_PATH);
  await expect(page.getByTestId(SECURITY_STATUS_TEST_ID)).toContainText(ACTIVE_KEY_STATUS_TEXT);
}

async function submitMemoAndWaitCreated(page: Page): Promise<void> {
  const createMemoResponsePromise = page.waitForResponse(
    (res) => res.url().includes(MEMOS_API_PATH) && res.request().method() === HTTP_METHOD_POST,
  );
  await page.getByRole(ARIA_ROLE_BUTTON, { name: ENCRYPT_PROCESS_BUTTON }).click();
  const createMemoResponse = await createMemoResponsePromise;
  expect(createMemoResponse.status()).toBe(HTTP_CREATED);
}

async function expectDecryptedTaskCard(
  page: Page,
  expectedTexts: readonly string[],
): Promise<Locator> {
  const taskCard = page.locator(TASK_CARD_SELECTOR).first();
  await expect(taskCard).toBeVisible();
  await expect(taskCard).not.toContainText(ENCRYPTED_PLACEHOLDER_TEXT);
  for (const expectedText of expectedTexts) {
    await expect(taskCard).toContainText(expectedText);
  }
  return taskCard;
}

async function expectDraftDeterministicTaskCard(
  page: Page,
  expectedTexts: readonly string[],
): Promise<Locator> {
  const taskCard = await expectDecryptedTaskCard(page, expectedTexts);
  await expect(taskCard.locator(TASK_STATUS_BADGE_SELECTOR)).toHaveText(STATUS_DRAFT);
  await expect(taskCard.locator(TASK_PROVENANCE_SELECTOR)).toHaveAttribute(
    PROVENANCE_TITLE_ATTR,
    DETERMINISTIC_PROVENANCE_TITLE,
  );
  return taskCard;
}

test.describe('OSCAR Browser E2E Suite', () => {
  test.beforeEach(async ({ request }) => {
    await clearServerTasks(request);
  });

  test.afterEach(async ({ request }) => {
    await clearServerTasks(request);
  });

  test('Local PII Shield Preview & Real Confidential Intake', async ({ page }) => {
    await openDashboardWithActiveKey(page);

    await page.getByLabel(MEMO_INPUT_LABEL).fill(MEMO_CONFIDENTIAL_INTAKE);

    const previewList = page.getByTestId(MEMO_PREVIEW_LIST_TEST_ID);
    await expect(previewList).toBeVisible();
    for (const label of TOKEN_PREVIEW_LABELS) {
      await expect(
        previewList.getByRole(ARIA_ROLE_NOTE, { name: new RegExp(`\\(${label}\\)$`) }),
      ).toBeVisible();
    }

    await submitMemoAndWaitCreated(page);

    await expect(page.getByTestId(MEMO_OFFLINE_WARNING_TEST_ID)).toBeHidden();

    const taskCard = await expectDraftDeterministicTaskCard(page, [ALICE_NAME, ALICE_AMOUNT]);

    const patchTaskResponsePromise = page.waitForResponse(
      (res) => res.url().includes(TASKS_PATCH_PATH) && res.request().method() === HTTP_METHOD_PATCH,
    );
    await taskCard.getByRole(ARIA_ROLE_BUTTON, { name: CONFIRM_TASK_BUTTON }).click();
    const patchTaskResponse = await patchTaskResponsePromise;
    expect(patchTaskResponse.status()).toBe(HTTP_OK);

    await expect(taskCard.locator(TASK_STATUS_BADGE_SELECTOR)).toHaveText(STATUS_PENDING);
  });

  test('Tab-Scoped Session Key Persistence Across F5 Reload', async ({ page }) => {
    await openDashboardWithActiveKey(page);

    const initialSessionKey = await page.evaluate(
      (storageKey) => window.sessionStorage.getItem(storageKey),
      SESSION_STORAGE_KEY,
    );
    expect(initialSessionKey).toBeTruthy();

    await page.getByLabel(MEMO_INPUT_LABEL).fill(MEMO_RELOAD_PERSISTENCE);
    await submitMemoAndWaitCreated(page);

    await expectDecryptedTaskCard(page, [BOB_NAME]);

    const fetchTasksPromise = page.waitForResponse(
      (res) => res.url().includes(TASKS_API_PATH) && res.request().method() === HTTP_METHOD_GET,
    );
    await page.reload();
    const fetchTasksResponse = await fetchTasksPromise;
    expect(fetchTasksResponse.status()).toBe(HTTP_OK);

    const reloadedSessionKey = await page.evaluate(
      (storageKey) => window.sessionStorage.getItem(storageKey),
      SESSION_STORAGE_KEY,
    );
    expect(reloadedSessionKey).toBe(initialSessionKey);

    await expect(page.getByTestId(SECURITY_STATUS_TEST_ID)).toContainText(ACTIVE_KEY_STATUS_TEXT);

    await expectDecryptedTaskCard(page, [BOB_NAME]);
    await expect(page.getByTestId(UNDECRYPTABLE_TASKS_BANNER_TEST_ID)).toBeHidden();
    await expect(page.getByTestId(FETCH_ERROR_BANNER_TEST_ID)).toBeHidden();
  });

  test('Simulate Offline Toggle & Local Fallback Flow', async ({ page }) => {
    await openDashboardWithActiveKey(page);

    let postMemoRequestCount = ZERO_REQUESTS;
    page.on('request', (req) => {
      if (req.method() === HTTP_METHOD_POST && req.url().includes(MEMOS_API_PATH)) {
        postMemoRequestCount += REQUEST_COUNT_INCREMENT;
      }
    });

    const offlineToggle = page.getByTestId(SIMULATE_OFFLINE_TOGGLE_TEST_ID);
    await offlineToggle.click();
    await expect(offlineToggle).toHaveAttribute(ARIA_CHECKED_ATTR, ARIA_CHECKED_TRUE);

    await page.getByLabel(MEMO_INPUT_LABEL).fill(MEMO_OFFLINE_FALLBACK);
    await page.getByRole(ARIA_ROLE_BUTTON, { name: ENCRYPT_PROCESS_BUTTON }).click();

    const offlineWarning = page.getByTestId(MEMO_OFFLINE_WARNING_TEST_ID);
    await expect(offlineWarning).toBeVisible();
    await expect(offlineWarning).toContainText(SIMULATED_OFFLINE_WARNING_TEXT);

    await expectDraftDeterministicTaskCard(page, [CLARA_NAME, CLARA_AMOUNT]);
    expect(postMemoRequestCount).toBe(ZERO_REQUESTS);
  });
});
