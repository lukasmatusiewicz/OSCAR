import React, { useEffect, useState } from 'react';
import {
  TRUST_DEVICE_DEFAULT_TTL_DAYS,
  VaultKeyBundle,
  VaultKeySlot,
  WebAuthnPrfKeySlot,
} from '@oscar/shared';
import { ClientCryptoService } from '../services/ClientCryptoService';
import { DeviceTrustMetadata, DeviceTrustStorage } from '../services/DeviceTrustStorage';
import { gatewayClient } from '../services/GatewayClient';
import { VaultKeyService } from '../services/VaultKeyService';
import type { ThemeMode } from '../hooks/useTheme';

export interface SettingsViewProps {
  bundle: VaultKeyBundle | null;
  hasActiveKey: boolean;
  onBundleUpdated: (bundle: VaultKeyBundle) => void;
  onForgetDeviceAndLock: () => Promise<boolean> | boolean | Promise<void> | void;
  onKeyInitialized?: (dek: Uint8Array) => void;
  theme?: ThemeMode;
  onThemeChange?: (theme: ThemeMode) => void;
}

/**
 * Vault & Device Trust Settings view (v1.5b).
 * Allows enrolling/managing WebAuthn PRF hardware keys, configuring a PBKDF2 recovery passphrase,
 * setting "Trust This Device" TTL, and immediately forgetting device trust / locking the vault.
 */
export const SettingsView: React.FC<SettingsViewProps> = ({
  bundle,
  hasActiveKey,
  onBundleUpdated,
  onForgetDeviceAndLock,
  onKeyInitialized,
  theme = 'system',
  onThemeChange,
}) => {
  const [yubiKeyLabel, setYubiKeyLabel] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [confirmPassphrase, setConfirmPassphrase] = useState('');
  const [ttlDays, setTtlDays] = useState<number>(TRUST_DEVICE_DEFAULT_TTL_DAYS);
  const [trustMeta, setTrustMeta] = useState<DeviceTrustMetadata>({
    trusted: false,
    expiresAt: null,
    ttlDays: TRUST_DEVICE_DEFAULT_TTL_DAYS,
  });

  const [editingSlotId, setEditingSlotId] = useState<string | null>(null);
  const [editingLabel, setEditingLabel] = useState('');

  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const loadTrust = async () => {
      const meta = await DeviceTrustStorage.getTrustMetadata();
      if (!cancelled) {
        setTrustMeta(meta);
        setTtlDays(meta.ttlDays);
      }
    };
    void loadTrust();
    return () => {
      cancelled = true;
    };
  }, []);

  const resolveActiveDek = (): Uint8Array => {
    const existing = ClientCryptoService.getSessionKey();
    if (existing) {
      return existing;
    }
    const fresh = VaultKeyService.generateDek();
    onKeyInitialized?.(fresh);
    return fresh;
  };

  const handleEnrollYubiKey = async () => {
    setError(null);
    setStatusMessage(null);
    const label = yubiKeyLabel.trim() || `YubiKey ${(bundle?.slots.length ?? 0) + 1}`;
    setIsBusy(true);
    try {
      const dek = resolveActiveDek();
      const existingCredIds = (bundle?.slots ?? [])
        .filter((s): s is WebAuthnPrfKeySlot => s.type === 'webauthn-prf')
        .map((s) => s.credentialId);

      const newSlot = await VaultKeyService.enrollYubiKey(dek, label, existingCredIds);
      const nextBundle = bundle
        ? VaultKeyService.addSlotToBundle(bundle, newSlot)
        : VaultKeyService.createVaultKeyBundle(newSlot);

      const saved = await gatewayClient.saveVaultKeyBundle(nextBundle, bundle?.updatedAt ?? null);
      onBundleUpdated(saved);
      setYubiKeyLabel('');
      setStatusMessage(`Enrolled hardware key "${newSlot.label}".`);
    } catch (err: unknown) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'Failed to enroll hardware security key.',
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleSaveRecoveryPassphrase = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setStatusMessage(null);

    if (passphrase.trim().length < 12) {
      setError('Recovery passphrase must be at least 12 characters long.');
      return;
    }
    if (passphrase !== confirmPassphrase) {
      setError('Recovery passphrases do not match.');
      return;
    }

    setIsBusy(true);
    try {
      const dek = resolveActiveDek();
      const recoverySlot = await VaultKeyService.enrollRecoveryPassphrase(dek, passphrase);
      const nextBundle = bundle
        ? VaultKeyService.replaceRecoverySlot(bundle, recoverySlot)
        : VaultKeyService.createVaultKeyBundle(recoverySlot);

      const saved = await gatewayClient.saveVaultKeyBundle(nextBundle, bundle?.updatedAt ?? null);
      onBundleUpdated(saved);
      setPassphrase('');
      setConfirmPassphrase('');
      setStatusMessage('Recovery passphrase saved.');
    } catch (err: unknown) {
      setError(
        err instanceof Error && err.message ? err.message : 'Failed to save recovery passphrase.',
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleRemoveSlot = async (slot: VaultKeySlot) => {
    if (!bundle) return;
    setError(null);
    setStatusMessage(null);
    setIsBusy(true);
    try {
      const nextBundle = VaultKeyService.removeSlotFromBundle(bundle, slot.id);
      const saved = await gatewayClient.saveVaultKeyBundle(nextBundle, bundle.updatedAt);
      onBundleUpdated(saved);
      setStatusMessage(`Removed key slot "${slot.label}".`);
    } catch (err: unknown) {
      setError(err instanceof Error && err.message ? err.message : 'Failed to remove key slot.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleSaveRelabel = async (slotId: string) => {
    if (!bundle) return;
    setError(null);
    setStatusMessage(null);
    setIsBusy(true);
    try {
      const nextBundle = VaultKeyService.relabelSlotInBundle(bundle, slotId, editingLabel);
      const saved = await gatewayClient.saveVaultKeyBundle(nextBundle, bundle.updatedAt);
      onBundleUpdated(saved);
      setEditingSlotId(null);
      setEditingLabel('');
      setStatusMessage('Updated key slot label.');
    } catch (err: unknown) {
      setError(err instanceof Error && err.message ? err.message : 'Failed to update slot label.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleApplyDeviceTrust = async () => {
    setError(null);
    setStatusMessage(null);
    setIsBusy(true);
    try {
      if (ttlDays <= 0) {
        const cleared = await DeviceTrustStorage.forgetDevice();
        const meta = await DeviceTrustStorage.getTrustMetadata();
        setTrustMeta(meta);
        if (cleared && !meta.trusted) {
          setStatusMessage('Device trust disabled (session-only mode).');
        } else {
          setError('Failed to clear device trust from IndexedDB.');
        }
        return;
      }

      const dek = ClientCryptoService.getSessionKey();
      if (!dek) {
        setError('Unlock your vault before enabling device trust.');
        return;
      }

      const result = await DeviceTrustStorage.trustDevice(dek, ttlDays);
      if (result) {
        setTrustMeta({ trusted: true, expiresAt: result.expiresAt, ttlDays: result.ttlDays });
        setStatusMessage(`Device trusted for ${result.ttlDays} days.`);
      } else {
        setError('IndexedDB or WebCrypto is unavailable in this browser environment.');
      }
    } catch (err: unknown) {
      setError(
        err instanceof Error && err.message ? err.message : 'Failed to update device trust.',
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleForgetAndLock = async () => {
    setError(null);
    setStatusMessage(null);
    setIsBusy(true);
    try {
      const result = await onForgetDeviceAndLock();
      const meta = await DeviceTrustStorage.getTrustMetadata();
      setTrustMeta(meta);
      if (result !== false && !meta.trusted) {
        setStatusMessage('Device trust cleared and vault locked.');
      } else {
        setError('Failed to clear device trust from IndexedDB. Vault locked for this session.');
      }
    } finally {
      setIsBusy(false);
    }
  };

  const slots = bundle?.slots ?? [];
  const hasRecoverySlot = slots.some((s) => s.type === 'pbkdf2-recovery');
  const canRemoveSlot = slots.length > 1;

  const cardStyle: React.CSSProperties = {
    backgroundColor: 'var(--oscar-surface)',
    border: '1px solid var(--oscar-border)',
    borderRadius: '12px',
    padding: '1.25rem',
    boxShadow: '0 1px 3px rgba(15, 23, 42, 0.08)',
  };

  return (
    <main
      aria-labelledby="settings-view-heading"
      style={{
        maxWidth: '900px',
        margin: '0 auto',
        padding: '1rem',
        display: 'flex',
        flexDirection: 'column',
        gap: '1.25rem',
      }}
    >
      <div>
        <h2
          id="settings-view-heading"
          style={{ margin: 0, fontSize: '1.35rem', fontWeight: 700, color: 'var(--oscar-text)' }}
        >
          ⚙️ Vault & Device Trust Settings
        </h2>
        <p
          style={{ margin: '0.35rem 0 0', fontSize: '0.875rem', color: 'var(--oscar-text-muted)' }}
        >
          Manage hardware security keys (WebAuthn PRF), your PBKDF2 recovery passphrase, local
          device trust persistence, and appearance.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          style={{
            backgroundColor: 'var(--oscar-danger-bg)',
            border: '1px solid var(--oscar-danger-border)',
            color: 'var(--oscar-danger-text)',
            borderRadius: '8px',
            padding: '0.75rem 1rem',
            fontSize: '0.875rem',
          }}
        >
          {error}
        </div>
      )}

      {statusMessage && (
        <div
          role="status"
          aria-live="polite"
          style={{
            backgroundColor: 'var(--oscar-success-bg)',
            border: '1px solid var(--oscar-success-border)',
            color: 'var(--oscar-success-text)',
            borderRadius: '8px',
            padding: '0.75rem 1rem',
            fontSize: '0.875rem',
          }}
        >
          {statusMessage}
        </div>
      )}

      {/* 0. Appearance / Theme */}
      {onThemeChange && (
        <section aria-labelledby="appearance-heading" style={cardStyle}>
          <h3
            id="appearance-heading"
            style={{
              margin: '0 0 0.5rem',
              fontSize: '1.05rem',
              fontWeight: 600,
              color: 'var(--oscar-text)',
            }}
          >
            Appearance
          </h3>
          <fieldset
            data-testid="settings-theme-radiogroup"
            style={{
              border: 'none',
              margin: 0,
              padding: 0,
              display: 'flex',
              flexDirection: 'column',
              gap: '0.45rem',
            }}
          >
            <legend
              style={{
                fontSize: '0.8125rem',
                fontWeight: 600,
                color: 'var(--oscar-text)',
                marginBottom: '0.25rem',
                padding: 0,
              }}
            >
              Theme
            </legend>
            <div
              style={{
                display: 'inline-flex',
                flexWrap: 'wrap',
                gap: '0.35rem',
                padding: '0.25rem',
                borderRadius: '8px',
                backgroundColor: 'var(--oscar-surface-muted)',
                border: '1px solid var(--oscar-border)',
                width: 'fit-content',
              }}
            >
              {(
                [
                  { value: 'system', label: 'System' },
                  { value: 'light', label: 'Light' },
                  { value: 'dark', label: 'Dark' },
                ] as const
              ).map((option) => {
                const isSelected = theme === option.value;
                return (
                  <label
                    key={option.value}
                    htmlFor={`settings-theme-${option.value}`}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '0.35rem',
                      padding: '0.4rem 0.9rem',
                      borderRadius: '6px',
                      fontSize: '0.85rem',
                      fontWeight: isSelected ? 700 : 500,
                      color: isSelected ? 'var(--oscar-primary-text)' : 'var(--oscar-text)',
                      backgroundColor: isSelected ? 'var(--oscar-primary)' : 'transparent',
                      cursor: 'pointer',
                      whiteSpace: 'nowrap',
                      transition: 'background-color 0.15s ease, color 0.15s ease',
                    }}
                  >
                    <input
                      id={`settings-theme-${option.value}`}
                      data-testid={`settings-theme-radio-${option.value}`}
                      type="radio"
                      name="oscar-theme"
                      value={option.value}
                      checked={isSelected}
                      onChange={() => onThemeChange(option.value)}
                      style={{
                        position: 'absolute',
                        width: '1px',
                        height: '1px',
                        padding: 0,
                        margin: '-1px',
                        overflow: 'hidden',
                        clip: 'rect(0, 0, 0, 0)',
                        whiteSpace: 'nowrap',
                        border: 0,
                      }}
                    />
                    {option.label}
                  </label>
                );
              })}
            </div>
          </fieldset>
        </section>
      )}

      {/* 1. Hardware Keys (WebAuthn PRF) */}
      <section aria-labelledby="hardware-keys-heading" style={cardStyle}>
        <h3
          id="hardware-keys-heading"
          style={{
            margin: '0 0 0.5rem',
            fontSize: '1.05rem',
            fontWeight: 600,
            color: 'var(--oscar-text)',
          }}
        >
          🔑 Hardware Security Keys (WebAuthn PRF)
        </h3>
        <p style={{ margin: '0 0 1rem', fontSize: '0.8125rem', color: 'var(--oscar-text-muted)' }}>
          Enroll Primary and Backup YubiKeys to wrap your 256-bit Data Encryption Key without
          exposing key material to the server.
        </p>

        <div
          style={{
            display: 'flex',
            gap: '0.65rem',
            flexWrap: 'wrap',
            alignItems: 'flex-end',
            marginBottom: '1rem',
          }}
        >
          <div
            style={{
              flex: '1 1 220px',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.3rem',
            }}
          >
            <label
              htmlFor="yubikey-label-input"
              style={{ fontSize: '0.8125rem', fontWeight: 600, color: 'var(--oscar-text)' }}
            >
              Hardware Key Label
            </label>
            <input
              id="yubikey-label-input"
              type="text"
              value={yubiKeyLabel}
              onChange={(e) => setYubiKeyLabel(e.target.value)}
              placeholder="e.g. Primary YubiKey"
              maxLength={80}
              disabled={isBusy}
              style={{
                padding: '0.5rem 0.75rem',
                fontSize: '0.875rem',
                border: '1px solid var(--oscar-border-strong)',
                borderRadius: '8px',
              }}
            />
          </div>
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void handleEnrollYubiKey()}
            className="oscar-btn"
            style={{
              padding: '0.55rem 1rem',
              fontSize: '0.875rem',
              fontWeight: 600,
              color: 'var(--oscar-primary-text)',
              backgroundColor: 'var(--oscar-primary)',
              border: '1px solid var(--oscar-primary-active)',
              borderRadius: '8px',
              cursor: isBusy ? 'not-allowed' : 'pointer',
            }}
          >
            Enroll Hardware Key
          </button>
        </div>

        {slots.length === 0 ? (
          <p style={{ margin: 0, fontSize: '0.8125rem', color: 'var(--oscar-text-subtle)' }}>
            No vault key slots enrolled yet (ephemeral session key mode active).
          </p>
        ) : (
          <ul
            aria-label="Enrolled vault key slots"
            style={{
              listStyle: 'none',
              margin: 0,
              padding: 0,
              display: 'flex',
              flexDirection: 'column',
              gap: '0.6rem',
            }}
          >
            {slots.map((slot) => (
              <li
                key={slot.id}
                data-testid={`vault-slot-${slot.id}`}
                style={{
                  border: '1px solid var(--oscar-border)',
                  borderRadius: '8px',
                  padding: '0.75rem',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: '0.5rem',
                  backgroundColor: 'var(--oscar-surface-muted)',
                }}
              >
                <div style={{ minWidth: '200px', flex: 1 }}>
                  {editingSlotId === slot.id ? (
                    <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
                      <label htmlFor={`relabel-input-${slot.id}`} className="sr-only">
                        New slot label
                      </label>
                      <input
                        id={`relabel-input-${slot.id}`}
                        type="text"
                        value={editingLabel}
                        onChange={(e) => setEditingLabel(e.target.value)}
                        aria-label={`Edit label for ${slot.label}`}
                        maxLength={80}
                        style={{
                          padding: '0.35rem 0.5rem',
                          fontSize: '0.8125rem',
                          border: '1px solid var(--oscar-border-strong)',
                          borderRadius: '6px',
                        }}
                      />
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleSaveRelabel(slot.id)}
                        style={{
                          padding: '0.35rem 0.65rem',
                          fontSize: '0.75rem',
                          fontWeight: 600,
                          borderRadius: '6px',
                          border: '1px solid var(--oscar-primary-active)',
                          backgroundColor: 'var(--oscar-primary)',
                          color: 'var(--oscar-primary-text)',
                          cursor: 'pointer',
                        }}
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingSlotId(null);
                          setEditingLabel('');
                        }}
                        style={{
                          padding: '0.35rem 0.65rem',
                          fontSize: '0.75rem',
                          borderRadius: '6px',
                          border: '1px solid var(--oscar-border-strong)',
                          backgroundColor: 'var(--oscar-surface)',
                          color: 'var(--oscar-text)',
                          cursor: 'pointer',
                        }}
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <>
                      <div
                        style={{
                          fontWeight: 600,
                          fontSize: '0.875rem',
                          color: 'var(--oscar-text)',
                        }}
                      >
                        {slot.label}{' '}
                        <span
                          style={{
                            fontSize: '0.7rem',
                            fontWeight: 600,
                            padding: '0.1rem 0.4rem',
                            borderRadius: '4px',
                            backgroundColor:
                              slot.type === 'webauthn-prf'
                                ? 'var(--oscar-info-bg)'
                                : 'var(--oscar-warning-bg)',
                            color:
                              slot.type === 'webauthn-prf'
                                ? 'var(--oscar-info-text)'
                                : 'var(--oscar-warning-text)',
                          }}
                        >
                          {slot.type}
                        </span>
                      </div>
                      <div
                        style={{
                          fontSize: '0.75rem',
                          color: 'var(--oscar-text-subtle)',
                          marginTop: '0.2rem',
                        }}
                      >
                        {slot.type === 'webauthn-prf'
                          ? `Credential: ${slot.credentialId.slice(0, 14)}…`
                          : `PBKDF2-SHA256 (${slot.iterations.toLocaleString()} iterations)`}
                      </div>
                    </>
                  )}
                </div>

                <div style={{ display: 'flex', gap: '0.4rem' }}>
                  {editingSlotId !== slot.id && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => {
                        setEditingSlotId(slot.id);
                        setEditingLabel(slot.label);
                      }}
                      aria-label={`Re-label ${slot.label}`}
                      style={{
                        padding: '0.35rem 0.65rem',
                        fontSize: '0.75rem',
                        fontWeight: 600,
                        borderRadius: '6px',
                        border: '1px solid var(--oscar-border-strong)',
                        backgroundColor: 'var(--oscar-surface)',
                        color: 'var(--oscar-text)',
                        cursor: 'pointer',
                      }}
                    >
                      Re-label
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={isBusy || !canRemoveSlot}
                    title={
                      canRemoveSlot
                        ? `Remove ${slot.label}`
                        : 'At least one key slot must remain enrolled'
                    }
                    aria-label={`Remove ${slot.label}`}
                    onClick={() => void handleRemoveSlot(slot)}
                    style={{
                      padding: '0.35rem 0.65rem',
                      fontSize: '0.75rem',
                      fontWeight: 600,
                      borderRadius: '6px',
                      border: `1px solid ${canRemoveSlot ? 'var(--oscar-danger-border)' : 'var(--oscar-border)'}`,
                      backgroundColor: canRemoveSlot
                        ? 'var(--oscar-danger-bg)'
                        : 'var(--oscar-surface-muted)',
                      color: canRemoveSlot
                        ? 'var(--oscar-danger-text)'
                        : 'var(--oscar-text-subtle)',
                      cursor: isBusy || !canRemoveSlot ? 'not-allowed' : 'pointer',
                    }}
                  >
                    Remove
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* 2. Recovery Passphrase (PBKDF2-SHA256) */}
      <section aria-labelledby="recovery-passphrase-heading" style={cardStyle}>
        <h3
          id="recovery-passphrase-heading"
          style={{
            margin: '0 0 0.5rem',
            fontSize: '1.05rem',
            fontWeight: 600,
            color: 'var(--oscar-text)',
          }}
        >
          🛡️ Recovery Passphrase (PBKDF2-SHA256)
        </h3>
        <p style={{ margin: '0 0 1rem', fontSize: '0.8125rem', color: 'var(--oscar-text-muted)' }}>
          {hasRecoverySlot
            ? 'A recovery passphrase slot is enrolled. You can rotate it below without changing your Data Encryption Key.'
            : 'Enroll a strong recovery passphrase (minimum 12 characters, 600,000 PBKDF2-SHA256 iterations) as a fallback if your hardware key is unavailable.'}
        </p>

        <form
          onSubmit={(e) => void handleSaveRecoveryPassphrase(e)}
          style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', maxWidth: '420px' }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
            <label
              htmlFor="settings-recovery-passphrase"
              style={{ fontSize: '0.8125rem', fontWeight: 600, color: 'var(--oscar-text)' }}
            >
              New Recovery Passphrase
            </label>
            <input
              id="settings-recovery-passphrase"
              type="password"
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
              autoComplete="new-password"
              disabled={isBusy}
              required
              style={{
                padding: '0.5rem 0.75rem',
                fontSize: '0.875rem',
                border: '1px solid var(--oscar-border-strong)',
                borderRadius: '8px',
              }}
            />
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
            <label
              htmlFor="settings-recovery-confirm"
              style={{ fontSize: '0.8125rem', fontWeight: 600, color: 'var(--oscar-text)' }}
            >
              Confirm Recovery Passphrase
            </label>
            <input
              id="settings-recovery-confirm"
              type="password"
              value={confirmPassphrase}
              onChange={(e) => setConfirmPassphrase(e.target.value)}
              autoComplete="new-password"
              disabled={isBusy}
              required
              style={{
                padding: '0.5rem 0.75rem',
                fontSize: '0.875rem',
                border: '1px solid var(--oscar-border-strong)',
                borderRadius: '8px',
              }}
            />
          </div>

          <button
            type="submit"
            disabled={isBusy || passphrase.length === 0 || confirmPassphrase.length === 0}
            className="oscar-btn"
            style={{
              alignSelf: 'flex-start',
              padding: '0.55rem 1rem',
              fontSize: '0.875rem',
              fontWeight: 600,
              color: 'var(--oscar-text)',
              backgroundColor: 'var(--oscar-surface-muted)',
              border: '1px solid var(--oscar-border-strong)',
              borderRadius: '8px',
              cursor: isBusy ? 'not-allowed' : 'pointer',
            }}
          >
            {hasRecoverySlot ? 'Update Recovery Passphrase' : 'Save Recovery Passphrase'}
          </button>
        </form>
      </section>

      {/* 3. Trust This Device TTL & Forget/Lock */}
      <section aria-labelledby="device-trust-heading" style={cardStyle}>
        <h3
          id="device-trust-heading"
          style={{
            margin: '0 0 0.5rem',
            fontSize: '1.05rem',
            fontWeight: 600,
            color: 'var(--oscar-text)',
          }}
        >
          💻 Trust This Device (IndexedDB Non-Extractable Key)
        </h3>
        <p
          style={{ margin: '0 0 0.75rem', fontSize: '0.8125rem', color: 'var(--oscar-text-muted)' }}
        >
          Status:{' '}
          <strong>
            {trustMeta.trusted && trustMeta.expiresAt
              ? `Trusted until ${new Date(trustMeta.expiresAt).toLocaleDateString()}`
              : 'Not trusted (session-only)'}
          </strong>
        </p>

        <div
          style={{
            display: 'flex',
            gap: '0.75rem',
            flexWrap: 'wrap',
            alignItems: 'flex-end',
            marginBottom: '1rem',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
            <label
              htmlFor="settings-trust-ttl"
              style={{ fontSize: '0.8125rem', fontWeight: 600, color: 'var(--oscar-text)' }}
            >
              Trust Duration (days, 0 = session-only)
            </label>
            <input
              id="settings-trust-ttl"
              type="number"
              min={0}
              max={365}
              value={ttlDays}
              onChange={(e) => setTtlDays(Math.max(0, Number(e.target.value) || 0))}
              disabled={isBusy}
              style={{
                width: '140px',
                padding: '0.5rem 0.75rem',
                fontSize: '0.875rem',
                border: '1px solid var(--oscar-border-strong)',
                borderRadius: '8px',
              }}
            />
          </div>

          <button
            type="button"
            disabled={isBusy || (!hasActiveKey && ttlDays > 0)}
            onClick={() => void handleApplyDeviceTrust()}
            className="oscar-btn"
            style={{
              padding: '0.55rem 1rem',
              fontSize: '0.875rem',
              fontWeight: 600,
              color: 'var(--oscar-text)',
              backgroundColor: 'var(--oscar-surface-muted)',
              border: '1px solid var(--oscar-border-strong)',
              borderRadius: '8px',
              cursor: isBusy ? 'not-allowed' : 'pointer',
            }}
          >
            Apply Device Trust
          </button>
        </div>

        <div style={{ borderTop: '1px solid var(--oscar-border)', paddingTop: '0.9rem' }}>
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void handleForgetAndLock()}
            className="oscar-btn"
            style={{
              padding: '0.6rem 1.1rem',
              fontSize: '0.875rem',
              fontWeight: 600,
              color: 'var(--oscar-primary-text)',
              backgroundColor: 'var(--oscar-danger-solid)',
              border: '1px solid var(--oscar-danger-solid-border)',
              borderRadius: '8px',
              cursor: isBusy ? 'not-allowed' : 'pointer',
            }}
          >
            Forget This Device / Lock Vault
          </button>
        </div>
      </section>
    </main>
  );
};
