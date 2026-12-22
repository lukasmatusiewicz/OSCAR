import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { PrivacyLabView } from '../../src/views/PrivacyLabView';
import * as oscarShared from '@oscar/shared';
import { maskDeterministicPii, type PIIType } from '@oscar/shared';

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
});
