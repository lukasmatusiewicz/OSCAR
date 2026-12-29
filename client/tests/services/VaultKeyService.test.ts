import { describe, it, expect, vi } from 'vitest';
import { PBKDF2_MIN_ITERATIONS } from '@oscar/shared';
import {
  MIN_RECOVERY_PASSPHRASE_LENGTH,
  PBKDF2_MAX_ITERATIONS,
  VaultKeyService,
} from '../../src/services/VaultKeyService';

describe('VaultKeyService', () => {
  it('generates a 256-bit (32-byte) DEK', () => {
    const dek = VaultKeyService.generateDek();
    expect(dek).toBeInstanceOf(Uint8Array);
    expect(dek.byteLength).toBe(32);
  });

  describe('WebAuthn PRF (webauthn-prf)', () => {
    it('enrolls a YubiKey when create() returns prf.results.first directly and unwraps DEK', async () => {
      const dek = VaultKeyService.generateDek();
      const rawId = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]).buffer;
      const prfOutput = new Uint8Array(32).fill(0xab).buffer;

      const credentials = {
        create: vi.fn().mockResolvedValue({
          rawId,
          getClientExtensionResults: () => ({
            prf: { enabled: true, results: { first: prfOutput } },
          }),
        }),
        get: vi.fn().mockResolvedValue({
          rawId,
          getClientExtensionResults: () => ({
            prf: { results: { first: prfOutput } },
          }),
        }),
      };

      const slot = await VaultKeyService.enrollYubiKey(
        dek,
        'Primary YubiKey',
        ['existingCred'],
        { credentials, crypto: globalThis.crypto, rpId: 'oscar.example.com' },
      );

      expect(slot.type).toBe('webauthn-prf');
      expect(slot.label).toBe('Primary YubiKey');
      expect(slot.credentialId).toBeTruthy();
      expect(slot.transports).toEqual(['usb', 'nfc', 'ble']);
      expect(credentials.create).toHaveBeenCalledTimes(1);
      expect(credentials.create).toHaveBeenCalledWith(
        expect.objectContaining({
          publicKey: expect.objectContaining({
            authenticatorSelection: expect.objectContaining({
              authenticatorAttachment: 'cross-platform',
              userVerification: 'required',
            }),
          }),
        }),
      );

      const unwrapped = await VaultKeyService.unwrapWithYubiKey(slot, {
        credentials,
        rpId: 'oscar.example.com',
      });
      expect(unwrapped).toEqual(dek);
      expect(credentials.get).toHaveBeenCalledTimes(1);
      expect(credentials.get).toHaveBeenCalledWith(
        expect.objectContaining({
          publicKey: expect.objectContaining({
            rpId: 'oscar.example.com',
            userVerification: 'required',
            allowCredentials: [
              expect.objectContaining({
                type: 'public-key',
                transports: ['usb', 'nfc', 'ble'],
              }),
            ],
          }),
        }),
      );
    });

    it('persists actual authenticator transports from getTransports() and honors VITE_WEBAUTHN_RP_ID', async () => {
      vi.stubEnv('VITE_WEBAUTHN_RP_ID', 'vault.oscar.example');
      try {
        const dek = VaultKeyService.generateDek();
        const rawId = new Uint8Array([4, 5, 6, 7]).buffer;
        const prfOutput = new Uint8Array(32).fill(0x55).buffer;
        const credentials = {
          create: vi.fn().mockResolvedValue({
            rawId,
            response: {
              getTransports: () => ['nfc', 'hybrid', 'unsupported-transport'],
            },
            getClientExtensionResults: () => ({
              prf: { enabled: true, results: { first: prfOutput } },
            }),
          }),
          get: vi.fn(),
        };

        const slot = await VaultKeyService.enrollYubiKey(dek, 'NFC Key', [], { credentials });
        expect(slot.transports).toEqual(['nfc', 'hybrid', 'usb']);
        expect(credentials.create).toHaveBeenCalledWith(
          expect.objectContaining({
            publicKey: expect.objectContaining({
              rp: expect.objectContaining({ id: 'vault.oscar.example' }),
              authenticatorSelection: expect.objectContaining({
                userVerification: 'required',
              }),
            }),
          }),
        );
      } finally {
        vi.unstubAllEnvs();
      }
    });

    it('augments usb-only hardware keys with nfc and preserves strictly internal transports', async () => {
      const dek = VaultKeyService.generateDek();
      const rawId = new Uint8Array([2, 3, 4, 5]).buffer;
      const prfOutput = new Uint8Array(32).fill(0x42).buffer;

      const usbOnlyCreds = {
        create: vi.fn().mockResolvedValue({
          rawId,
          response: { getTransports: () => ['usb'] },
          getClientExtensionResults: () => ({
            prf: { enabled: true, results: { first: prfOutput } },
          }),
        }),
        get: vi.fn(),
      };
      const usbSlot = await VaultKeyService.enrollYubiKey(dek, 'USB-Only Key', [], {
        credentials: usbOnlyCreds,
      });
      expect(usbSlot.transports).toEqual(['usb', 'nfc']);

      const internalCreds = {
        create: vi.fn().mockResolvedValue({
          rawId,
          response: { getTransports: () => ['internal'] },
          getClientExtensionResults: () => ({
            prf: { enabled: true, results: { first: prfOutput } },
          }),
        }),
        get: vi.fn(),
      };
      const internalSlot = await VaultKeyService.enrollYubiKey(dek, 'Platform Key', [], {
        credentials: internalCreds,
      });
      expect(internalSlot.transports).toEqual(['internal']);
    });

    it('falls back to credentials.get() during enrollment when create() only returns prf.enabled', async () => {
      const dek = VaultKeyService.generateDek();
      const rawId = new Uint8Array([9, 8, 7, 6]).buffer;
      const prfOutput = new Uint8Array(32).fill(0xcd).buffer;

      const credentials = {
        create: vi.fn().mockResolvedValue({
          rawId,
          getClientExtensionResults: () => ({
            prf: { enabled: true },
          }),
        }),
        get: vi.fn().mockResolvedValue({
          rawId,
          getClientExtensionResults: () => ({
            prf: { results: { first: prfOutput } },
          }),
        }),
      };

      const slot = await VaultKeyService.enrollYubiKey(dek, 'Backup YubiKey', [], {
        credentials,
        rpId: 'oscar.example.com',
      });
      expect(slot.transports).toEqual(['usb', 'nfc', 'ble']);
      expect(credentials.get).toHaveBeenCalledTimes(1);
      expect(credentials.get).toHaveBeenCalledWith(
        expect.objectContaining({
          publicKey: expect.objectContaining({
            rpId: 'oscar.example.com',
            userVerification: 'required',
            allowCredentials: [
              expect.objectContaining({
                type: 'public-key',
                transports: ['usb', 'nfc', 'ble'],
              }),
            ],
          }),
        }),
      );

      const unwrapped = await VaultKeyService.unwrapWithYubiKey(slot, { credentials });
      expect(unwrapped).toEqual(dek);
    });

    it('omits transports on allowCredentials when unwrapping legacy slots without transports', async () => {
      const dek = VaultKeyService.generateDek();
      const rawId = new Uint8Array([1, 2, 3, 4]).buffer;
      const prfOutput = new Uint8Array(32).fill(0xef).buffer;

      const credentials = {
        create: vi.fn().mockResolvedValue({
          rawId,
          getClientExtensionResults: () => ({
            prf: { enabled: true, results: { first: prfOutput } },
          }),
        }),
        get: vi.fn().mockResolvedValue({
          rawId,
          getClientExtensionResults: () => ({
            prf: { results: { first: prfOutput } },
          }),
        }),
      };

      const enrolled = await VaultKeyService.enrollYubiKey(dek, 'Legacy Passkey', [], {
        credentials,
      });
      const legacySlot = { ...enrolled };
      delete legacySlot.transports;

      const unwrapped = await VaultKeyService.unwrapWithYubiKey(legacySlot, { credentials });
      expect(unwrapped).toEqual(dek);
      const getCallArg = credentials.get.mock.calls[0][0] as {
        publicKey: { allowCredentials: Array<Record<string, unknown>> };
      };
      expect(getCallArg.publicKey.allowCredentials[0]).not.toHaveProperty('transports');
    });

    it('throws clear error when authenticator does not support PRF or WebAuthn is unavailable', async () => {
      const dek = VaultKeyService.generateDek();
      const unsupportedCredentials = {
        create: vi.fn().mockResolvedValue({
          rawId: new Uint8Array([1, 2]).buffer,
          getClientExtensionResults: () => ({}),
        }),
        get: vi.fn(),
      };

      await expect(
        VaultKeyService.enrollYubiKey(dek, 'Legacy Key', [], { credentials: unsupportedCredentials }),
      ).rejects.toThrow(/does not support the WebAuthn PRF extension/i);

      await expect(VaultKeyService.enrollYubiKey(dek, 'No WebAuthn')).rejects.toThrow(
        /WebAuthn is not supported/i,
      );

      await expect(
        VaultKeyService.enrollYubiKey(dek, 'Cancelled', [''], {
          credentials: {
            create: vi.fn().mockResolvedValue(null),
            get: vi.fn(),
          },
        }),
      ).rejects.toThrow(/cancelled or returned no credential/i);

      await expect(
        VaultKeyService.enrollYubiKey(dek, 'Bad Crypto', [], {
          crypto: {} as Crypto,
          credentials: unsupportedCredentials,
        }),
      ).rejects.toThrow(/WebCrypto API is not available/i);

      // Empty rpId falls back to window.location.hostname or 'localhost'
      vi.stubEnv('VITE_WEBAUTHN_RP_ID', '   ');
      try {
        const credsWithPrf = {
          create: vi.fn().mockResolvedValue({
            rawId: new Uint8Array([7, 8, 9]).buffer,
            getClientExtensionResults: () => ({
              prf: { enabled: true, results: { first: new Uint8Array(32).fill(9).buffer } },
            }),
          }),
          get: vi.fn(),
        };
        const slot = await VaultKeyService.enrollYubiKey(dek, 'Fallback RP', [], {
          credentials: credsWithPrf,
        });
        expect(slot.type).toBe('webauthn-prf');
      } finally {
        vi.unstubAllEnvs();
      }
    });
  });

  describe('Recovery Passphrase (pbkdf2-recovery)', () => {
    it('wraps and unwraps DEK with PBKDF2-SHA256 (>= 600,000 iterations) and rejects wrong passphrase', async () => {
      const dek = VaultKeyService.generateDek();
      const slot = await VaultKeyService.enrollRecoveryPassphrase(dek, 'correct-horse-battery-staple');

      expect(slot.type).toBe('pbkdf2-recovery');
      expect(slot.iterations).toBeGreaterThanOrEqual(PBKDF2_MIN_ITERATIONS);

      const unwrapped = await VaultKeyService.unwrapWithRecoveryPassphrase(
        slot,
        'correct-horse-battery-staple',
      );
      expect(unwrapped).toEqual(dek);

      await expect(
        VaultKeyService.unwrapWithRecoveryPassphrase(slot, 'wrong-passphrase'),
      ).rejects.toThrow(/Incorrect recovery passphrase/i);

      await expect(
        VaultKeyService.unwrapWithRecoveryPassphrase(
          { ...slot, iterations: PBKDF2_MIN_ITERATIONS - 1 },
          'correct-horse-battery-staple',
        ),
      ).rejects.toThrow(/Invalid PBKDF2 iteration count/i);

      await expect(
        VaultKeyService.unwrapWithRecoveryPassphrase(
          { ...slot, iterations: PBKDF2_MAX_ITERATIONS + 1 },
          'correct-horse-battery-staple',
        ),
      ).rejects.toThrow(/Invalid PBKDF2 iteration count/i);

      await expect(
        VaultKeyService.unwrapWithRecoveryPassphrase(
          { ...slot, iterations: PBKDF2_MIN_ITERATIONS + 0.5 },
          'correct-horse-battery-staple',
        ),
      ).rejects.toThrow(/Invalid PBKDF2 iteration count/i);
    }, 15000);
  });

  describe('Bundle & Slot Management', () => {
    it('adds, relabels, replaces recovery slot, and guards against removing the last slot', async () => {
      const dek = VaultKeyService.generateDek();
      const rec1 = await VaultKeyService.enrollRecoveryPassphrase(dek, 'passphrase-one', 'Rec 1');
      const rec2 = await VaultKeyService.enrollRecoveryPassphrase(dek, 'passphrase-two', 'Rec 2');

      const bundle1 = VaultKeyService.createVaultKeyBundle(rec1);
      expect(bundle1.slots).toHaveLength(1);

      expect(() => VaultKeyService.removeSlotFromBundle(bundle1, rec1.id)).toThrow(
        /Cannot remove the last remaining key slot/i,
      );

      const ykSlot = {
        id: 'slot_yk_mock',
        type: 'webauthn-prf' as const,
        label: 'Primary YubiKey',
        credentialId: 'cred-123',
        prfSalt: 'c2FsdA==',
        wrappedDek: 'd3JhcA==',
        iv: 'aXY=',
        createdAt: new Date().toISOString(),
      };

      const bundle2 = VaultKeyService.addSlotToBundle(bundle1, ykSlot);
      expect(bundle2.slots).toHaveLength(2);

      const relabeled = VaultKeyService.relabelSlotInBundle(bundle2, ykSlot.id, 'Office YubiKey');
      expect(relabeled.slots.find((s) => s.id === ykSlot.id)?.label).toBe('Office YubiKey');

      const replacedRec = VaultKeyService.replaceRecoverySlot(relabeled, rec2);
      expect(replacedRec.slots).toHaveLength(2);
      expect(replacedRec.slots.some((s) => s.id === rec2.id)).toBe(true);
      expect(replacedRec.slots.some((s) => s.id === rec1.id)).toBe(false);

      const removed = VaultKeyService.removeSlotFromBundle(replacedRec, rec2.id);
      expect(removed.slots).toHaveLength(1);
      expect(removed.slots[0].id).toBe(ykSlot.id);

      // Missing slot / empty label / invalid DEK / empty passphrase guards
      expect(() => VaultKeyService.relabelSlotInBundle(replacedRec, ykSlot.id, '   ')).toThrow(
        /must not be empty/i,
      );
      expect(() => VaultKeyService.relabelSlotInBundle(replacedRec, 'missing', 'New')).toThrow(
        /was not found/i,
      );
      expect(() => VaultKeyService.removeSlotFromBundle(replacedRec, 'missing')).toThrow(
        /was not found/i,
      );
      await expect(VaultKeyService.enrollYubiKey(new Uint8Array(8), 'Bad DEK')).rejects.toThrow(
        /Invalid DEK/i,
      );
      await expect(VaultKeyService.enrollYubiKey(dek, '   ')).rejects.toThrow(
        /label must not be empty/i,
      );
      await expect(VaultKeyService.enrollRecoveryPassphrase(dek, '')).rejects.toThrow(
        /at least 12 characters/i,
      );
      await expect(VaultKeyService.enrollRecoveryPassphrase(dek, '   ')).rejects.toThrow(
        /at least 12 characters/i,
      );
      await expect(VaultKeyService.enrollRecoveryPassphrase(dek, '12345678901')).rejects.toThrow(
        /at least 12 characters/i,
      );
      expect(MIN_RECOVERY_PASSPHRASE_LENGTH).toBe(12);
      const minLenSlot = await VaultKeyService.enrollRecoveryPassphrase(dek, '123456789012');
      expect(minLenSlot.type).toBe('pbkdf2-recovery');
      await expect(VaultKeyService.unwrapWithRecoveryPassphrase(rec1, '')).rejects.toThrow(
        /is required/i,
      );
    }, 20000);

    it('handles cancelled or missing PRF assertion on unwrapWithYubiKey', async () => {
      const slot = {
        id: 'slot_yk_test',
        type: 'webauthn-prf' as const,
        label: 'Test YubiKey',
        credentialId: 'AQID',
        prfSalt: 'c2FsdA==',
        wrappedDek: 'd3JhcA==',
        iv: 'AAAAAAAAAAAAAAAA',
        createdAt: new Date().toISOString(),
      };

      await expect(
        VaultKeyService.unwrapWithYubiKey(slot, {
          credentials: { create: vi.fn(), get: vi.fn().mockResolvedValue(null) },
        }),
      ).rejects.toThrow(/cancelled or returned no assertion/i);

      await expect(
        VaultKeyService.unwrapWithYubiKey(slot, {
          credentials: {
            create: vi.fn(),
            get: vi.fn().mockResolvedValue({
              rawId: new Uint8Array([1]).buffer,
              getClientExtensionResults: () => ({}),
            }),
          },
        }),
      ).rejects.toThrow(/PRF output was not returned/i);

      const badSlot = { ...slot, iv: 'YQ==' }; // invalid 1-byte IV
      await expect(
        VaultKeyService.unwrapWithYubiKey(badSlot, {
          credentials: {
            create: vi.fn(),
            get: vi.fn().mockResolvedValue({
              rawId: new Uint8Array([1]).buffer,
              getClientExtensionResults: () => ({
                prf: { results: { first: new Uint8Array(32).fill(1).buffer } },
              }),
            }),
          },
        }),
      ).rejects.toThrow(/Failed to unwrap vault key/i);
    });
  });
});
