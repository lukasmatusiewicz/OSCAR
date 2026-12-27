import React, { useState } from 'react';
import {
  Pbkdf2RecoveryKeySlot,
  TRUST_DEVICE_DEFAULT_TTL_DAYS,
  VaultKeyBundle,
  WebAuthnPrfKeySlot,
} from '@oscar/shared';
import { VaultKeyService } from '../../services/VaultKeyService';
import { DeviceTrustStorage } from '../../services/DeviceTrustStorage';

export interface VaultUnlockModalProps {
  bundle: VaultKeyBundle;
  onUnlocked: (dek: Uint8Array) => void;
  defaultTtlDays?: number;
}

/**
 * Modal dialog prompting the user to unwrap their client-side DEK via an enrolled
 * WebAuthn PRF hardware key or PBKDF2 Recovery Passphrase when no active key is in memory/device trust.
 */
export const VaultUnlockModal: React.FC<VaultUnlockModalProps> = ({
  bundle,
  onUnlocked,
  defaultTtlDays = TRUST_DEVICE_DEFAULT_TTL_DAYS,
}) => {
  const [passphrase, setPassphrase] = useState('');
  const [trustDevice, setTrustDevice] = useState(true);
  const [ttlDays, setTtlDays] = useState<number>(defaultTtlDays);
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const yubikeySlots = bundle.slots.filter(
    (slot): slot is WebAuthnPrfKeySlot => slot.type === 'webauthn-prf',
  );
  const recoverySlots = bundle.slots.filter(
    (slot): slot is Pbkdf2RecoveryKeySlot => slot.type === 'pbkdf2-recovery',
  );

  const finalizeUnlock = async (dek: Uint8Array) => {
    if (trustDevice && ttlDays > 0) {
      await DeviceTrustStorage.trustDevice(dek, ttlDays);
    }
    onUnlocked(dek);
  };

  const handleYubiKeyUnlock = async (slot: WebAuthnPrfKeySlot) => {
    setError(null);
    setIsUnlocking(true);
    try {
      const dek = await VaultKeyService.unwrapWithYubiKey(slot);
      await finalizeUnlock(dek);
    } catch (err: unknown) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'Failed to unlock vault with hardware key.',
      );
    } finally {
      setIsUnlocking(false);
    }
  };

  const handleRecoveryUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    const primaryRecovery = recoverySlots[0];
    if (!primaryRecovery) {
      return;
    }
    setError(null);
    setIsUnlocking(true);
    try {
      const dek = await VaultKeyService.unwrapWithRecoveryPassphrase(primaryRecovery, passphrase);
      setPassphrase('');
      await finalizeUnlock(dek);
    } catch (err: unknown) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'Incorrect recovery passphrase. Please try again.',
      );
    } finally {
      setIsUnlocking(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="vault-unlock-title"
      data-testid="vault-unlock-modal"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 50,
        backgroundColor: 'var(--oscar-overlay)',
        backdropFilter: 'blur(4px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '1rem',
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: '460px',
          backgroundColor: 'var(--oscar-surface)',
          border: '1px solid var(--oscar-border)',
          borderRadius: '12px',
          padding: '1.75rem',
          boxShadow: '0 20px 35px -10px rgba(15, 23, 42, 0.3)',
          display: 'flex',
          flexDirection: 'column',
          gap: '1.25rem',
        }}
      >
        <div>
          <h2
            id="vault-unlock-title"
            style={{ margin: 0, fontSize: '1.25rem', fontWeight: 700, color: 'var(--oscar-text)' }}
          >
            🔐 Unlock Confidential Vault
          </h2>
          <p
            style={{ margin: '0.4rem 0 0', fontSize: '0.875rem', color: 'var(--oscar-text-muted)' }}
          >
            Your tasks and memos are encrypted client-side. Unlock your Data Encryption Key using an
            enrolled hardware key or recovery passphrase.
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
              padding: '0.75rem 0.9rem',
              fontSize: '0.8125rem',
              lineHeight: 1.4,
            }}
          >
            {error}
          </div>
        )}

        {yubikeySlots.length > 0 && (
          <section aria-label="Hardware key unlock">
            <h3
              style={{
                margin: '0 0 0.5rem',
                fontSize: '0.875rem',
                fontWeight: 600,
                color: 'var(--oscar-text)',
              }}
            >
              Hardware Security Key (WebAuthn PRF)
            </h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
              {yubikeySlots.map((slot) => (
                <button
                  key={slot.id}
                  type="button"
                  disabled={isUnlocking}
                  aria-busy={isUnlocking}
                  onClick={() => void handleYubiKeyUnlock(slot)}
                  className="oscar-btn"
                  style={{
                    width: '100%',
                    padding: '0.65rem 1rem',
                    fontSize: '0.875rem',
                    fontWeight: 600,
                    color: 'var(--oscar-primary-text)',
                    backgroundColor: 'var(--oscar-primary)',
                    border: '1px solid var(--oscar-primary-active)',
                    borderRadius: '8px',
                    cursor: isUnlocking ? 'not-allowed' : 'pointer',
                  }}
                >
                  {isUnlocking ? 'Verifying key...' : `Unlock with ${slot.label}`}
                </button>
              ))}
            </div>
          </section>
        )}

        {recoverySlots.length > 0 && (
          <form
            onSubmit={(e) => void handleRecoveryUnlock(e)}
            style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}
          >
            <label
              htmlFor="vault-recovery-passphrase"
              style={{ fontSize: '0.875rem', fontWeight: 600, color: 'var(--oscar-text)' }}
            >
              Recovery Passphrase
            </label>
            <input
              id="vault-recovery-passphrase"
              type="password"
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
              placeholder="Enter your recovery passphrase"
              autoComplete="current-password"
              disabled={isUnlocking}
              required
              style={{
                width: '100%',
                padding: '0.6rem 0.75rem',
                fontSize: '0.875rem',
                border: '1px solid var(--oscar-border-strong)',
                borderRadius: '8px',
              }}
            />
            <button
              type="submit"
              disabled={isUnlocking || passphrase.length === 0}
              aria-busy={isUnlocking}
              className="oscar-btn"
              style={{
                padding: '0.6rem 1rem',
                fontSize: '0.875rem',
                fontWeight: 600,
                color: 'var(--oscar-text)',
                backgroundColor: 'var(--oscar-surface-muted)',
                border: '1px solid var(--oscar-border-strong)',
                borderRadius: '8px',
                cursor: isUnlocking || passphrase.length === 0 ? 'not-allowed' : 'pointer',
              }}
            >
              {isUnlocking ? 'Deriving key...' : 'Unlock with Recovery Passphrase'}
            </button>
          </form>
        )}

        <div
          style={{
            borderTop: '1px solid var(--oscar-border)',
            paddingTop: '0.9rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.6rem',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <input
              id="vault-trust-device"
              type="checkbox"
              checked={trustDevice}
              onChange={(e) => setTrustDevice(e.target.checked)}
              disabled={isUnlocking}
            />
            <label
              htmlFor="vault-trust-device"
              style={{ fontSize: '0.8125rem', fontWeight: 500, color: 'var(--oscar-text)' }}
            >
              Trust this device (store non-extractable wrapping key in IndexedDB)
            </label>
          </div>

          {trustDevice && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <label
                htmlFor="vault-trust-ttl"
                style={{ fontSize: '0.8125rem', color: 'var(--oscar-text-muted)' }}
              >
                Trust duration (days):
              </label>
              <input
                id="vault-trust-ttl"
                type="number"
                min={0}
                max={365}
                value={ttlDays}
                onChange={(e) => setTtlDays(Math.max(0, Number(e.target.value) || 0))}
                disabled={isUnlocking}
                style={{
                  width: '80px',
                  padding: '0.3rem 0.5rem',
                  fontSize: '0.8125rem',
                  border: '1px solid var(--oscar-border-strong)',
                  borderRadius: '6px',
                }}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
