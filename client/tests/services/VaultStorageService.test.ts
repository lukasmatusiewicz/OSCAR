import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { getApp, getApps } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import {
  deleteObject,
  getBytes,
  getStorage,
  ref,
  uploadBytesResumable,
} from 'firebase/storage';
import { gatewayClient } from '../../src/services/GatewayClient';
import {
  isFirebaseStorageConfigured,
  VaultStorageService,
} from '../../src/services/VaultStorageService';

vi.mock('firebase/app', () => ({
  getApps: vi.fn(() => []),
  getApp: vi.fn(() => ({ name: '[DEFAULT]' })),
}));

vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => ({ currentUser: { uid: 'uid_firebase_1' } })),
}));

vi.mock('firebase/storage', () => ({
  getStorage: vi.fn(() => ({ app: 'mock-storage' })),
  ref: vi.fn((_storage: unknown, path: string) => ({ fullPath: path })),
  uploadBytesResumable: vi.fn(),
  getBytes: vi.fn(),
  deleteObject: vi.fn(),
}));

describe('VaultStorageService', () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    vi.mocked(getApps).mockReturnValue([]);
    vi.mocked(getAuth).mockReturnValue({ currentUser: { uid: 'uid_firebase_1' } } as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  describe('Gateway fallback mode (VITE_FIREBASE_STORAGE_BUCKET unset)', () => {
    it('reports Firebase Storage unconfigured and routes upload/download/delete through GatewayClient', async () => {
      expect(isFirebaseStorageConfigured()).toBe(false);
      expect(VaultStorageService.getBlobPath('doc_123')).toBe('users/local/vault/blobs/doc_123.enc');
      expect(new TextDecoder().decode(VaultStorageService.getBlobAad('doc_123'))).toBe(
        'oscar-blob-v1|local-dev-user|doc_123',
      );

      const bytes = new Uint8Array([1, 2, 3, 4]);
      const uploadSpy = vi
        .spyOn(gatewayClient, 'uploadVaultDocumentBlob')
        .mockResolvedValueOnce(undefined);
      const downloadSpy = vi
        .spyOn(gatewayClient, 'downloadVaultDocumentBlob')
        .mockResolvedValueOnce(bytes);
      const deleteSpy = vi
        .spyOn(gatewayClient, 'deleteVaultDocumentBlob')
        .mockResolvedValueOnce(true);

      const onProgress = vi.fn();
      const path = await VaultStorageService.uploadBlob('doc_123', bytes, onProgress);
      expect(path).toBe('users/local/vault/blobs/doc_123.enc');
      expect(uploadSpy).toHaveBeenCalledWith('doc_123', bytes);
      expect(onProgress).toHaveBeenCalledWith(1);

      const downloaded = await VaultStorageService.downloadBlob('doc_123');
      expect(downloaded).toEqual(bytes);
      expect(downloadSpy).toHaveBeenCalledWith('doc_123');

      await VaultStorageService.deleteBlob('doc_123');
      expect(deleteSpy).toHaveBeenCalledWith('doc_123');
    });
  });

  describe('Firebase Cloud Storage mode (VITE_FIREBASE_STORAGE_BUCKET configured)', () => {
    beforeEach(() => {
      vi.stubEnv('VITE_FIREBASE_STORAGE_BUCKET', 'oscar-vault-bucket.appspot.com');
      vi.mocked(getApps).mockReturnValue([{ name: '[DEFAULT]' } as never]);
      vi.mocked(getApp).mockReturnValue({ name: '[DEFAULT]' } as never);
    });

    it('uses firebase/storage uploadBytesResumable, getBytes, and deleteObject at users/{uid}/vault/blobs/{docId}.enc', async () => {
      expect(isFirebaseStorageConfigured()).toBe(true);
      expect(VaultStorageService.getBlobPath('doc_abc')).toBe(
        'users/uid_firebase_1/vault/blobs/doc_abc.enc',
      );
      expect(new TextDecoder().decode(VaultStorageService.getBlobAad('doc_abc'))).toBe(
        'oscar-blob-v1|uid_firebase_1|doc_abc',
      );

      vi.mocked(uploadBytesResumable).mockImplementationOnce((() => ({
        on: (
          _event: string,
          onState: (snap: { bytesTransferred: number; totalBytes: number }) => void,
          _onErr: (err: Error) => void,
          onComplete: () => void,
        ) => {
          onState({ bytesTransferred: 5, totalBytes: 10 });
          onComplete();
        },
      })) as never);

      const bytes = new Uint8Array([9, 8, 7]);
      const onProgress = vi.fn();
      const path = await VaultStorageService.uploadBlob('doc_abc', bytes, onProgress);

      expect(getStorage).toHaveBeenCalled();
      expect(ref).toHaveBeenCalledWith(
        expect.anything(),
        'users/uid_firebase_1/vault/blobs/doc_abc.enc',
      );
      expect(uploadBytesResumable).toHaveBeenCalledWith(
        expect.anything(),
        bytes,
        { contentType: 'application/octet-stream' },
      );
      expect(path).toBe('users/uid_firebase_1/vault/blobs/doc_abc.enc');
      expect(onProgress).toHaveBeenCalledWith(0.5);
      expect(onProgress).toHaveBeenCalledWith(1);

      vi.mocked(getBytes).mockResolvedValueOnce(bytes.buffer);
      const downloaded = await VaultStorageService.downloadBlob('doc_abc');
      expect(downloaded).toEqual(bytes);

      vi.mocked(deleteObject).mockResolvedValueOnce(undefined);
      await VaultStorageService.deleteBlob('doc_abc');
      expect(deleteObject).toHaveBeenCalledTimes(1);
    });

    it('rejects uploadBlob when Firebase uploadTask emits an error', async () => {
      vi.mocked(uploadBytesResumable).mockImplementationOnce((() => ({
        on: (
          _event: string,
          _onState: (snap: { bytesTransferred: number; totalBytes: number }) => void,
          onErr: (err: Error) => void,
        ) => {
          onErr(new Error('Storage quota exceeded'));
        },
      })) as never);

      await expect(
        VaultStorageService.uploadBlob('doc_abc', new Uint8Array([1, 2])),
      ).rejects.toThrow('Storage quota exceeded');
    });

    it('throws when Firebase user is unauthenticated in Cloud Storage mode', async () => {
      vi.mocked(getAuth).mockReturnValue({ currentUser: null } as never);

      expect(() => VaultStorageService.getBlobPath('doc_abc')).toThrow(
        /authenticated firebase user is required/i,
      );
      expect(() => VaultStorageService.getBlobAad('doc_abc')).toThrow(
        /authenticated firebase user is required/i,
      );
      await expect(
        VaultStorageService.uploadBlob('doc_abc', new Uint8Array([1])),
      ).rejects.toThrow(/authenticated firebase user is required/i);
      await expect(VaultStorageService.downloadBlob('doc_abc')).rejects.toThrow(
        /authenticated firebase user is required/i,
      );
      await expect(VaultStorageService.deleteBlob('doc_abc')).rejects.toThrow(
        /authenticated firebase user is required/i,
      );
    });
  });
});
