import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

const PROJECT_ID = 'oscar-storage-rules-test';
const RULES_PATH = fileURLToPath(new URL('../../storage.rules', import.meta.url));
const VAULT_BLOB_PATH = 'users/uid-a/vault/blobs/doc_1.enc';
const NON_VAULT_USER_PATH = 'users/uid-a/public/file.txt';
const NON_VAULT_ROOT_PATH = 'root/file.txt';

let testEnv: RulesTestEnvironment;

describe('Firebase Storage Security Rules (v1.5c)', () => {
  beforeAll(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      storage: {
        rules: readFileSync(RULES_PATH, 'utf8').replaceAll('REPLACE_WITH_OWNER_UID', 'uid-a'),
      },
    });
  });

  beforeEach(async () => {
    await testEnv.clearStorage();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const storage = ctx.storage();
      await storage.ref(VAULT_BLOB_PATH).putString('encrypted-seed-blob', 'raw');
      await storage.ref(NON_VAULT_USER_PATH).putString('public-seed', 'raw');
      await storage.ref(NON_VAULT_ROOT_PATH).putString('root-seed', 'raw');
    });
  });

  afterAll(async () => {
    await testEnv.cleanup();
  });

  describe('Unauthenticated access', () => {
    it('denies reads, writes, and deletes to users/uid-a/vault/blobs/doc_1.enc', async () => {
      const storage = testEnv.unauthenticatedContext().storage();
      const ref = storage.ref(VAULT_BLOB_PATH);

      await assertFails(ref.getMetadata());
      await assertFails(ref.getDownloadURL());
      await assertFails(ref.putString('unauth-write', 'raw'));
      await assertFails(ref.delete());
    });
  });

  describe('Cross-user isolation', () => {
    it('denies authenticated user (uid-b) reads, writes, and deletes to users/uid-a/vault/blobs/doc_1.enc', async () => {
      const storage = testEnv.authenticatedContext('uid-b').storage();
      const ref = storage.ref(VAULT_BLOB_PATH);

      await assertFails(ref.getMetadata());
      await assertFails(ref.getDownloadURL());
      await assertFails(ref.putString('cross-user-write', 'raw'));
      await assertFails(ref.delete());
    });

    it('denies non-owner authenticated user (uid-b) writes even under users/uid-b/vault/blobs/doc_b.enc', async () => {
      const storage = testEnv.authenticatedContext('uid-b').storage();
      const ref = storage.ref('users/uid-b/vault/blobs/doc_b.enc');

      await assertFails(
        ref.put(new Uint8Array([1, 2, 3, 4]), { contentType: 'application/octet-stream' })
      );
    });
  });

  describe('Non-vault paths (default deny)', () => {
    it('denies owner (uid-a) reads and writes outside users/{uid}/vault/**', async () => {
      const storage = testEnv.authenticatedContext('uid-a').storage();

      const userPublicRef = storage.ref(NON_VAULT_USER_PATH);
      await assertFails(userPublicRef.getMetadata());
      await assertFails(userPublicRef.putString('blocked-public-write', 'raw'));

      const rootRef = storage.ref(NON_VAULT_ROOT_PATH);
      await assertFails(rootRef.getMetadata());
      await assertFails(rootRef.putString('blocked-root-write', 'raw'));
    });
  });

  describe('Owner access in users/{userId}/vault/**', () => {
    it('allows authenticated owner (uid-a) reads, writes (within 200 MiB), and deletes to users/uid-a/vault/blobs/doc_1.enc', async () => {
      const storage = testEnv.authenticatedContext('uid-a').storage();
      const ref = storage.ref(VAULT_BLOB_PATH);

      await assertSucceeds(ref.getMetadata());
      await assertSucceeds(ref.getDownloadURL());
      await assertSucceeds(
        ref.put(new Uint8Array([1, 2, 3, 4]), { contentType: 'application/octet-stream' })
      );
      await assertSucceeds(ref.delete());
    });

    it('denies owner (uid-a) writes with disallowed contentType', async () => {
      const storage = testEnv.authenticatedContext('uid-a').storage();
      const ref = storage.ref(VAULT_BLOB_PATH);

      await assertFails(ref.put(new Uint8Array([1, 2, 3, 4]), { contentType: 'text/plain' }));
    });
  });
});
