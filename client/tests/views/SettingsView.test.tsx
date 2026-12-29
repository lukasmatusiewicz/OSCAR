import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { TRUST_DEVICE_DEFAULT_TTL_DAYS, VaultKeyBundle } from '@oscar/shared';
import { SettingsView } from '../../src/views/SettingsView';
import { ClientCryptoService } from '../../src/services/ClientCryptoService';
import { DeviceTrustStorage } from '../../src/services/DeviceTrustStorage';
import { gatewayClient } from '../../src/services/GatewayClient';
import { VaultKeyService } from '../../src/services/VaultKeyService';

describe('SettingsView', () => {
  beforeEach(() => {
    ClientCryptoService.initializeSessionKey();
    vi.spyOn(DeviceTrustStorage, 'getTrustMetadata').mockResolvedValue({
      trusted: false,
      expiresAt: null,
      ttlDays: TRUST_DEVICE_DEFAULT_TTL_DAYS,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    ClientCryptoService.logout();
  });

  it('enrolls a hardware key when no bundle exists yet and saves to gateway', async () => {
    const mockSlot = {
      id: 'slot_yk_new',
      type: 'webauthn-prf' as const,
      label: 'Primary YubiKey',
      credentialId: 'cred-xyz-1234567890',
      prfSalt: 'c2FsdA==',
      wrappedDek: 'd3JhcA==',
      iv: 'aXY=',
      createdAt: '2026-12-01T00:00:00.000Z',
    };
    vi.spyOn(VaultKeyService, 'enrollYubiKey').mockResolvedValueOnce(mockSlot);
    vi.spyOn(gatewayClient, 'saveVaultKeyBundle').mockImplementation(async (b) => b);
    const onBundleUpdated = vi.fn();

    render(
      <SettingsView
        bundle={null}
        hasActiveKey={true}
        onBundleUpdated={onBundleUpdated}
        onForgetDeviceAndLock={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText(/hardware key label/i), {
      target: { value: 'Primary YubiKey' },
    });
    fireEvent.click(screen.getByRole('button', { name: /enroll hardware key/i }));

    await waitFor(() => {
      expect(gatewayClient.saveVaultKeyBundle).toHaveBeenCalledTimes(1);
    });
    expect(onBundleUpdated).toHaveBeenCalledWith(
      expect.objectContaining({
        version: 1,
        slots: [mockSlot],
      }),
    );
    expect(screen.getByRole('status')).toHaveTextContent(/Enrolled hardware key/i);
  });

  it('validates recovery passphrase and saves recovery slot', async () => {
    const mockRecSlot = {
      id: 'slot_rec_new',
      type: 'pbkdf2-recovery' as const,
      label: 'Recovery Passphrase',
      salt: 'c2FsdA==',
      iterations: 600_000,
      wrappedDek: 'd3JhcA==',
      iv: 'aXY=',
      createdAt: '2026-12-01T00:00:00.000Z',
    };
    vi.spyOn(VaultKeyService, 'enrollRecoveryPassphrase').mockResolvedValueOnce(mockRecSlot);
    vi.spyOn(gatewayClient, 'saveVaultKeyBundle').mockImplementation(async (b) => b);
    const onBundleUpdated = vi.fn();

    render(
      <SettingsView
        bundle={null}
        hasActiveKey={true}
        onBundleUpdated={onBundleUpdated}
        onForgetDeviceAndLock={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText(/^new recovery passphrase$/i), {
      target: { value: 'correct-horse-battery' },
    });
    fireEvent.change(screen.getByLabelText(/confirm recovery passphrase/i), {
      target: { value: 'mismatch' },
    });
    fireEvent.click(screen.getByRole('button', { name: /save recovery passphrase/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/do not match/i);

    fireEvent.change(screen.getByLabelText(/^new recovery passphrase$/i), {
      target: { value: '123456789012' },
    });
    fireEvent.change(screen.getByLabelText(/confirm recovery passphrase/i), {
      target: { value: '123456789012' },
    });
    fireEvent.click(screen.getByRole('button', { name: /save recovery passphrase/i }));

    await waitFor(() => {
      expect(onBundleUpdated).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByRole('status')).toHaveTextContent(/Recovery passphrase saved/i);
  });

  it('supports relabeling and removing slots while guarding the last remaining slot', async () => {
    const bundle: VaultKeyBundle = {
      version: 1,
      slots: [
        {
          id: 'slot_yk_1',
          type: 'webauthn-prf',
          label: 'Primary YubiKey',
          credentialId: 'cred-1-abcdef123456',
          prfSalt: 'c2FsdA==',
          wrappedDek: 'd3JhcA==',
          iv: 'aXY=',
          createdAt: '2026-12-01T00:00:00.000Z',
        },
        {
          id: 'slot_yk_2',
          type: 'webauthn-prf',
          label: 'Backup YubiKey',
          credentialId: 'cred-2-abcdef123456',
          prfSalt: 'c2FsdA==',
          wrappedDek: 'd3JhcA==',
          iv: 'aXY=',
          createdAt: '2026-12-01T00:00:00.000Z',
        },
      ],
      updatedAt: '2026-12-01T00:00:00.000Z',
    };

    vi.spyOn(gatewayClient, 'saveVaultKeyBundle').mockImplementation(async (b) => b);
    const onBundleUpdated = vi.fn();

    const { rerender } = render(
      <SettingsView
        bundle={bundle}
        hasActiveKey={true}
        onBundleUpdated={onBundleUpdated}
        onForgetDeviceAndLock={vi.fn()}
      />,
    );

    // Relabel Backup YubiKey
    fireEvent.click(screen.getByRole('button', { name: /re-label backup yubikey/i }));
    fireEvent.change(screen.getByLabelText(/edit label for backup yubikey/i), {
      target: { value: 'Travel YubiKey' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));

    await waitFor(() => {
      expect(onBundleUpdated).toHaveBeenCalledTimes(1);
    });

    // Remove Backup YubiKey
    fireEvent.click(screen.getByRole('button', { name: /remove backup yubikey/i }));
    await waitFor(() => {
      expect(onBundleUpdated).toHaveBeenCalledTimes(2);
    });

    // Rerender with single slot: Remove button must be disabled
    rerender(
      <SettingsView
        bundle={{ ...bundle, slots: [bundle.slots[0]] }}
        hasActiveKey={true}
        onBundleUpdated={onBundleUpdated}
        onForgetDeviceAndLock={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: /remove primary yubikey/i })).toBeDisabled();
  });

  it('configures device trust TTL and handles Forget This Device / Lock Vault', async () => {
    vi.spyOn(DeviceTrustStorage, 'trustDevice').mockResolvedValue({
      expiresAt: '2027-01-15T00:00:00.000Z',
      ttlDays: 14,
    });
    vi.spyOn(DeviceTrustStorage, 'forgetDevice').mockResolvedValue(true);
    const onForgetDeviceAndLock = vi.fn().mockResolvedValue(true);

    render(
      <SettingsView
        bundle={null}
        hasActiveKey={true}
        onBundleUpdated={vi.fn()}
        onForgetDeviceAndLock={onForgetDeviceAndLock}
      />,
    );

    const ttlInput = screen.getByLabelText(/trust duration/i);
    fireEvent.change(ttlInput, { target: { value: '14' } });
    fireEvent.click(screen.getByRole('button', { name: /apply device trust/i }));

    await waitFor(() => {
      expect(DeviceTrustStorage.trustDevice).toHaveBeenCalledWith(expect.any(Uint8Array), 14);
    });

    fireEvent.change(ttlInput, { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: /apply device trust/i }));
    await waitFor(() => {
      expect(DeviceTrustStorage.forgetDevice).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByRole('button', { name: /forget this device \/ lock vault/i }));
    await waitFor(() => {
      expect(onForgetDeviceAndLock).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByRole('status')).toHaveTextContent(
      /Device trust cleared and vault locked/i,
    );
  });

  it('reports error when Forget This Device fails to clear IndexedDB and refreshes metadata', async () => {
    const getTrustMetaSpy = vi
      .spyOn(DeviceTrustStorage, 'getTrustMetadata')
      .mockResolvedValueOnce({
        trusted: true,
        expiresAt: '2027-01-15T00:00:00.000Z',
        ttlDays: 30,
      })
      .mockResolvedValueOnce({
        trusted: true,
        expiresAt: '2027-01-15T00:00:00.000Z',
        ttlDays: 30,
      });

    const onForgetDeviceAndLock = vi.fn().mockResolvedValue(false);

    render(
      <SettingsView
        bundle={null}
        hasActiveKey={true}
        onBundleUpdated={vi.fn()}
        onForgetDeviceAndLock={onForgetDeviceAndLock}
      />,
    );

    expect(await screen.findByText(/trusted until/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /forget this device \/ lock vault/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /Failed to clear device trust from IndexedDB/i,
    );
    expect(getTrustMetaSpy).toHaveBeenCalledTimes(2);
  });

  it('reports error when applying TTL = 0 fails to clear IndexedDB', async () => {
    vi.spyOn(DeviceTrustStorage, 'forgetDevice').mockResolvedValueOnce(false);
    vi.spyOn(DeviceTrustStorage, 'getTrustMetadata')
      .mockResolvedValueOnce({
        trusted: true,
        expiresAt: '2027-01-15T00:00:00.000Z',
        ttlDays: 30,
      })
      .mockResolvedValueOnce({
        trusted: true,
        expiresAt: '2027-01-15T00:00:00.000Z',
        ttlDays: 30,
      });

    render(
      <SettingsView
        bundle={null}
        hasActiveKey={true}
        onBundleUpdated={vi.fn()}
        onForgetDeviceAndLock={vi.fn()}
      />,
    );

    const ttlInput = screen.getByLabelText(/trust duration/i);
    fireEvent.change(ttlInput, { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: /apply device trust/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /Failed to clear device trust from IndexedDB/i,
    );
  });

  it('renders accessible theme radio buttons and invokes onThemeChange', () => {
    const onThemeChange = vi.fn();
    render(
      <SettingsView
        bundle={null}
        hasActiveKey={true}
        onBundleUpdated={vi.fn()}
        onForgetDeviceAndLock={vi.fn()}
        theme="light"
        onThemeChange={onThemeChange}
      />,
    );

    const group = screen.getByRole('group', { name: /^theme$/i });
    expect(group).toBeInTheDocument();

    const systemRadio = screen.getByRole('radio', { name: /^system$/i });
    const lightRadio = screen.getByRole('radio', { name: /^light$/i });
    const darkRadio = screen.getByRole('radio', { name: /^dark$/i });

    expect(systemRadio).not.toBeChecked();
    expect(lightRadio).toBeChecked();
    expect(darkRadio).not.toBeChecked();

    fireEvent.click(darkRadio);
    expect(onThemeChange).toHaveBeenCalledWith('dark');

    fireEvent.click(systemRadio);
    expect(onThemeChange).toHaveBeenCalledWith('system');
  });

  it('handles validation and error states across enrollment, relabel, removal, and device trust', async () => {
    const bundle: VaultKeyBundle = {
      version: 1,
      slots: [
        {
          id: 'slot_yk_1',
          type: 'webauthn-prf',
          label: 'Primary YubiKey',
          credentialId: 'cred-1-abcdef123456',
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

    vi.spyOn(VaultKeyService, 'enrollYubiKey').mockRejectedValueOnce(new Error('PRF unsupported'));
    vi.spyOn(DeviceTrustStorage, 'trustDevice').mockResolvedValueOnce(null);

    render(
      <SettingsView
        bundle={bundle}
        hasActiveKey={true}
        onBundleUpdated={vi.fn()}
        onForgetDeviceAndLock={vi.fn()}
      />,
    );

    // YubiKey enrollment failure
    fireEvent.click(screen.getByRole('button', { name: /enroll hardware key/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('PRF unsupported');

    // Short passphrase validation (< 12 chars)
    fireEvent.change(screen.getByLabelText(/^new recovery passphrase$/i), {
      target: { value: '12345678901' },
    });
    fireEvent.change(screen.getByLabelText(/confirm recovery passphrase/i), {
      target: { value: '12345678901' },
    });
    fireEvent.click(screen.getByRole('button', { name: /update recovery passphrase/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/at least 12 characters/i);

    // Cancel relabeling
    fireEvent.click(screen.getByRole('button', { name: /re-label primary yubikey/i }));
    fireEvent.click(screen.getByRole('button', { name: /^cancel$/i }));
    expect(screen.queryByRole('button', { name: /^save$/i })).not.toBeInTheDocument();

    // IndexedDB unavailable on Apply Device Trust
    fireEvent.click(screen.getByRole('button', { name: /apply device trust/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/IndexedDB or WebCrypto is unavailable/i);

    // Apply Device Trust when trustDevice throws
    vi.spyOn(DeviceTrustStorage, 'trustDevice').mockRejectedValueOnce(new Error('IDB write error'));
    fireEvent.click(screen.getByRole('button', { name: /apply device trust/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('IDB write error');

    // Apply Device Trust when session key is missing
    ClientCryptoService.logout();
    fireEvent.click(screen.getByRole('button', { name: /apply device trust/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Unlock your vault/i);
    ClientCryptoService.initializeSessionKey();

    // Gateway error branches for recovery passphrase, relabel, and remove
    vi.spyOn(VaultKeyService, 'enrollRecoveryPassphrase').mockRejectedValueOnce(
      new Error('PBKDF2 error'),
    );
    fireEvent.change(screen.getByLabelText(/^new recovery passphrase$/i), {
      target: { value: 'valid-long-passphrase' },
    });
    fireEvent.change(screen.getByLabelText(/confirm recovery passphrase/i), {
      target: { value: 'valid-long-passphrase' },
    });
    fireEvent.click(screen.getByRole('button', { name: /update recovery passphrase/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('PBKDF2 error');

    vi.spyOn(gatewayClient, 'saveVaultKeyBundle').mockRejectedValueOnce(new Error('Save failed'));
    fireEvent.click(screen.getByRole('button', { name: /re-label primary yubikey/i }));
    fireEvent.change(screen.getByLabelText(/edit label for primary yubikey/i), {
      target: { value: 'Updated' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Save failed');

    vi.spyOn(gatewayClient, 'saveVaultKeyBundle').mockRejectedValueOnce(new Error('Remove failed'));
    fireEvent.click(screen.getByRole('button', { name: /remove primary yubikey/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Remove failed');

    // Saving recovery passphrase when bundle already exists
    vi.spyOn(VaultKeyService, 'enrollRecoveryPassphrase').mockResolvedValueOnce({
      ...(bundle.slots[1] as typeof bundle.slots[1] & { type: 'pbkdf2-recovery' }),
      id: 'slot_rec_2',
    });
    vi.spyOn(gatewayClient, 'saveVaultKeyBundle').mockImplementation(async (b) => b);
    fireEvent.click(screen.getByRole('button', { name: /update recovery passphrase/i }));
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/Recovery passphrase saved/i);
    });

    // Trusted metadata display + generateDek fallback when no session key active
    ClientCryptoService.logout();
    vi.spyOn(DeviceTrustStorage, 'getTrustMetadata').mockResolvedValueOnce({
      trusted: true,
      expiresAt: '2027-02-01T00:00:00.000Z',
      ttlDays: 30,
    });
    const onKeyInitialized = vi.fn();
    vi.spyOn(VaultKeyService, 'enrollYubiKey').mockResolvedValueOnce({
      ...bundle.slots[0],
      id: 'slot_yk_fresh',
      type: 'webauthn-prf',
      label: 'YubiKey 3',
      credentialId: 'cred-3',
      prfSalt: 'c2FsdA==',
    });
    vi.spyOn(gatewayClient, 'saveVaultKeyBundle').mockImplementation(async (b) => b);

    render(
      <SettingsView
        bundle={bundle}
        hasActiveKey={false}
        onBundleUpdated={vi.fn()}
        onForgetDeviceAndLock={vi.fn()}
        onKeyInitialized={onKeyInitialized}
      />,
    );

    expect(await screen.findByText(/trusted until/i)).toBeInTheDocument();
    const enrollButtons = screen.getAllByRole('button', { name: /enroll hardware key/i });
    fireEvent.click(enrollButtons[enrollButtons.length - 1]);
    await waitFor(() => {
      expect(onKeyInitialized).toHaveBeenCalledTimes(1);
    });
  });
});
