import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { TokenPreviewBadge } from '../../../src/components/molecules/TokenPreviewBadge';
import { PIIType } from '@oscar/shared';

describe('TokenPreviewBadge', () => {
  it('renders masked token representation without leaking cleartext', () => {
    render(<TokenPreviewBadge token="[EMAIL_1]" type="EMAIL" />);
    const badge = screen.getByTestId('token-badge-EMAIL_1');
    expect(badge).toBeInTheDocument();
    expect(badge).toHaveTextContent('[EMAIL_1]');
    expect(badge).toHaveTextContent('[Email]');
    // Guarantee cleartext was not passed or rendered
    expect(screen.queryByText(/@/)).not.toBeInTheDocument();
  });

  it('renders all PII token types cleanly', () => {
    const types: PIIType[] = [
      'SECRET_KEY',
      'IBAN',
      'EMAIL',
      'PHONE',
      'AMOUNT_MONEY',
      'PERSON',
      'ADDRESS',
      'HEALTH_DATA',
      'NATIONAL_ID',
      'CUSTOMER_ID',
    ];

    types.forEach((t, i) => {
      const token = `[${t}_${i + 1}]`;
      const { unmount } = render(<TokenPreviewBadge token={token} type={t} />);
      expect(screen.getByRole('note')).toHaveAttribute(
        'aria-label',
        expect.stringContaining(token),
      );
      unmount();
    });

    // Explicitly assert HEALTH_DATA, NATIONAL_ID, and CUSTOMER_ID icons and labels
    const { unmount: unmountHealth } = render(
      <TokenPreviewBadge token="[HEALTH_DATA_1]" type="HEALTH_DATA" />,
    );
    expect(screen.getByText('🩺')).toBeInTheDocument();
    expect(screen.getByTestId('token-badge-HEALTH_DATA_1')).toHaveTextContent('[Health Data]');
    unmountHealth();

    const { unmount: unmountNatId } = render(
      <TokenPreviewBadge token="[NATIONAL_ID_1]" type="NATIONAL_ID" />,
    );
    expect(screen.getByText('🪪')).toBeInTheDocument();
    expect(screen.getByTestId('token-badge-NATIONAL_ID_1')).toHaveTextContent('[National ID]');
    unmountNatId();

    const { unmount: unmountCustId } = render(
      <TokenPreviewBadge token="[CUSTOMER_ID_1]" type="CUSTOMER_ID" />,
    );
    expect(screen.getByText('🏷️')).toBeInTheDocument();
    expect(screen.getByTestId('token-badge-CUSTOMER_ID_1')).toHaveTextContent('[Customer ID]');
    unmountCustId();

    // Fallback token type
    render(<TokenPreviewBadge token="[CUSTOM_1]" type={'CUSTOM' as unknown as PIIType} />);
    expect(screen.getByRole('note')).toHaveAttribute(
      'aria-label',
      expect.stringContaining('[CUSTOM_1]'),
    );
  });
});
