import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  ClientCryptoService,
  clientCryptoService,
  InvalidKeyError,
  DecryptionError,
  NoActiveKeyError
} from '../../src/services/ClientCryptoService';

describe('ClientCryptoService', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    ClientCryptoService.logout();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.sessionStorage.clear();
    ClientCryptoService.logout();
  });

  describe('Key Management & Ephemeral Memory Zeroing', () => {
    it('generates a 32-byte (256-bit) cryptographically random key', () => {
      const key = ClientCryptoService.generateKey();
      expect(key).toBeInstanceOf(Uint8Array);
      expect(key.byteLength).toBe(32);
      expect(key.some(b => b !== 0)).toBe(true);
    });

    it('zeroKey sets all bytes in the buffer to 0', () => {
      const key = ClientCryptoService.generateKey();
      expect(key.some(b => b !== 0)).toBe(true);
      ClientCryptoService.zeroKey(key);
      expect(key.every(b => b === 0)).toBe(true);
    });

    it('normalizes 32-byte Uint8Array correctly', () => {
      const key = ClientCryptoService.generateKey();
      const normalized = ClientCryptoService.normalizeKey(key);
      expect(normalized.byteLength).toBe(32);
    });

    it('normalizes 64-character hex string into 32-byte Uint8Array', () => {
      const hexKey = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
      const normalized = ClientCryptoService.normalizeKey(hexKey);
      expect(normalized.byteLength).toBe(32);
      expect(normalized[0]).toBe(0x01);
      expect(normalized[1]).toBe(0x23);
    });

    it('normalizes valid Base64 string into 32-byte Uint8Array', () => {
      const raw = ClientCryptoService.generateKey();
      const b64 = Buffer.from(raw).toString('base64');
      const normalized = ClientCryptoService.normalizeKey(b64);
      expect(normalized.byteLength).toBe(32);
      expect(Array.from(normalized)).toEqual(Array.from(raw));
    });

    it('throws InvalidKeyError when key length is invalid', () => {
      expect(() => ClientCryptoService.normalizeKey(new Uint8Array(16))).toThrow(InvalidKeyError);
      expect(() => ClientCryptoService.normalizeKey('shortKey')).toThrow(InvalidKeyError);
      expect(() => ClientCryptoService.normalizeKey(123 as unknown as string)).toThrow(InvalidKeyError);
      expect(() => ClientCryptoService.normalizeKey('invalid base64!!!')).toThrow(InvalidKeyError);
    });

    it('initializes and manages KEY_STORE in session memory', () => {
      expect(ClientCryptoService.hasSessionKey()).toBe(false);
      expect(ClientCryptoService.getSessionKey()).toBeNull();

      ClientCryptoService.initializeSessionKey();
      expect(ClientCryptoService.hasSessionKey()).toBe(true);
      expect(ClientCryptoService.getSessionKey()?.byteLength).toBe(32);

      // Re-initialize with explicit key
      const explicit = ClientCryptoService.generateKey();
      ClientCryptoService.initializeSessionKey(explicit);
      expect(Array.from(ClientCryptoService.getSessionKey()!)).toEqual(Array.from(explicit));
    });

    it('logout zeroes memory buffer and clears KEY_STORE', () => {
      ClientCryptoService.initializeSessionKey();
      expect(ClientCryptoService.hasSessionKey()).toBe(true);

      const beforeLogout = ClientCryptoService.getSessionKey()!;
      expect(beforeLogout.some(b => b !== 0)).toBe(true);

      ClientCryptoService.logout();
      expect(ClientCryptoService.hasSessionKey()).toBe(false);
      expect(ClientCryptoService.getSessionKey()).toBeNull();
    });

    it('does not expose deprecated exportKeyForHeader method', () => {
      expect('exportKeyForHeader' in ClientCryptoService).toBe(false);
      expect('exportKeyForHeader' in clientCryptoService).toBe(false);
    });
  });

  describe('In-Memory Only Session Key (No sessionStorage Persistence)', () => {
    it('never writes or reads the session DEK in sessionStorage on init or logout', () => {
      const getItemSpy = vi.spyOn(Storage.prototype, 'getItem');
      const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
      const removeItemSpy = vi.spyOn(Storage.prototype, 'removeItem');

      const generatedKey = ClientCryptoService.initializeSessionKey();
      expect(generatedKey.byteLength).toBe(32);
      expect(window.sessionStorage.getItem('oscar_session_key')).toBeNull();
      expect(setItemSpy).not.toHaveBeenCalled();

      const explicitKey = ClientCryptoService.generateKey();
      ClientCryptoService.initializeSessionKey(explicitKey);
      expect(Array.from(ClientCryptoService.getSessionKey()!)).toEqual(Array.from(explicitKey));
      expect(setItemSpy).not.toHaveBeenCalled();

      // Simulate reload: RAM KEY_STORE wiped, sessionStorage ignored even if pre-seeded
      (ClientCryptoService as unknown as { KEY_STORE: Uint8Array | null }).KEY_STORE = null;
      getItemSpy.mockClear();
      const freshKey = ClientCryptoService.initializeSessionKey();
      expect(Array.from(freshKey)).not.toEqual(Array.from(explicitKey));
      expect(getItemSpy).not.toHaveBeenCalledWith('oscar_session_key');

      removeItemSpy.mockClear();
      ClientCryptoService.logout();
      expect(ClientCryptoService.hasSessionKey()).toBe(false);
      expect(removeItemSpy).not.toHaveBeenCalledWith('oscar_session_key');
    });
  });

  describe('HKDF Domain-Separated Task Subkey', () => {
    it('derives a deterministic 32-byte task subkey distinct from the raw DEK', async () => {
      const dek = ClientCryptoService.initializeSessionKey();
      const rawDekB64 = Buffer.from(dek).toString('base64');

      const subkeyA = await ClientCryptoService.deriveTaskSubkey();
      const subkeyB = await ClientCryptoService.deriveTaskSubkey(dek);
      expect(subkeyA.byteLength).toBe(32);
      expect(Array.from(subkeyA)).toEqual(Array.from(subkeyB));
      expect(Array.from(subkeyA)).not.toEqual(Array.from(dek));

      const headerSubkey = await ClientCryptoService.exportTaskSubkeyForHeader();
      expect(headerSubkey).not.toBe(rawDekB64);
      expect(Buffer.from(headerSubkey, 'base64').byteLength).toBe(32);
      expect(Array.from(Buffer.from(headerSubkey, 'base64'))).toEqual(Array.from(subkeyA));

      // Instance bridge delegation
      const instanceSubkey = await clientCryptoService.deriveTaskSubkey();
      expect(Array.from(instanceSubkey)).toEqual(Array.from(subkeyA));
      expect(await clientCryptoService.exportTaskSubkeyForHeader()).toBe(headerSubkey);
    });

    it('throws NoActiveKeyError when deriving or exporting task subkey without active session key', async () => {
      expect(ClientCryptoService.hasSessionKey()).toBe(false);
      await expect(ClientCryptoService.deriveTaskSubkey()).rejects.toThrow(NoActiveKeyError);
      await expect(ClientCryptoService.exportTaskSubkeyForHeader()).rejects.toThrow(
        NoActiveKeyError,
      );
    });

    it('zeroes temporary task subkey buffer and handles missing WebCrypto subtle API', async () => {
      ClientCryptoService.initializeSessionKey();
      const zeroSpy = vi.spyOn(ClientCryptoService, 'zeroKey');
      const headerSubkey = await ClientCryptoService.exportTaskSubkeyForHeader();
      expect(Buffer.from(headerSubkey, 'base64').byteLength).toBe(32);
      expect(zeroSpy).toHaveBeenCalledTimes(1);
      expect(zeroSpy.mock.calls[0][0].every((b) => b === 0)).toBe(true);

      await expect(ClientCryptoService.deriveTaskSubkey(new Uint8Array(16))).rejects.toThrow(
        InvalidKeyError,
      );

      const originalSubtle = globalThis.crypto.subtle;
      Object.defineProperty(globalThis.crypto, 'subtle', {
        value: undefined,
        configurable: true,
      });
      try {
        await expect(ClientCryptoService.deriveTaskSubkey()).rejects.toThrow(
          /WebCrypto subtle API is not available/i,
        );
      } finally {
        Object.defineProperty(globalThis.crypto, 'subtle', {
          value: originalSubtle,
          configurable: true,
        });
      }
    });
  });

  describe('AES-256-GCM Encryption & Decryption', () => {
    it('encrypts and decrypts arbitrary payload using active session key', async () => {
      ClientCryptoService.initializeSessionKey();
      const testData = { memo: 'Confidential strategic decision', count: 42, active: true };

      const encrypted = await ClientCryptoService.encrypt(testData);
      expect(encrypted.ciphertext).toBeTruthy();
      expect(encrypted.iv).toBeTruthy();
      expect(encrypted.authTag).toBeTruthy();
      expect(encrypted.keyId).toBe('v1');

      const decrypted = await ClientCryptoService.decrypt<typeof testData>(encrypted);
      expect(decrypted).toEqual(testData);
    });

    it('encrypts and decrypts with an explicitly supplied key', async () => {
      const customKey = ClientCryptoService.generateKey();
      const testData = { secret: 'top-secret-cleartext' };

      const encrypted = await ClientCryptoService.encrypt(testData, customKey, 'v2');
      expect(encrypted.keyId).toBe('v2');

      const decrypted = await ClientCryptoService.decrypt<typeof testData>(encrypted, customKey);
      expect(decrypted).toEqual(testData);
    });

    it('throws NoActiveKeyError when encrypting without session key or explicit key', async () => {
      expect(ClientCryptoService.hasSessionKey()).toBe(false);
      await expect(ClientCryptoService.encrypt({ test: 1 })).rejects.toThrow(NoActiveKeyError);
    });

    it('throws NoActiveKeyError when decrypting without session key or explicit key', async () => {
      ClientCryptoService.initializeSessionKey();
      const encrypted = await ClientCryptoService.encrypt({ a: 1 });
      ClientCryptoService.logout();

      await expect(ClientCryptoService.decrypt(encrypted)).rejects.toThrow(NoActiveKeyError);
    });

    it('throws DecryptionError when ciphertext has been tampered', async () => {
      ClientCryptoService.initializeSessionKey();
      const encrypted = await ClientCryptoService.encrypt({ message: 'Untampered' });

      // Tamper ciphertext
      const rawCt = Buffer.from(encrypted.ciphertext, 'base64');
      rawCt[0] ^= 0xff;
      const tampered = { ...encrypted, ciphertext: rawCt.toString('base64') };

      await expect(ClientCryptoService.decrypt(tampered)).rejects.toThrow(DecryptionError);
    });

    it('throws DecryptionError when authTag does not match', async () => {
      ClientCryptoService.initializeSessionKey();
      const encrypted = await ClientCryptoService.encrypt({ message: 'Authentic' });

      // Tamper authTag
      const rawTag = Buffer.from(encrypted.authTag, 'base64');
      rawTag[0] ^= 0xff;
      const tampered = { ...encrypted, authTag: rawTag.toString('base64') };

      await expect(ClientCryptoService.decrypt(tampered)).rejects.toThrow(DecryptionError);
    });

    it('throws DecryptionError on invalid IV length', async () => {
      ClientCryptoService.initializeSessionKey();
      const encrypted = await ClientCryptoService.encrypt({ message: 'Test' });
      const invalidIvPayload = {
        ...encrypted,
        iv: Buffer.from(new Uint8Array(8)).toString('base64') // 8 bytes instead of 12
      };

      await expect(ClientCryptoService.decrypt(invalidIvPayload)).rejects.toThrow(DecryptionError);
    });

    it('throws DecryptionError on invalid authTag length', async () => {
      ClientCryptoService.initializeSessionKey();
      const encrypted = await ClientCryptoService.encrypt({ message: 'Test' });
      const invalidTagPayload = {
        ...encrypted,
        authTag: Buffer.from(new Uint8Array(8)).toString('base64') // 8 bytes instead of 16
      };

      await expect(ClientCryptoService.decrypt(invalidTagPayload)).rejects.toThrow(DecryptionError);
    });
  });

  describe('Instance Bridge Methods', () => {
    it('delegates instance calls to static methods seamlessly', async () => {
      clientCryptoService.initializeSessionKey();
      expect(clientCryptoService.hasSessionKey()).toBe(true);
      expect(clientCryptoService.getSessionKey()?.byteLength).toBe(32);

      const enc = await clientCryptoService.encrypt({ msg: 'hello' });
      const dec = await clientCryptoService.decrypt<{ msg: string }>(enc);
      expect(dec.msg).toBe('hello');

      const raw = new TextEncoder().encode('%PDF-1.4 binary-bridge');
      const aad = new TextEncoder().encode('oscar-blob-v1|uid-bridge|doc_bridge01234567');
      const encBytes = await clientCryptoService.encryptBytes(raw, undefined, aad);
      const decBytes = await clientCryptoService.decryptBytes(encBytes, undefined, aad);
      expect(Array.from(decBytes)).toEqual(Array.from(raw));

      clientCryptoService.logout();
      expect(clientCryptoService.hasSessionKey()).toBe(false);
    });
  });

  describe('Binary E2EE (encryptBytes & decryptBytes)', () => {
    const TEST_AAD = new TextEncoder().encode('oscar-blob-v1|uid-alice|doc_1234567890abcdef');

    it('throws when additionalData is missing or empty on encryptBytes and decryptBytes', async () => {
      ClientCryptoService.initializeSessionKey();
      const plain = new Uint8Array([1, 2, 3, 4]);
      const emptyAad = new Uint8Array(0);

      await expect(
        ClientCryptoService.encryptBytes(plain, undefined, emptyAad),
      ).rejects.toThrow(/additionalData/i);
      await expect(
        ClientCryptoService.encryptBytes(
          plain,
          undefined,
          undefined as unknown as Uint8Array,
        ),
      ).rejects.toThrow(/additionalData/i);

      await expect(
        ClientCryptoService.decryptBytes(new Uint8Array(40), undefined, emptyAad),
      ).rejects.toThrow(DecryptionError);
      await expect(
        ClientCryptoService.decryptBytes(
          new Uint8Array(40),
          undefined,
          undefined as unknown as Uint8Array,
        ),
      ).rejects.toThrow(DecryptionError);
    });

    it('packs [0x02 | 12-byte IV | ciphertext + 16-byte tag] and roundtrips binary payloads', async () => {
      ClientCryptoService.initializeSessionKey();
      const plainBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a]);
      const packed = await ClientCryptoService.encryptBytes(plainBytes, undefined, TEST_AAD);

      expect(packed[0]).toBe(0x02);
      // 1B version + 12B IV + plainBytes.length + 16B GCM authTag
      expect(packed.byteLength).toBe(1 + 12 + plainBytes.byteLength + 16);

      const decrypted = await ClientCryptoService.decryptBytes(packed, undefined, TEST_AAD);
      expect(decrypted).toEqual(plainBytes);
    });

    it('throws NoActiveKeyError when encrypting or decrypting bytes without an active key', async () => {
      expect(ClientCryptoService.hasSessionKey()).toBe(false);
      await expect(
        ClientCryptoService.encryptBytes(new Uint8Array([1, 2, 3]), undefined, TEST_AAD),
      ).rejects.toThrow(NoActiveKeyError);
      await expect(
        ClientCryptoService.decryptBytes(new Uint8Array(32), undefined, TEST_AAD),
      ).rejects.toThrow(NoActiveKeyError);
    });

    it('throws DecryptionError when binary payload is shorter than version + IV + authTag (29 bytes)', async () => {
      ClientCryptoService.initializeSessionKey();
      await expect(
        ClientCryptoService.decryptBytes(new Uint8Array(28), undefined, TEST_AAD),
      ).rejects.toThrow(DecryptionError);
    });

    it('throws DecryptionError when binary ciphertext or authTag is tampered', async () => {
      ClientCryptoService.initializeSessionKey();
      const packed = await ClientCryptoService.encryptBytes(
        new Uint8Array([10, 20, 30, 40]),
        undefined,
        TEST_AAD,
      );
      const tampered = new Uint8Array(packed);
      tampered[tampered.byteLength - 1] ^= 0xff;

      await expect(
        ClientCryptoService.decryptBytes(tampered, undefined, TEST_AAD),
      ).rejects.toThrow(DecryptionError);
    });

    it('supports explicit key parameter for encryptBytes and decryptBytes', async () => {
      const customKey = ClientCryptoService.generateKey();
      const plain = new Uint8Array([5, 6, 7, 8]);
      const packed = await ClientCryptoService.encryptBytes(plain, customKey, TEST_AAD);
      const dec = await ClientCryptoService.decryptBytes(packed, customKey, TEST_AAD);
      expect(Array.from(dec)).toEqual(Array.from(plain));
    });

    it('emits versioned 0x02 blobs and enforces matching AAD on decrypt', async () => {
      ClientCryptoService.initializeSessionKey();
      const plain = new TextEncoder().encode('%PDF-1.7 aad-bound-content');

      const packed = await ClientCryptoService.encryptBytes(plain, undefined, TEST_AAD);
      expect(packed[0]).toBe(0x02);
      // 1B version + 12B IV + plain.length + 16B GCM authTag
      expect(packed.byteLength).toBe(1 + 12 + plain.byteLength + 16);

      const decrypted = await ClientCryptoService.decryptBytes(packed, undefined, TEST_AAD);
      expect(Array.from(decrypted)).toEqual(Array.from(plain));

      // Mismatched UID fails with DecryptionError
      const wrongUidAad = new TextEncoder().encode('oscar-blob-v1|uid-bob|doc_1234567890abcdef');
      await expect(
        ClientCryptoService.decryptBytes(packed, undefined, wrongUidAad),
      ).rejects.toThrow(DecryptionError);

      // Mismatched docId fails with DecryptionError
      const wrongDocAad = new TextEncoder().encode('oscar-blob-v1|uid-alice|doc_other567890abcd');
      await expect(
        ClientCryptoService.decryptBytes(packed, undefined, wrongDocAad),
      ).rejects.toThrow(DecryptionError);

      // Omitting AAD on a 0x02 blob fails with DecryptionError
      await expect(
        ClientCryptoService.decryptBytes(packed, undefined, undefined as unknown as Uint8Array),
      ).rejects.toThrow(DecryptionError);

      // Instance bridge forwards AAD
      const bridgeEnc = await clientCryptoService.encryptBytes(plain, undefined, TEST_AAD);
      expect(bridgeEnc[0]).toBe(0x02);
      const bridgeDec = await clientCryptoService.decryptBytes(bridgeEnc, undefined, TEST_AAD);
      expect(Array.from(bridgeDec)).toEqual(Array.from(plain));
    });

    it('rejects decryption when version byte is not 0x02', async () => {
      ClientCryptoService.initializeSessionKey();
      const packed = await ClientCryptoService.encryptBytes(
        new Uint8Array([1, 2, 3, 4]),
        undefined,
        TEST_AAD,
      );
      packed[0] = 0x01;
      await expect(
        ClientCryptoService.decryptBytes(packed, undefined, TEST_AAD),
      ).rejects.toThrow(DecryptionError);
    });
  });
});
