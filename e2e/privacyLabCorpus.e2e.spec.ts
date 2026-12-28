import { test, expect, type Page } from '@playwright/test';
import { PII_CORPUS_10 } from './fixtures/piiCorpus10';

async function openPrivacyLab(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: /^privacy lab$/i }).click();
  await expect(page.getByTestId('privacy-lab-view')).toBeVisible();
}

function readMetricCount(text: string | null): number {
  const match = (text ?? '').match(/(\d+)\s*$/);
  return match ? Number.parseInt(match[1], 10) : -1;
}

test.describe('Privacy Lab 10-Document Synthetic Corpus E2E', () => {
  test('masks all 10 synthetic documents with exact rehydration PASS and zero configured cleartext leaks', async ({
    page,
  }) => {
    await openPrivacyLab(page);

    const input = page.getByTestId('privacy-lab-input');
    const maskedOutput = page.getByTestId('privacy-lab-masked-output');
    const rehydrationToggle = page.getByTestId('verify-rehydration-toggle');

    // Open rehydration panel once so every document verifies exact round-trip PASS
    await rehydrationToggle.click();
    const rehydrationPanel = page.getByTestId('rehydration-verification-panel');
    await expect(rehydrationPanel).toBeVisible();

    for (const doc of PII_CORPUS_10) {
      await input.fill(doc.text);
      await expect(input).toHaveValue(doc.text);

      // Exact round-trip rehydration check
      await expect(rehydrationPanel, `[${doc.id}] rehydration status`).toContainText(/PASS/i);

      // Assert zero cleartext leakage for mustNotLeak items
      const outputText = (await maskedOutput.textContent()) ?? '';
      for (const secret of doc.mustNotLeak) {
        expect(outputText, `[${doc.id}] leaked "${secret}"`).not.toContain(secret);
      }

      if (doc.expectZeroPerson) {
        const personCount = readMetricCount(await page.getByTestId('metric-person').textContent());
        expect(personCount, `[${doc.id}] expected 0 PERSON`).toBe(0);
      }

      if (doc.expectZeroPhone) {
        const phoneCount = readMetricCount(await page.getByTestId('metric-phone').textContent());
        expect(phoneCount, `[${doc.id}] expected 0 PHONE`).toBe(0);
      }
    }
  });

  test('single Tier-2 switch auto-runs with mocked /api/ner/analyze, shows loading indicator, overlays ML tokens, re-runs on edit, and reverts on OFF', async ({
    page,
  }) => {
    await openPrivacyLab(page);

    // Lower redundant button must be removed
    await expect(page.getByTestId('tier2-ner-check-btn')).toHaveCount(0);

    const toggle = page.getByTestId('tier2-toggle-switch');
    const isEnabled = await toggle.isEnabled();
    test.skip(
      !isEnabled,
      'VITE_NER_WORKER_URL is not configured in playwright.config.ts; re-run with VITE_NER_WORKER_URL=http://127.0.0.1:4199 to execute mocked Tier-2 toggle E2E.',
    );

    let callCount = 0;
    await page.route('**/api/ner/analyze', async (route) => {
      callCount += 1;
      const body = route.request().postDataJSON() as { text?: string };
      const text = body.text ?? '';
      const entities: Array<{
        type: string;
        text: string;
        start: number;
        end: number;
        score: number;
      }> = [];
      const target = text.includes('Acme Corp') ? 'Acme Corp' : text.includes('Northwind') ? 'Northwind' : '';
      if (target) {
        const start = text.indexOf(target);
        entities.push({
          type: 'ORG',
          text: target,
          start,
          end: start + target.length,
          score: 0.93,
        });
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          entities,
          modelId: 'onnx-community/gliner_multi-v2.1',
          durationMs: 1700,
        }),
      });
    });

    const input = page.getByTestId('privacy-lab-input');
    const maskedOutput = page.getByTestId('privacy-lab-masked-output');

    const firstText = 'Review contract with Acme Corp before Friday.';
    await input.fill(firstText);
    expect(callCount).toBe(0);

    // Toggle ON triggers auto-run with loading indicator and ML overlay
    await toggle.click();
    await expect(page.getByTestId('tier2-toggle-loading')).toBeVisible();
    await expect(page.getByTestId('tier2-overlay-token').first()).toBeVisible();
    await expect(maskedOutput).toContainText('[ML_ORG_1]');
    await expect(maskedOutput).not.toContainText('Acme Corp');
    await expect(page.getByTestId('tier2-toggle-loading')).toBeHidden();
    expect(callCount).toBe(1);

    // Editing input while ON auto-re-runs after debounce
    const secondText = 'Review contract with Northwind before Monday.';
    await input.fill(secondText);
    await expect.poll(() => callCount).toBe(2);
    await expect(maskedOutput).toContainText('[ML_ORG_1]');
    await expect(maskedOutput).not.toContainText('Northwind');

    // Toggle OFF reverts immediately to pure Tier-1
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByTestId('tier2-overlay-token')).toHaveCount(0);
    await expect(maskedOutput).toContainText('Northwind');
  });
});
