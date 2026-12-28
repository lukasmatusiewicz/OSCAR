import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { PrivacyLabView } from '../../src/views/PrivacyLabView';
import * as oscarShared from '@oscar/shared';
import { maskDeterministicPii, type NerWorkerResponse, type PIIType } from '@oscar/shared';
import * as nerWorkerClient from '../../src/services/NerWorkerClient';

const ALL_PII_TYPES: readonly PIIType[] = [
  'SECRET_KEY',
  'IBAN',
  'NATIONAL_ID',
  'HEALTH_DATA',
  'CUSTOMER_ID',
  'EMAIL',
  'PHONE',
  'AMOUNT_MONEY',
  'PERSON',
  'ADDRESS',
];

function getMetricValue(type: PIIType): number {
  const card = screen.getByTestId(`metric-${type.toLowerCase()}`);
  const match = card.textContent?.match(/(\d+)\s*$/);
  return match ? Number.parseInt(match[1], 10) : -1;
}

describe('PrivacyLabView (100% Local Side-by-Side Inspector)', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('renders honest Tier-1 scope disclosure and omits retired memo/voice/Firestore copy', () => {
    render(<PrivacyLabView />);

    const disclosure = screen.getByTestId('tier1-scope-disclosure');
    expect(disclosure).toHaveTextContent(/tier-1 rule-based detector/i);
    expect(disclosure).toHaveTextContent(/lowercase names/i);
    expect(disclosure).toHaveTextContent(/v2\.0/i);

    const viewText = screen.getByTestId('privacy-lab-view').textContent ?? '';
    expect(viewText).not.toMatch(/voice/i);
    expect(viewText).not.toMatch(/dictate/i);
    expect(viewText).not.toMatch(/drafts pending review/i);
    expect(viewText).not.toMatch(/zero cleartext pii reaches firestore/i);
  });

  it('performs live side-by-side masking with zero network fetch, retains input text, and clears on Clear', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    render(<PrivacyLabView />);

    const input = screen.getByTestId('privacy-lab-input') as HTMLTextAreaElement;
    const clearBtn = screen.getByTestId('privacy-lab-clear-btn');
    const maskedOutput = screen.getByTestId('privacy-lab-masked-output');

    expect(clearBtn).toBeDisabled();
    expect(maskedOutput).toHaveTextContent(/masked output will appear here/i);

    const sample =
      'Call Alice Newman at alice.newman@example.com or +49 30 12345678 regarding the 1500 EUR invoice.';
    fireEvent.change(input, { target: { value: sample } });

    // Input retains text
    expect(input.value).toBe(sample);
    expect(screen.getByTestId('privacy-lab-char-count')).toHaveTextContent(
      `${sample.length} characters`,
    );
    expect(clearBtn).toBeEnabled();

    // Masked output displays token chips and leaks no detected cleartext PII
    expect(maskedOutput).not.toHaveTextContent('Alice Newman');
    expect(maskedOutput).not.toHaveTextContent('alice.newman@example.com');
    expect(maskedOutput).not.toHaveTextContent('+49 30 12345678');
    expect(maskedOutput).toHaveTextContent('[PERSON_1]');
    expect(maskedOutput).toHaveTextContent('[EMAIL_1]');
    expect(maskedOutput).toHaveTextContent('[PHONE_1]');
    expect(maskedOutput).toHaveTextContent('[AMOUNT_MONEY_1]');

    // Zero network requests
    expect(fetchSpy).not.toHaveBeenCalled();

    // Clear resets input and masked output
    fireEvent.click(clearBtn);
    expect(input.value).toBe('');
    expect(clearBtn).toBeDisabled();
    expect(maskedOutput).toHaveTextContent(/masked output will appear here/i);
    expect(screen.getByTestId('metric-total')).toHaveTextContent('Total: 0');
  });

  it('renders all 10 PII category counters whose sum equals metric-total and maskDeterministicPii tokenCount', () => {
    render(<PrivacyLabView />);

    const sample = [
      'Secret key: sk-proj-abc12345678901234567890.',
      'IBAN: DE89370400440532013000.',
      'PESEL: 44051401359.',
      'Diagnosis: diabetes mellitus type 2.',
      'Customer ID: CUST-12345.',
      'Email: alice.newman@example.com.',
      'Phone: +49 30 12345678.',
      'Invoice: 2500 EUR.',
      'Contact: Alice Newman.',
      'Address: Berliner Strasse 123, 10115 Berlin.',
    ].join(' ');

    const expected = maskDeterministicPii(sample);
    const input = screen.getByTestId('privacy-lab-input');
    fireEvent.change(input, { target: { value: sample } });

    let sum = 0;
    for (const type of ALL_PII_TYPES) {
      expect(screen.getByTestId(`metric-${type.toLowerCase()}`)).toBeInTheDocument();
      sum += getMetricValue(type);
    }

    expect(screen.getByTestId('metric-total')).toHaveTextContent(`Total: ${expected.tokenCount}`);
    expect(sum).toBe(expected.tokenCount);
    expect(getMetricValue('SECRET_KEY')).toBeGreaterThanOrEqual(1);
    expect(getMetricValue('IBAN')).toBeGreaterThanOrEqual(1);
    expect(getMetricValue('HEALTH_DATA')).toBeGreaterThanOrEqual(1);
    expect(getMetricValue('EMAIL')).toBeGreaterThanOrEqual(1);
    expect(getMetricValue('PHONE')).toBeGreaterThanOrEqual(1);
    expect(getMetricValue('AMOUNT_MONEY')).toBeGreaterThanOrEqual(1);
    expect(getMetricValue('PERSON')).toBeGreaterThanOrEqual(1);
  });

  it('toggles Verify Rehydration panel proving rehydrated output equals input', () => {
    render(<PrivacyLabView />);

    const sample =
      'Call Alice Newman at alice.newman@example.com or +49 30 12345678. Diagnosis: asthma.';
    fireEvent.change(screen.getByTestId('privacy-lab-input'), { target: { value: sample } });

    const toggle = screen.getByTestId('verify-rehydration-toggle');
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByTestId('rehydration-verification-panel')).not.toBeInTheDocument();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'true');

    const panel = screen.getByTestId('rehydration-verification-panel');
    expect(panel).toBeInTheDocument();
    expect(panel).toHaveTextContent(/PASS/i);
    expect(panel).toHaveTextContent(/exact match/i);
    expect(panel).toHaveTextContent(sample);

    // Clearing input collapses the rehydration panel
    fireEvent.click(screen.getByTestId('privacy-lab-clear-btn'));
    expect(screen.queryByTestId('rehydration-verification-panel')).not.toBeInTheDocument();
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
  });

  it('works cleanly with zero session key initialized and shows empty-input rehydration state', () => {
    render(<PrivacyLabView />);

    fireEvent.click(screen.getByTestId('verify-rehydration-toggle'));
    const panel = screen.getByTestId('rehydration-verification-panel');
    expect(panel).toHaveTextContent(/PASS/i);
    expect(panel).toHaveTextContent(/\(empty input\)/i);
  });

  it('handles singular token label, repeated entities, unknown bracket tokens, and literal token collision avoidance', () => {
    render(<PrivacyLabView />);

    const input = screen.getByTestId('privacy-lab-input');

    // Singular token count
    fireEvent.change(input, { target: { value: 'Email alice@example.com' } });
    expect(screen.getByTestId('privacy-lab-view')).toHaveTextContent('1 token masked');

    // Repeated entity + literal unknown token not in tokenMap
    fireEvent.change(input, {
      target: {
        value: 'Contact alice@example.com and again alice@example.com (ref [PHONE_99])',
      },
    });
    const maskedOutput = screen.getByTestId('privacy-lab-masked-output');
    expect(maskedOutput).toHaveTextContent('[PHONE_99]');
    expect(maskedOutput).toHaveTextContent('[EMAIL_1]');

    // Literal [EMAIL_1] does not collide with real alice@example.com (assigned [EMAIL_2])
    const literalSample = 'Literal [EMAIL_1] plus real alice@example.com';
    fireEvent.change(input, {
      target: { value: literalSample },
    });
    expect(maskedOutput).toHaveTextContent('[EMAIL_1]');
    expect(maskedOutput).toHaveTextContent('[EMAIL_2]');
    fireEvent.click(screen.getByTestId('verify-rehydration-toggle'));
    const panel = screen.getByTestId('rehydration-verification-panel');
    expect(panel).toHaveTextContent(/PASS/i);
    expect(panel).toHaveTextContent(/exact match/i);
    expect(panel).toHaveTextContent(literalSample);
  });

  it('displays FAIL mismatch banner when rehydrateTokens returns a mismatched string', () => {
    vi.spyOn(oscarShared, 'rehydrateTokens').mockReturnValue('Email corrupted@example.com');

    render(<PrivacyLabView />);

    const input = screen.getByTestId('privacy-lab-input');
    fireEvent.change(input, { target: { value: 'Email alice@example.com' } });
    fireEvent.click(screen.getByTestId('verify-rehydration-toggle'));

    const panel = screen.getByTestId('rehydration-verification-panel');
    expect(panel).toHaveTextContent(/FAIL/i);
    expect(panel).toHaveTextContent(/Mismatch detected/i);
  });

  it('shows factual unconfigured note when VITE_NER_WORKER_URL is unset, removes lower button, and makes zero fetch calls', () => {
    vi.stubEnv('VITE_NER_WORKER_URL', '');
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    render(<PrivacyLabView />);

    const input = screen.getByTestId('privacy-lab-input');
    fireEvent.change(input, { target: { value: 'Alice Newman visited Berlin' } });

    expect(screen.getByTestId('tier2-ner-unconfigured-note')).toHaveTextContent(
      /VITE_NER_WORKER_URL/i,
    );
    expect(screen.getByTestId('tier2-ner-unconfigured-note')).toHaveTextContent(/100% local/i);

    expect(screen.queryByTestId('tier2-ner-check-btn')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /check with tier-2/i })).not.toBeInTheDocument();
    expect(screen.getByTestId('tier2-toggle-switch')).toBeDisabled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('runs optional Tier-2 NER via toggle switch, shows loading indicator next to toggle, renders side-by-side reconciled entities, and clears stale results on input edit', async () => {
    vi.stubEnv('VITE_NER_WORKER_URL', 'https://ner-worker.example.com');

    let resolveWorker!: (value: NerWorkerResponse) => void;
    const analyzeSpy = vi.spyOn(nerWorkerClient, 'analyzeWithTier2Ner').mockImplementation(
      () =>
        new Promise<NerWorkerResponse>((resolve) => {
          resolveWorker = resolve;
        }),
    );

    render(<PrivacyLabView />);

    const sample = 'Call Alice Newman at Acme Corp in New York about GDPR.';
    const input = screen.getByTestId('privacy-lab-input') as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: sample } });

    // No automatic call while toggle is OFF
    expect(analyzeSpy).not.toHaveBeenCalled();
    expect(screen.queryByTestId('tier2-ner-check-btn')).not.toBeInTheDocument();

    const toggle = screen.getByTestId('tier2-toggle-switch');
    expect(toggle).toBeEnabled();
    fireEvent.click(toggle);

    expect(analyzeSpy).toHaveBeenCalledTimes(1);
    expect(analyzeSpy.mock.calls[0][0]).toBe(sample);
    expect(screen.getByTestId('tier2-toggle-loading')).toHaveTextContent(/analyzing/i);
    expect(screen.getByTestId('tier2-ner-loading')).toHaveTextContent(
      /Analyzing with Tier-2 ONNX NER/i,
    );

    const aliceStart = sample.indexOf('Alice Newman');
    const acmeStart = sample.indexOf('Acme Corp');
    const nyStart = sample.indexOf('New York');
    const gdprStart = sample.indexOf('GDPR');

    resolveWorker({
      entities: [
        { type: 'PER', text: 'Alice Newman', start: aliceStart, end: aliceStart + 12, score: 0.98 },
        { type: 'ORG', text: 'Acme Corp', start: acmeStart, end: acmeStart + 9, score: 0.89 },
        { type: 'LOC', text: 'New York', start: nyStart, end: nyStart + 8, score: 0.94 },
        { type: 'MISC', text: 'GDPR', start: gdprStart, end: gdprStart + 4, score: 0.81 },
        { type: 'ORG', text: 'Alice Newman', start: aliceStart, end: aliceStart + 12, score: 0.72 },
      ],
      modelId: 'Xenova/bert-base-multilingual-cased-ner-hrl',
      durationMs: 215.4,
    });

    await waitFor(() => {
      expect(screen.getByTestId('tier2-ner-results')).toBeInTheDocument();
    });

    expect(screen.queryByTestId('tier2-toggle-loading')).not.toBeInTheDocument();
    expect(screen.queryByTestId('tier2-ner-loading')).not.toBeInTheDocument();
    expect(screen.getByTestId('tier2-ner-metadata')).toHaveTextContent(
      'Xenova/bert-base-multilingual-cased-ner-hrl',
    );
    expect(screen.getByTestId('tier2-ner-metadata')).toHaveTextContent('0.2 s');

    expect(screen.getByTestId('tier1-comparison-column')).toHaveTextContent('Tier-1 (Rule-Based)');
    const tier2Col = screen.getByTestId('tier2-comparison-column');
    expect(tier2Col).toHaveTextContent('Alice Newman');
    expect(tier2Col).toHaveTextContent('confirmed');
    expect(tier2Col).toHaveTextContent('98%');
    expect(tier2Col).toHaveTextContent('Acme Corp');
    expect(tier2Col).toHaveTextContent('ORG');
    expect(tier2Col).toHaveTextContent('organization');
    expect(tier2Col).toHaveTextContent('89%');
    expect(tier2Col).toHaveTextContent('New York');
    expect(tier2Col).toHaveTextContent('LOC');
    expect(tier2Col).toHaveTextContent('location');
    expect(tier2Col).toHaveTextContent('reclassified');
    expect(tier2Col).toHaveTextContent('94%');
    expect(tier2Col).toHaveTextContent('GDPR');
    expect(tier2Col).toHaveTextContent('MISC');
    expect(tier2Col).toHaveTextContent('misc');
    expect(tier2Col).toHaveTextContent('tier2-only');
    expect(tier2Col).toHaveTextContent('81%');

    // Editing the textarea immediately clears stale Tier-2 results
    fireEvent.change(input, { target: { value: `${sample} Updated.` } });
    expect(screen.queryByTestId('tier2-ner-results')).not.toBeInTheDocument();
  });

  it('displays role=alert error banner on Tier-2 failure, clears toggle loading indicator, keeps input, and resets on Clear', async () => {
    vi.stubEnv('VITE_NER_WORKER_URL', 'https://ner-worker.example.com');
    vi.spyOn(nerWorkerClient, 'analyzeWithTier2Ner').mockRejectedValue(
      new nerWorkerClient.NerWorkerError('Worker unavailable', 503),
    );

    render(<PrivacyLabView />);

    const sample = 'Call Alice Newman regarding invoice.';
    const input = screen.getByTestId('privacy-lab-input') as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: sample } });
    fireEvent.click(screen.getByTestId('tier2-toggle-switch'));

    await waitFor(() => {
      expect(screen.getByTestId('tier2-ner-error')).toBeInTheDocument();
    });

    expect(screen.queryByTestId('tier2-toggle-loading')).not.toBeInTheDocument();
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Worker unavailable');
    expect(input.value).toBe(sample);

    fireEvent.click(screen.getByTestId('privacy-lab-clear-btn'));
    expect(input.value).toBe('');
    expect(screen.queryByTestId('tier2-ner-error')).not.toBeInTheDocument();
    expect(screen.queryByTestId('tier2-ner-results')).not.toBeInTheDocument();
  });

  it('cancels an in-flight Tier-2 request via Cancel button and handles generic Error and non-Error rejections', async () => {
    vi.stubEnv('VITE_NER_WORKER_URL', 'https://ner-worker.example.com');

    let capturedSignal: AbortSignal | undefined;
    const analyzeSpy = vi
      .spyOn(nerWorkerClient, 'analyzeWithTier2Ner')
      .mockImplementationOnce(async (_text, options) => {
        capturedSignal = options?.signal;
        return new Promise<NerWorkerResponse>((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        });
      })
      .mockRejectedValueOnce(new Error('Network down'))
      .mockRejectedValueOnce('unexpected-string-error');

    render(<PrivacyLabView />);

    const input = screen.getByTestId('privacy-lab-input');
    const toggle = screen.getByTestId('tier2-toggle-switch');
    fireEvent.change(input, { target: { value: 'Call Alice Newman.' } });

    // Cancel in-flight request
    fireEvent.click(toggle);
    expect(screen.getByTestId('tier2-toggle-loading')).toBeInTheDocument();
    const cancelBtn = screen.getByTestId('tier2-ner-cancel-btn');
    expect(cancelBtn).toBeInTheDocument();
    fireEvent.click(cancelBtn);

    expect(capturedSignal?.aborted).toBe(true);
    await waitFor(() => {
      expect(screen.queryByTestId('tier2-ner-loading')).not.toBeInTheDocument();
    });
    expect(screen.queryByTestId('tier2-toggle-loading')).not.toBeInTheDocument();
    expect(screen.queryByTestId('tier2-ner-error')).not.toBeInTheDocument();

    // Generic Error instance via toggle OFF -> ON
    fireEvent.click(toggle);
    fireEvent.click(toggle);
    await waitFor(() => {
      expect(screen.getByTestId('tier2-ner-error')).toHaveTextContent('Network down');
    });
    expect(screen.queryByTestId('tier2-toggle-loading')).not.toBeInTheDocument();

    // Non-Error rejection falls back to generic message
    fireEvent.click(toggle);
    fireEvent.click(toggle);
    await waitFor(() => {
      expect(screen.getByTestId('tier2-ner-error')).toHaveTextContent(
        'Tier-2 NER analysis failed. Please try again.',
      );
    });
    expect(screen.queryByTestId('tier2-toggle-loading')).not.toBeInTheDocument();

    expect(analyzeSpy).toHaveBeenCalledTimes(3);
  });

  it('renders Tier-1 10-Category PII Counter Breakdown above Input Text in DOM order', () => {
    render(<PrivacyLabView />);

    const breakdownSection = screen.getByTestId('tier1-breakdown-section');
    const input = screen.getByTestId('privacy-lab-input');

    expect(breakdownSection).toHaveTextContent(
      'Tier-1 (Rule-Based) — 10-Category PII Counter Breakdown',
    );
    const position = breakdownSection.compareDocumentPosition(input);
    expect(Boolean(position & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
  });

  it.each([
    { durationMs: 16075, expected: '16.1 s' },
    { durationMs: 420, expected: '0.4 s' },
    { durationMs: 30, expected: '< 0.1 s' },
  ])('formats Tier-2 durationMs=$durationMs as "$expected"', async ({ durationMs, expected }) => {
    vi.stubEnv('VITE_NER_WORKER_URL', 'https://ner-worker.example.com');
    vi.spyOn(nerWorkerClient, 'analyzeWithTier2Ner').mockResolvedValueOnce({
      entities: [],
      modelId: 'onnx-community/gliner_multi-v2.1',
      durationMs,
    });

    render(<PrivacyLabView />);

    fireEvent.change(screen.getByTestId('privacy-lab-input'), {
      target: { value: 'Sample input text.' },
    });
    fireEvent.click(screen.getByTestId('tier2-toggle-switch'));

    await waitFor(() => {
      expect(screen.getByTestId('tier2-ner-metadata')).toBeInTheDocument();
    });

    expect(screen.getByTestId('tier2-ner-metadata')).toHaveTextContent(`Duration: ${expected}`);
  });

  it('renders GLiNER zero-shot entity categories (ADDR, DATE, ID, CONTACT) with reconciliation status and confidence', async () => {
    vi.stubEnv('VITE_NER_WORKER_URL', 'https://ner-worker.example.com');

    const sample =
      'Mail to Berliner Strasse 123 on 2026-05-01, ID DE89370400440532013000, email alice@example.com.';
    const addrStart = sample.indexOf('Berliner Strasse 123');
    const dateStart = sample.indexOf('2026-05-01');
    const idStart = sample.indexOf('DE89370400440532013000');
    const contactStart = sample.indexOf('alice@example.com');

    vi.spyOn(nerWorkerClient, 'analyzeWithTier2Ner').mockResolvedValueOnce({
      entities: [
        {
          type: 'ADDR',
          text: 'Berliner Strasse 123',
          start: addrStart,
          end: addrStart + 20,
          score: 0.92,
        },
        { type: 'DATE', text: '2026-05-01', start: dateStart, end: dateStart + 10, score: 0.87 },
        {
          type: 'ID',
          text: 'DE89370400440532013000',
          start: idStart,
          end: idStart + 22,
          score: 0.99,
        },
        {
          type: 'CONTACT',
          text: 'alice@example.com',
          start: contactStart,
          end: contactStart + 17,
          score: 0.96,
        },
      ],
      modelId: 'onnx-community/gliner_multi-v2.1',
      durationMs: 1250,
    });

    render(<PrivacyLabView />);

    expect(screen.getByTestId('tier2-ner-section')).toHaveTextContent(
      /GLiNER multilingual zero-shot ONNX NER/i,
    );

    fireEvent.change(screen.getByTestId('privacy-lab-input'), { target: { value: sample } });
    fireEvent.click(screen.getByTestId('tier2-toggle-switch'));

    await waitFor(() => {
      expect(screen.getByTestId('tier2-ner-results')).toBeInTheDocument();
    });

    const tier2Col = screen.getByTestId('tier2-comparison-column');
    expect(tier2Col).toHaveTextContent('GLiNER Zero-Shot NER');
    expect(tier2Col).toHaveTextContent('ADDR');
    expect(tier2Col).toHaveTextContent('address');
    expect(tier2Col).toHaveTextContent('92%');
    expect(tier2Col).toHaveTextContent('DATE');
    expect(tier2Col).toHaveTextContent('date');
    expect(tier2Col).toHaveTextContent('tier2-only');
    expect(tier2Col).toHaveTextContent('87%');
    expect(tier2Col).toHaveTextContent('ID');
    expect(tier2Col).toHaveTextContent('identifier');
    expect(tier2Col).toHaveTextContent('confirmed');
    expect(tier2Col).toHaveTextContent('99%');
    expect(tier2Col).toHaveTextContent('CONTACT');
    expect(tier2Col).toHaveTextContent('contact');
    expect(tier2Col).toHaveTextContent('96%');
  });

  it('keeps Tier-2 toggle switch disabled with factual note when VITE_NER_WORKER_URL is unset', () => {
    vi.stubEnv('VITE_NER_WORKER_URL', '');
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    render(<PrivacyLabView />);

    const toggle = screen.getByTestId('tier2-toggle-switch');
    expect(toggle).toHaveAttribute('role', 'switch');
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    expect(toggle).toBeDisabled();
    expect(screen.getByTestId('tier2-toggle-disabled-note')).toHaveTextContent(
      /VITE_NER_WORKER_URL/i,
    );

    fireEvent.click(toggle);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('Tier-2 toggle OFF (default) makes zero fetch calls; toggling ON overlays non-overlapping ML tokens, updates Tier-1/Tier-2 counts, and passes exact round-trip rehydration', async () => {
    vi.stubEnv('VITE_NER_WORKER_URL', 'https://ner-worker.example.com');
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const sample =
      'Call Alice Newman at Acme Corp (literal [ML_ORG_1]) about GDPR in Warsaw on 2026-06-01.';
    const aliceStart = sample.indexOf('Alice Newman');
    const acmeStart = sample.indexOf('Acme Corp');
    const gdprStart = sample.indexOf('GDPR');
    const dateStart = sample.indexOf('2026-06-01');

    const analyzeSpy = vi.spyOn(nerWorkerClient, 'analyzeWithTier2Ner').mockResolvedValue({
      entities: [
        // Overlaps Tier-1 [PERSON_1] -> must NOT be overlaid
        { type: 'PER', text: 'Alice Newman', start: aliceStart, end: aliceStart + 12, score: 0.99 },
        // Literal [ML_ORG_1] exists in sample -> must pick [ML_ORG_2]
        { type: 'ORG', text: 'Acme Corp', start: acmeStart, end: acmeStart + 9, score: 0.91 },
        // Duplicate overlapping span with lower score -> must be skipped
        { type: 'MISC', text: 'Acme', start: acmeStart, end: acmeStart + 4, score: 0.55 },
        // Non-overlapping MISC & DATE
        { type: 'MISC', text: 'GDPR', start: gdprStart, end: gdprStart + 4, score: 0.85 },
        { type: 'DATE', text: '2026-06-01', start: dateStart, end: dateStart + 10, score: 0.88 },
        // Invalid out-of-bounds span -> safely ignored
        { type: 'LOC', text: 'Bad', start: -1, end: 5, score: 0.5 },
      ],
      modelId: 'onnx-community/gliner_multi-v2.1',
      durationMs: 1700,
    });

    render(<PrivacyLabView />);

    const input = screen.getByTestId('privacy-lab-input') as HTMLTextAreaElement;
    const toggle = screen.getByTestId('tier2-toggle-switch');
    const maskedOutput = screen.getByTestId('privacy-lab-masked-output');

    expect(toggle).toHaveAttribute('aria-checked', 'false');

    // Toggling ON with empty input triggers zero network requests
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    expect(analyzeSpy).not.toHaveBeenCalled();

    // Toggle back OFF, enter text, verify zero fetch while OFF
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    fireEvent.change(input, { target: { value: sample } });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(analyzeSpy).not.toHaveBeenCalled();

    // Toggle ON triggers analyzeWithTier2Ner and overlays non-overlapping spans
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    expect(analyzeSpy).toHaveBeenCalledTimes(1);

    await waitFor(() => {
      expect(screen.getByTestId('metric-tier2-added')).toBeInTheDocument();
    });

    // Pure Tier-1 token remains; overlapping PER span not duplicated
    expect(maskedOutput).toHaveTextContent('[PERSON_1]');
    expect(maskedOutput).not.toHaveTextContent('[ML_PER_1]');

    // Non-overlapping Tier-2 ML tokens overlaid without colliding with literal [ML_ORG_1]
    expect(maskedOutput).toHaveTextContent('[ML_ORG_1]');
    expect(maskedOutput).toHaveTextContent('[ML_ORG_2]');
    expect(maskedOutput).toHaveTextContent('[ML_MISC_1]');
    expect(maskedOutput).toHaveTextContent('[ML_DATE_1]');
    expect(maskedOutput).not.toHaveTextContent('Acme Corp');
    expect(maskedOutput).not.toHaveTextContent('GDPR');
    expect(maskedOutput).not.toHaveTextContent('2026-06-01');
    expect(screen.getAllByTestId('tier2-overlay-token')).toHaveLength(3);

    // Counter bar reflects Tier-1 and Tier-2 additions
    const expectedTier1 = maskDeterministicPii(sample).tokenCount;
    expect(screen.getByTestId('metric-tier1-count')).toHaveTextContent(`Tier-1: ${expectedTier1}`);
    expect(screen.getByTestId('metric-tier2-added')).toHaveTextContent('Tier-2: +3');

    // Exact round-trip rehydration holds with Tier-2 overlay enabled
    fireEvent.click(screen.getByTestId('verify-rehydration-toggle'));
    const rehydrationPanel = screen.getByTestId('rehydration-verification-panel');
    expect(rehydrationPanel).toHaveTextContent(/PASS/i);
    expect(rehydrationPanel).toHaveTextContent(/exact match/i);
    expect(rehydrationPanel).toHaveTextContent(sample);

    // Comparison panel shows rounded duration and modelId
    expect(screen.getByTestId('tier2-ner-metadata')).toHaveTextContent('1.7 s');
    expect(screen.getByTestId('tier2-ner-metadata')).toHaveTextContent(
      'onnx-community/gliner_multi-v2.1',
    );

    // Toggling OFF immediately reverts Live Masked Output to pure Tier-1 without losing inputText
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    expect(input.value).toBe(sample);
    expect(screen.queryByTestId('metric-tier2-added')).not.toBeInTheDocument();
    expect(screen.queryByTestId('tier2-overlay-token')).not.toBeInTheDocument();
    expect(maskedOutput).toHaveTextContent('[PERSON_1]');
    expect(maskedOutput).toHaveTextContent('Acme Corp');
    expect(maskedOutput).toHaveTextContent('GDPR');
    expect(maskedOutput).toHaveTextContent('2026-06-01');
  });

  it('clears stale Tier-2 overlay immediately when editing input and aborts in-flight request when toggled OFF', async () => {
    vi.stubEnv('VITE_NER_WORKER_URL', 'https://ner-worker.example.com');

    let capturedSignal: AbortSignal | undefined;
    const staleSample = 'Review the GDPR audit today.';
    const gdprStart = staleSample.indexOf('GDPR audit');
    vi.spyOn(nerWorkerClient, 'analyzeWithTier2Ner')
      .mockResolvedValueOnce({
        entities: [
          { type: 'MISC', text: 'GDPR audit', start: gdprStart, end: gdprStart + 10, score: 0.9 },
        ],
        modelId: 'onnx-community/gliner_multi-v2.1',
        durationMs: 900,
      })
      .mockImplementationOnce(async (_text, options) => {
        capturedSignal = options?.signal;
        return new Promise<NerWorkerResponse>((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        });
      });

    render(<PrivacyLabView />);

    const input = screen.getByTestId('privacy-lab-input') as HTMLTextAreaElement;
    const toggle = screen.getByTestId('tier2-toggle-switch');
    const maskedOutput = screen.getByTestId('privacy-lab-masked-output');

    fireEvent.change(input, { target: { value: staleSample } });
    fireEvent.click(toggle);

    await waitFor(() => {
      expect(screen.getAllByTestId('tier2-overlay-token')).toHaveLength(1);
    });
    expect(maskedOutput).toHaveTextContent('[ML_MISC_1]');

    // Editing input immediately clears stale Tier-2 overlay
    fireEvent.change(input, { target: { value: 'Review the GDPR audit tomorrow.' } });
    expect(screen.queryByTestId('tier2-overlay-token')).not.toBeInTheDocument();
    expect(screen.queryByTestId('metric-tier2-added')).not.toBeInTheDocument();
    expect(maskedOutput).toHaveTextContent('Review the GDPR audit tomorrow.');

    // Toggle OFF then ON starts an in-flight request; toggling OFF aborts it
    fireEvent.click(toggle);
    fireEvent.click(toggle);
    expect(screen.getByTestId('tier2-ner-loading')).toBeInTheDocument();
    fireEvent.click(toggle);
    expect(capturedSignal?.aborted).toBe(true);
    expect(screen.queryByTestId('tier2-ner-loading')).not.toBeInTheDocument();
    expect(input.value).toBe('Review the GDPR audit tomorrow.');
  });

  it('handles Tier-2 response with zero non-overlapping entities cleanly without showing Tier-2 added pill', async () => {
    vi.stubEnv('VITE_NER_WORKER_URL', 'https://ner-worker.example.com');
    const sample = 'Call Alice Newman now.';
    const start = sample.indexOf('Alice Newman');
    vi.spyOn(nerWorkerClient, 'analyzeWithTier2Ner').mockResolvedValueOnce({
      entities: [{ type: 'PER', text: 'Alice Newman', start, end: start + 12, score: 0.99 }],
      modelId: 'onnx-community/gliner_multi-v2.1',
      durationMs: 500,
    });

    render(<PrivacyLabView />);

    fireEvent.change(screen.getByTestId('privacy-lab-input'), { target: { value: sample } });
    fireEvent.click(screen.getByTestId('tier2-toggle-switch'));

    await waitFor(() => {
      expect(screen.getByTestId('tier2-ner-results')).toBeInTheDocument();
    });

    expect(screen.queryByTestId('tier2-overlay-token')).not.toBeInTheDocument();
    expect(screen.queryByTestId('metric-tier2-added')).not.toBeInTheDocument();
    expect(screen.getByTestId('privacy-lab-masked-output')).toHaveTextContent('[PERSON_1]');
  });

  it('auto-re-runs Tier-2 with ~600 ms debounce on input edits while ON and aborts on rapid edits, clear, and unmount', async () => {
    vi.useFakeTimers();
    vi.stubEnv('VITE_NER_WORKER_URL', 'https://ner-worker.example.com');

    const signals: AbortSignal[] = [];
    const analyzeSpy = vi
      .spyOn(nerWorkerClient, 'analyzeWithTier2Ner')
      .mockImplementation(async (_text, options) => {
        if (options?.signal) {
          signals.push(options.signal);
        }
        return new Promise<NerWorkerResponse>((resolve, reject) => {
          const timer = setTimeout(() => {
            resolve({
              entities: [],
              modelId: 'onnx-community/gliner_multi-v2.1',
              durationMs: 400,
            });
          }, 5000);
          options?.signal?.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(new DOMException('Aborted', 'AbortError'));
          });
        });
      });

    const { unmount } = render(<PrivacyLabView />);

    const input = screen.getByTestId('privacy-lab-input');
    const toggle = screen.getByTestId('tier2-toggle-switch');

    // Toggle ON with empty input -> no call
    fireEvent.click(toggle);
    expect(analyzeSpy).not.toHaveBeenCalled();

    // Rapid typing triggers only one debounced call after 600 ms
    fireEvent.change(input, { target: { value: 'Draft 1' } });
    fireEvent.change(input, { target: { value: 'Draft 2' } });
    fireEvent.change(input, { target: { value: 'Final draft' } });

    await act(async () => {
      vi.advanceTimersByTime(599);
    });
    expect(analyzeSpy).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(analyzeSpy).toHaveBeenCalledTimes(1);
    expect(analyzeSpy.mock.calls[0][0]).toBe('Final draft');
    expect(screen.getByTestId('tier2-toggle-loading')).toBeInTheDocument();

    // Typing again while request is in-flight aborts it immediately
    fireEvent.change(input, { target: { value: 'Next draft' } });
    expect(signals[0]?.aborted).toBe(true);
    expect(screen.queryByTestId('tier2-toggle-loading')).not.toBeInTheDocument();

    // Clearing input cancels pending debounce timer
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    fireEvent.click(screen.getByTestId('privacy-lab-clear-btn'));
    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    expect(analyzeSpy).toHaveBeenCalledTimes(1);

    // Trigger another request and unmount -> aborts in-flight request cleanly
    fireEvent.change(input, { target: { value: 'Unmount check' } });
    await act(async () => {
      vi.advanceTimersByTime(600);
    });
    expect(analyzeSpy).toHaveBeenCalledTimes(2);
    unmount();
    expect(signals[1]?.aborted).toBe(true);
  });
});
