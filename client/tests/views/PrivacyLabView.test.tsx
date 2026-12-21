import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { PrivacyLabView } from '../../src/views/PrivacyLabView';
import { ClientCryptoService } from '../../src/services/ClientCryptoService';

describe('PrivacyLabView', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    ClientCryptoService.logout();
    ClientCryptoService.initializeSessionKey();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.sessionStorage.clear();
    ClientCryptoService.logout();
  });

  it('renders MemoEditor and PrivacyAuditPanel with live local PII masking preview', async () => {
    const onTaskCreated = vi.fn();
    const recordMaskedTokens = vi.fn();

    render(
      <PrivacyLabView
        hasActiveKey={true}
        totalTokensMasked={0}
        tokensByType={{}}
        sessionRiskLevel="NONE"
        draftsCount={0}
        recordMaskedTokens={recordMaskedTokens}
        onTaskCreated={onTaskCreated}
        onLogoutAndZeroKey={vi.fn()}
        onInitializeKey={vi.fn()}
      />,
    );

    expect(screen.getByText(/new confidential voice\/text memo/i)).toBeInTheDocument();
    expect(screen.getByText(/privacy shield & audit/i)).toBeInTheDocument();

    const textarea = screen.getByLabelText(/confidential memo input/i);
    fireEvent.change(textarea, {
      target: { value: 'Email alice@example.com about 1200 EUR invoice' },
    });

    await waitFor(() => {
      expect(screen.getByTestId('memo-token-preview-list')).toBeInTheDocument();
    });
  });

  it('renders key-cleared alert when hasActiveKey is false and triggers onInitializeKey', () => {
    const onInitializeKey = vi.fn();
    render(
      <PrivacyLabView
        hasActiveKey={false}
        totalTokensMasked={2}
        tokensByType={{ EMAIL: 1, AMOUNT_MONEY: 1 }}
        sessionRiskLevel="MEDIUM"
        draftsCount={1}
        recordMaskedTokens={vi.fn()}
        onTaskCreated={vi.fn()}
        onLogoutAndZeroKey={vi.fn()}
        onInitializeKey={onInitializeKey}
      />,
    );

    expect(screen.getByText(/ephemeral key memory cleared/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /init session key/i }));
    expect(onInitializeKey).toHaveBeenCalledTimes(1);
  });

  it('toggles internal simulateOffline state when onToggleSimulateOffline prop is omitted', () => {
    render(
      <PrivacyLabView
        hasActiveKey={true}
        totalTokensMasked={0}
        tokensByType={{}}
        sessionRiskLevel="NONE"
        draftsCount={0}
        recordMaskedTokens={vi.fn()}
        onTaskCreated={vi.fn()}
        onLogoutAndZeroKey={vi.fn()}
        onInitializeKey={vi.fn()}
      />,
    );

    const toggle = screen.getByTestId('simulate-offline-toggle');
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'true');
  });
});
