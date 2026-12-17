import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { VaultKeyBundle } from '@oscar/shared';
import { VaultUnlockModal } from '../../../src/components/organisms/VaultUnlockModal';
import { VaultKeyService } from '../../../src/services/VaultKeyService';
import { DeviceTrustStorage } from '../../../src/services/DeviceTrustStorage';

describe('VaultUnlockModal', () => {
  const sampleDek = new Uint8Array(32).fill(7);
  const sampleBundle: VaultKeyBundle = {
    version: 1,
    slots: [
      {
        id: 'slot_yk_1',
        type: 'webauthn-prf',
        label: 'Primary YubiKey',
        credentialId: 'cred-abc',
        prfSalt: 'c2FsdA==',
        wrappedDek: 'd3JhcA==',
        iv: 'aXY=',
        createdAt: '2026-12-01T00:00:00.000Z',
      },
      {
        id: 'slot_rec_1',
        type: 'pbkdf2-recovery',
        label: 'Recovery Passphrase',
        salt: 'c2FsdA==',
        iterations: 600_000,
        wrappedDek: 'd3JhcA==',
        iv: 'aXY=',
        createdAt: '2026-12-01T00:00:00.000Z',
      },
    ],
    updatedAt: '2026-12-01T00:00:00.000Z',
  };

  beforeEach(() => {
    vi.spyOn(DeviceTrustStorage, 'trustDevice').mockResolvedValue({
      expiresAt: '2027-01-01T00:00:00.000Z',
      ttlDays: 45,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('unlocks via YubiKey button and persists device trust with configured TTL', async () => {
    vi.spyOn(VaultKeyService, 'unwrapWithYubiKey').mockResolvedValueOnce(sampleDek);
    const onUnlocked = vi.fn();

    render(<VaultUnlockModal bundle={sampleBundle} onUnlocked={onUnlocked} />);

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    const ttlInput = screen.getByLabelText(/trust duration/i);
    fireEvent.change(ttlInput, { target: { value: '45' } });

    fireEvent.click(screen.getByRole('button', { name: /unlock with primary yubikey/i }));

    await waitFor(() => {
      expect(onUnlocked).toHaveBeenCalledWith(sampleDek);
    });
    expect(DeviceTrustStorage.trustDevice).toHaveBeenCalledWith(sampleDek, 45);
  });

  it('unlocks via Recovery Passphrase without trusting device when checkbox unchecked', async () => {
    vi.spyOn(VaultKeyService, 'unwrapWithRecoveryPassphrase').mockResolvedValueOnce(sampleDek);
    const onUnlocked = vi.fn();

    render(<VaultUnlockModal bundle={sampleBundle} onUnlocked={onUnlocked} />);

    const trustCheckbox = screen.getByLabelText(/trust this device/i);
    fireEvent.click(trustCheckbox);

    const input = screen.getByLabelText(/recovery passphrase/i);
    fireEvent.change(input, { target: { value: 'my-secret-passphrase' } });
    fireEvent.click(screen.getByRole('button', { name: /unlock with recovery passphrase/i }));

    await waitFor(() => {
      expect(onUnlocked).toHaveBeenCalledWith(sampleDek);
    });
    expect(DeviceTrustStorage.trustDevice).not.toHaveBeenCalled();
  });

  it('renders accessible role="alert" error when passphrase or YubiKey unwrap fails', async () => {
    vi.spyOn(VaultKeyService, 'unwrapWithRecoveryPassphrase').mockRejectedValueOnce(
      new Error('Incorrect recovery passphrase'),
    );
    const onUnlocked = vi.fn();

    render(<VaultUnlockModal bundle={sampleBundle} onUnlocked={onUnlocked} />);

    fireEvent.change(screen.getByLabelText(/recovery passphrase/i), {
      target: { value: 'wrong' },
    });
    fireEvent.click(screen.getByRole('button', { name: /unlock with recovery passphrase/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Incorrect recovery passphrase');
    });
    expect(onUnlocked).not.toHaveBeenCalled();

    // Also test YubiKey unlock error
    vi.spyOn(VaultKeyService, 'unwrapWithYubiKey').mockRejectedValueOnce(
      new Error('Hardware key verification cancelled'),
    );
    fireEvent.click(screen.getByRole('button', { name: /unlock with primary yubikey/i }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Hardware key verification cancelled');
    });
  });
});
