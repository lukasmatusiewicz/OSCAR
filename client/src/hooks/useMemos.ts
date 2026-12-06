import { useState, useCallback, useEffect, useRef } from 'react';
import {
  EncryptedPayload,
  MaskedTokenSummary,
  MemoEntity,
  PIITokenMap,
  TaskEntity,
  DecryptedTaskPayload,
  DeterministicFallbackExtractor,
  rehydrateTokens,
  MEMO_ID_PREFIX,
  TASK_ID_PREFIX,
  generateEntityId,
} from '@oscar/shared';
import { ClientCryptoService } from '../services/ClientCryptoService';
import { gatewayClient } from '../services/GatewayClient';
import { logger } from '../utils/logger';
import { maskClientPii } from '../utils/clientPiiMasker';

export interface UseMemosOptions {
  simulateOffline?: boolean;
  onTaskCreated?: (
    task: TaskEntity,
    decrypted: DecryptedTaskPayload,
    meta?: { isLocalOnly?: boolean },
  ) => void;
  onTokensDetected?: (tokens: MaskedTokenSummary[]) => void;
}

/**
 * Custom hook for managing memo submission and reactive state.
 * Connects to the backend GatewayClient with automatic fallback to local WebCrypto
 * offline mock processing if the backend service is unreachable.
 */
export function useMemos(options?: UseMemosOptions) {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [isOfflineFallback, setIsOfflineFallback] = useState(false);
  const [memos, setMemos] = useState<MemoEntity[]>([]);
  const prevSimulateOfflineRef = useRef<boolean>(Boolean(options?.simulateOffline));

  useEffect(() => {
    const currentSimulateOffline = Boolean(options?.simulateOffline);
    if (prevSimulateOfflineRef.current && !currentSimulateOffline) {
      setIsOfflineFallback(false);
      setWarning(null);
    }
    prevSimulateOfflineRef.current = currentSimulateOffline;
  }, [options?.simulateOffline]);

  const submitMemo = useCallback(
    async (rawContent: string, tokens: PIITokenMap[] = []): Promise<MemoEntity> => {
      setIsSubmitting(true);
      setError(null);
      logger.info(
        'useMemos',
        `Submitting memo: length=${rawContent.length}, tokensCount=${tokens.length}`,
      );

      try {
        if (!ClientCryptoService.hasSessionKey()) {
          ClientCryptoService.initializeSessionKey();
        }

        const runOfflineFallback = async (reason: string): Promise<MemoEntity> => {
          const maskResult = maskClientPii(rawContent, tokens);

          const encryptedPayload: EncryptedPayload = await ClientCryptoService.encrypt({
            rawContent,
            timestamp: new Date().toISOString(),
          });

          const memoId = generateEntityId(MEMO_ID_PREFIX);
          const nowIso = new Date().toISOString();

          const memoEntity: MemoEntity = {
            id: memoId,
            userId: 'usr_mock_session_active',
            encryptedPayload,
            sanitizedContentPreview: maskResult.sanitizedText.substring(0, 150),
            hasPII: maskResult.hasPII,
            maskedFieldsCount: maskResult.maskedFieldsCount,
            createdAt: nowIso,
            updatedAt: nowIso,
          };

          const taskId = generateEntityId(TASK_ID_PREFIX);
          const extracted = DeterministicFallbackExtractor.extract(rawContent);

          const tokenMap = new Map<string, string>();
          for (const tok of tokens) {
            if (tok.originalValue) {
              tokenMap.set(tok.token, tok.originalValue);
            }
          }

          const rehydrated = tokenMap.size > 0 ? rehydrateTokens(extracted, tokenMap) : extracted;

          const strippedBaseTitle = rehydrated.title.replace(/\.+$/, '');
          const title =
            strippedBaseTitle.length < 3 && !rawContent.trim().endsWith('.')
              ? 'Voice Memo Action Items'
              : rehydrated.title.length > 80
                ? `${rehydrated.title.substring(0, 77)}...`
                : rehydrated.title;

          let summary = rehydrated.summary;
          const extraTokenValues = tokens
            .filter(
              (t) =>
                t.token !== extracted.contactPerson &&
                t.token !== extracted.location &&
                t.token !== extracted.amount &&
                !extracted.summary.includes(t.token) &&
                (!t.originalValue || !extracted.summary.includes(t.originalValue)),
            )
            .map((t) => t.originalValue || t.token);

          if (extraTokenValues.length > 0) {
            const extraNote = extraTokenValues.join(', ');
            summary = summary.includes('• 📝 Notes:')
              ? `${summary}; ${extraNote}`
              : `${summary}\n• 📝 Notes: ${extraNote}`;
            if (summary.length > 500) {
              summary = `${summary.substring(0, 497)}...`;
            }
          }

          const decryptedTaskPayload: DecryptedTaskPayload = {
            title,
            summary,
            subtasks: rehydrated.subtasks,
            location: rehydrated.location ?? null,
            contactPerson: rehydrated.contactPerson ?? null,
            amount: rehydrated.amount ?? null,
            scheduledTime: rehydrated.scheduledTime ?? null,
            scheduledDate: rehydrated.scheduledDate ?? null,
          };

          const encryptedTaskPayload = await ClientCryptoService.encrypt(decryptedTaskPayload);

          const taskEntity: TaskEntity = {
            id: taskId,
            memoId,
            userId: 'usr_mock_session_active',
            encryptedPayload: encryptedTaskPayload,
            category: extracted.category,
            priority: maskResult.detectedTokens.some((t) => t.type === 'SECRET_KEY')
              ? 'URGENT'
              : extracted.priority,
            status: 'DRAFT', // EU AI Act human review initial state
            scheduledDate: rehydrated.scheduledDate ?? null,
            tags: ['voice-memo', 'shielded', 'offline-fallback'],
            provenance: DeterministicFallbackExtractor.PROVENANCE,
            modelVersion: DeterministicFallbackExtractor.MODEL_VERSION,
            createdAt: nowIso,
            updatedAt: nowIso,
            scheduledTime: rehydrated.scheduledTime ?? null,
          };

          // Graceful fallback to offline deterministic mode (EU AI Act Article 13)
          setIsOfflineFallback(true);
          setWarning(reason);
          setMemos((prev) => [memoEntity, ...prev]);
          options?.onTokensDetected?.(maskResult.detectedTokens);
          options?.onTaskCreated?.(taskEntity, decryptedTaskPayload, { isLocalOnly: true });
          logger.info(
            'useMemos',
            `Offline fallback state active: generated local task (task ID: ${taskId})`,
          );

          return memoEntity;
        };

        if (options?.simulateOffline) {
          logger.info(
            'useMemos',
            'Simulated Offline mode enabled: routing directly to deterministic fallback',
          );
          return await runOfflineFallback(
            'Simulated Offline mode active. Deterministic rule-based fallback was used to generate this task (EU AI Act Article 13 transparency).',
          );
        }

        // Attempt submission via GatewayClient
        try {
          const gatewayResponse = await gatewayClient.submitMemo(rawContent);

          // Decrypt the created task payload with client session key
          const decryptedTask = await ClientCryptoService.decrypt<DecryptedTaskPayload>(
            gatewayResponse.task.encryptedPayload,
          );

          setIsOfflineFallback(false);
          setWarning(null);
          setMemos((prev) => [gatewayResponse.memo, ...prev]);
          options?.onTokensDetected?.(gatewayResponse.piiStats.maskedTokens);
          options?.onTaskCreated?.(gatewayResponse.task, decryptedTask, { isLocalOnly: false });
          logger.info(
            'useMemos',
            `Memo submitted successfully via gateway (task ID: ${gatewayResponse.task.id})`,
          );

          return gatewayResponse.memo;
        } catch (err: unknown) {
          logger.error('useMemos', 'Gateway submission error:', err);
          return await runOfflineFallback(
            'Backend gateway unreachable. Deterministic rule-based fallback was used to generate this task (EU AI Act Article 13 transparency).',
          );
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Failed to submit confidential memo';
        setError(msg);
        throw err;
      } finally {
        setIsSubmitting(false);
      }
    },
    [options],
  );

  return {
    memos,
    isSubmitting,
    error,
    warning,
    isOfflineFallback,
    submitMemo,
  };
}
