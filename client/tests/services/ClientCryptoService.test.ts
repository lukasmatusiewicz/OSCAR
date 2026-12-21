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

    it('exportKeyForHeader returns Base64 key string or throws NoActiveKeyError', () => {
      expect(() => ClientCryptoService.exportKeyForHeader()).toThrow(NoActiveKeyError);

      const key = ClientCryptoService.initializeSessionKey();
      const headerVal = ClientCryptoService.exportKeyForHeader();
      expect(typeof headerVal).toBe('string');
      expect(Buffer.from(headerVal, 'base64').byteLength).toBe(32);
      expect(Array.from(Buffer.from(headerVal, 'base64'))).toEqual(Array.from(key));
    });
  });

  describe('sessionStorage Tab-Reload Key Persistence', () => {
    it('persists generated key to sessionStorage and restores identical key across simulated page reloads', async () => {
      const initialKey = ClientCryptoService.initializeSessionKey();
      const storedBase64 = window.sessionStorage.getItem('oscar_session_key');
      expect(storedBase64).toBeTruthy();
      expect(storedBase64).toBe(ClientCryptoService.exportKeyForHeader());

      const encrypted = await ClientCryptoService.encrypt({ secret: 'persisted across F5' });

      // Simulate browser tab F5 reload: RAM KEY_STORE wiped without calling logout()
      (ClientCryptoService as unknown as { KEY_STORE: Uint8Array | null }).KEY_STORE = null;
      expect(ClientCryptoService.hasSessionKey()).toBe(false);

      const restoredKey = ClientCryptoService.initializeSessionKey();
      expect(Array.from(restoredKey)).toEqual(Array.from(initialKey));
      expect(ClientCryptoService.hasSessionKey()).toBe(true);

      const decrypted = await ClientCryptoService.decrypt<{ secret: string }>(encrypted);
      expect(decrypted.secret).toBe('persisted across F5');
    });

    it('persists an explicitly provided key to sessionStorage', () => {
      const explicitKey = ClientCryptoService.generateKey();
      ClientCryptoService.initializeSessionKey(explicitKey);

      const storedBase64 = window.sessionStorage.getItem('oscar_session_key');
      expect(storedBase64).toBe(Buffer.from(explicitKey).toString('base64'));
    });

    it('removes oscar_session_key from sessionStorage on logout and generates a new key afterward', () => {
      const firstKey = ClientCryptoService.initializeSessionKey();
      expect(window.sessionStorage.getItem('oscar_session_key')).toBeTruthy();

      ClientCryptoService.logout();
      expect(window.sessionStorage.getItem('oscar_session_key')).toBeNull();
      expect(ClientCryptoService.hasSessionKey()).toBe(false);

      const secondKey = ClientCryptoService.initializeSessionKey();
      expect(Array.from(secondKey)).not.toEqual(Array.from(firstKey));
      expect(window.sessionStorage.getItem('oscar_session_key')).toBeTruthy();
    });

    it('discards corrupt or wrong-length sessionStorage key and replaces it with a fresh valid key', () => {
      window.sessionStorage.setItem('oscar_session_key', 'corrupt-invalid-key!');
      const freshKey = ClientCryptoService.initializeSessionKey();
      expect(freshKey.byteLength).toBe(32);
      expect(freshKey.some((b) => b !== 0)).toBe(true);
      expect(window.sessionStorage.getItem('oscar_session_key')).toBe(
        Buffer.from(freshKey).toString('base64'),
      );

      // All-zero Base64 key should also be discarded
      (ClientCryptoService as unknown as { KEY_STORE: Uint8Array | null }).KEY_STORE = null;
      window.sessionStorage.setItem(
        'oscar_session_key',
        Buffer.from(new Uint8Array(32)).toString('base64'),
      );
      const nonZeroKey = ClientCryptoService.initializeSessionKey();
      expect(nonZeroKey.some((b) => b !== 0)).toBe(true);
    });

    it('safely handles environments where sessionStorage throws SecurityError', () => {
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new DOMException('Blocked', 'SecurityError');
      });
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new DOMException('Blocked', 'SecurityError');
      });
      vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
        throw new DOMException('Blocked', 'SecurityError');
      });

      const key = ClientCryptoService.initializeSessionKey();
      expect(key.byteLength).toBe(32);
      expect(ClientCryptoService.hasSessionKey()).toBe(true);

      expect(() => ClientCryptoService.logout()).not.toThrow();
      expect(ClientCryptoService.hasSessionKey()).toBe(false);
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
      expect(clientCryptoService.exportKeyForHeader()).toBeTruthy();

      const enc = await clientCryptoService.encrypt({ msg: 'hello' });
      const dec = await clientCryptoService.decrypt<{ msg: string }>(enc);
      expect(dec.msg).toBe('hello');

      const raw = new TextEncoder().encode('%PDF-1.4 binary-bridge');
      const encBytes = await clientCryptoService.encryptBytes(raw);
      const decBytes = await clientCryptoService.decryptBytes(encBytes);
      expect(Array.from(decBytes)).toEqual(Array.from(raw));

      clientCryptoService.logout();
      expect(clientCryptoService.hasSessionKey()).toBe(false);
    });
  });

  describe('Binary E2EE (encryptBytes & decryptBytes)', () => {
    it('packs [12-byte IV | ciphertext + 16-byte tag] and roundtrips binary payloads', async () => {
      ClientCryptoService.initializeSessionKey();
      const plainBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a]);
      const packed = await ClientCryptoService.encryptBytes(plainBytes);

      // 12B IV + plainBytes.length + 16B GCM authTag
      expect(packed.byteLength).toBe(12 + plainBytes.byteLength + 16);

      const decrypted = await ClientCryptoService.decryptBytes(packed);
      expect(decrypted).toEqual(plainBytes);
    });

    it('throws NoActiveKeyError when encrypting or decrypting bytes without an active key', async () => {
      expect(ClientCryptoService.hasSessionKey()).toBe(false);
      await expect(ClientCryptoService.encryptBytes(new Uint8Array([1, 2, 3]))).rejects.toThrow(
        NoActiveKeyError,
      );
      await expect(ClientCryptoService.decryptBytes(new Uint8Array(32))).rejects.toThrow(
        NoActiveKeyError,
      );
    });

    it('throws DecryptionError when binary payload is shorter than IV + authTag (28 bytes)', async () => {
      ClientCryptoService.initializeSessionKey();
      await expect(ClientCryptoService.decryptBytes(new Uint8Array(27))).rejects.toThrow(
        DecryptionError,
      );
    });

    it('throws DecryptionError when binary ciphertext or authTag is tampered', async () => {
      ClientCryptoService.initializeSessionKey();
      const packed = await ClientCryptoService.encryptBytes(new Uint8Array([10, 20, 30, 40]));
      const tampered = new Uint8Array(packed);
      tampered[tampered.byteLength - 1] ^= 0xff;

      await expect(ClientCryptoService.decryptBytes(tampered)).rejects.toThrow(DecryptionError);
    });

    it('supports explicit key parameter for encryptBytes and decryptBytes', async () => {
      const customKey = ClientCryptoService.generateKey();
      const plain = new Uint8Array([5, 6, 7, 8]);
      const packed = await ClientCryptoService.encryptBytes(plain, customKey);
      const dec = await ClientCryptoService.decryptBytes(packed, customKey);
      expect(Array.from(dec)).toEqual(Array.from(plain));
    });
  });
});
