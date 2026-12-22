import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

const PROJECT_ID = 'oscar-firestore-rules-test';
const RULES_PATH = fileURLToPath(new URL('../../firestore.rules', import.meta.url));

let testEnv: RulesTestEnvironment;

describe('Firestore Security Rules (v1.5a)', () => {
  beforeAll(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        rules: readFileSync(RULES_PATH, 'utf8').replaceAll('REPLACE_WITH_OWNER_UID', 'uid-a'),
      },
    });
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await db.doc('memos/memo-1').set({ id: 'memo-1', userId: 'uid-a' });
      await db.doc('tasks/task-1').set({ id: 'task-1', userId: 'uid-a' });
      await db.doc('privacy_audit_logs/audit-1').set({ id: 'audit-1', userId: 'uid-a' });
      await db.doc('users/uid-a/profile/settings').set({ theme: 'dark' });
      await db.doc('users/uid-a/keys/wrap').set({ keyId: 'v1', wrappedKey: 'cipher' });
    });
  });

  afterAll(async () => {
    await testEnv.cleanup();
  });

  describe('Unauthenticated access', () => {
    it('denies reads and writes to server-managed collections and user documents', async () => {
      const db = testEnv.unauthenticatedContext().firestore();

      await assertFails(db.doc('memos/memo-1').get());
      await assertFails(db.doc('memos/memo-new').set({ id: 'memo-new' }));

      await assertFails(db.doc('tasks/task-1').get());
      await assertFails(db.doc('tasks/task-new').set({ id: 'task-new' }));

      await assertFails(db.doc('privacy_audit_logs/audit-1').get());
      await assertFails(db.doc('privacy_audit_logs/audit-new').set({ id: 'audit-new' }));

      await assertFails(db.doc('users/uid-a/keys/wrap').get());
      await assertFails(db.doc('users/uid-a/keys/wrap').set({ keyId: 'v2' }));
    });
  });

  describe('Authenticated access to server-managed collections', () => {
    it('denies authenticated user (uid-a) reads and writes to memos, tasks, and privacy_audit_logs', async () => {
      const db = testEnv.authenticatedContext('uid-a').firestore();

      await assertFails(db.doc('memos/memo-1').get());
      await assertFails(db.doc('memos/memo-new').set({ id: 'memo-new', userId: 'uid-a' }));

      await assertFails(db.doc('tasks/task-1').get());
      await assertFails(db.doc('tasks/task-new').set({ id: 'task-new', userId: 'uid-a' }));

      await assertFails(db.doc('privacy_audit_logs/audit-1').get());
      await assertFails(
        db.doc('privacy_audit_logs/audit-new').set({ id: 'audit-new', userId: 'uid-a' })
      );
    });
  });

  describe('Cross-user isolation in users/{userId}/**', () => {
    it('denies authenticated user (uid-b) reads and writes to users/uid-a/**', async () => {
      const db = testEnv.authenticatedContext('uid-b').firestore();

      await assertFails(db.doc('users/uid-a/profile/settings').get());
      await assertFails(db.doc('users/uid-a/profile/settings').set({ theme: 'light' }));

      await assertFails(db.doc('users/uid-a/keys/wrap').get());
      await assertFails(db.doc('users/uid-a/keys/wrap').set({ keyId: 'v2' }));
    });

    it('denies non-owner authenticated user (uid-b) reads and writes even under users/uid-b/**', async () => {
      const db = testEnv.authenticatedContext('uid-b').firestore();

      await assertFails(db.doc('users/uid-b/profile/settings').get());
      await assertFails(db.doc('users/uid-b/profile/settings').set({ theme: 'light' }));

      await assertFails(db.doc('users/uid-b/keys/wrap').get());
      await assertFails(db.doc('users/uid-b/keys/wrap').set({ keyId: 'v2' }));
    });
  });

  describe('Owner access in users/{userId}/**', () => {
    it('allows authenticated owner (uid-a) reads and writes to users/uid-a/profile/settings and users/uid-a/keys/wrap', async () => {
      const db = testEnv.authenticatedContext('uid-a').firestore();

      await assertSucceeds(db.doc('users/uid-a/profile/settings').get());
      await assertSucceeds(db.doc('users/uid-a/profile/settings').set({ theme: 'light' }));

      await assertSucceeds(db.doc('users/uid-a/keys/wrap').get());
      await assertSucceeds(
        db.doc('users/uid-a/keys/wrap').set({ keyId: 'v2', wrappedKey: 'updated-cipher' })
      );
    });
  });
});
