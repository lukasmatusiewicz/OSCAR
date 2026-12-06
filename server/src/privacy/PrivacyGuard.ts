import {
  CATEGORY_PRIORITY,
  INTERNATIONAL_CITIES,
  KNOWN_SINGLE_NAMES,
  PIITokenMap,
  PIIType,
  RawMatch,
  RiskLevel,
  SanitizationResult,
  TOKEN_PATTERN,
  calculateRisk,
  collectDeterministicMatches,
  isGermanSteuerId,
  isValidIban,
  isValidPesel,
  isValidSingleName,
  isValidSsn,
  maskDeterministicPii,
  processMatches,
  rehydrateTokens,
  resolveOverlaps,
} from '@oscar/shared';
import { logger } from '../utils/logger.js';

export type { RawMatch };
export {
  CATEGORY_PRIORITY,
  INTERNATIONAL_CITIES,
  KNOWN_SINGLE_NAMES,
  TOKEN_PATTERN,
  isGermanSteuerId,
  isValidIban,
  isValidPesel,
  isValidSingleName,
  isValidSsn,
  rehydrateTokens as rehydrate,
};

interface TransformersTokenEntity {
  entity_group?: string;
  entity?: string;
  word?: string;
  start?: number;
  end?: number;
  score?: number;
}

type TransformersPipeline = (text: string) => Promise<unknown> | unknown;

export class PrivacyGuard {
  private static customPipeline: TransformersPipeline | null | undefined = undefined;
  private static cachedPipeline: TransformersPipeline | null = null;

  /**
   * Sets or mocks the Tier 2 Transformers.js pipeline (primarily for testing and in-memory injection).
   */
  public static setPipeline(pipelineInstance: TransformersPipeline | null | undefined): void {
    this.customPipeline = pipelineInstance;
  }

  /**
   * Resets both custom and cached Tier 2 ML pipeline state back to uninitialized defaults.
   */
  public static resetTier2(): void {
    this.customPipeline = undefined;
    this.cachedPipeline = null;
  }

  /**
   * Lazy-loads local in-memory Transformers.js pipeline.
   * Strictly enforces zero-network mandate (allowRemoteModels = false).
   */
  public static async getPipeline(): Promise<TransformersPipeline | null> {
    if (this.customPipeline !== undefined) {
      return this.customPipeline;
    }
    if (this.cachedPipeline) {
      return this.cachedPipeline;
    }
    try {
      const transformers = await import('@huggingface/transformers');
      if (transformers?.env) {
        transformers.env.allowRemoteModels = false;
      }
      if (transformers && typeof transformers.pipeline === 'function') {
        const initPromise = transformers.pipeline(
          'token-classification',
          'Xenova/bert-base-multilingual-cased-ner-hrl',
        );
        const timeoutPromise = new Promise((_, reject) =>
          setTimeout(() => reject(new Error('NER model load timeout > 100ms')), 100),
        );
        this.cachedPipeline = (await Promise.race([
          initPromise,
          timeoutPromise,
        ])) as TransformersPipeline;
        return this.cachedPipeline;
      }
    } catch {
      return null;
    }
    return null;
  }

  /**
   * Asynchronously masks sensitive information using Tier 2 local in-memory Transformers.js NER
   * combined with shared Tier 1 and Tier 3 deterministic matchers.
   * Gracefully falls back to synchronous mask() on failure, timeout (>100ms), or offline environments.
   */
  public static async maskAsync(text: string): Promise<SanitizationResult> {
    const startTime = Date.now();
    const normalizedText = text.normalize('NFC');
    try {
      const pipe =
        this.customPipeline !== undefined ? this.customPipeline : await this.getPipeline();
      if (!pipe) {
        return this.mask(normalizedText);
      }

      const inferencePromise = (async () => {
        return await pipe(normalizedText);
      })();

      const timeoutPromise = new Promise<null>((_, reject) =>
        setTimeout(() => reject(new Error('NER pipeline timeout > 100ms')), 100),
      );

      const entityResults = await Promise.race([inferencePromise, timeoutPromise]);
      const semanticMatches: RawMatch[] = [];

      if (Array.isArray(entityResults)) {
        for (const rawItem of entityResults) {
          if (typeof rawItem === 'object' && rawItem !== null) {
            const item = rawItem as TransformersTokenEntity;
            const label = String(item.entity_group || item.entity || '');
            let matchType: PIIType | null = null;
            if (label === 'PER' || label === 'PERSON' || label.endsWith('PER')) {
              matchType = 'PERSON';
            } else if (label === 'LOC' || label === 'LOCATION' || label.endsWith('LOC')) {
              matchType = 'ADDRESS';
            }

            if (
              matchType &&
              item.word &&
              typeof item.start === 'number' &&
              typeof item.end === 'number'
            ) {
              semanticMatches.push({
                type: matchType,
                value: item.word,
                startIndex: item.start,
                endIndex: item.end,
              });
            }
          }
        }
      }

      const ruleMatches = collectDeterministicMatches(normalizedText);
      const allMatches = [...ruleMatches, ...semanticMatches];

      const result = processMatches(normalizedText, allMatches);
      const latencyMs = Date.now() - startTime;
      logger.debug(
        'PrivacyGuard',
        `Semantic mask completed with ${result.tokenCount} token(s) in ${latencyMs}ms`,
        {
          latencyMs,
          detectedTypes: Array.from(new Set(result.tokens.map((t) => t.type))),
          riskLevel: result.riskLevel,
        },
      );
      return result;
    } catch {
      return this.mask(normalizedText);
    }
  }

  /**
   * Synchronously masks sensitive information using the shared deterministic PII engine.
   * Guarantees 100% in-memory isolation (<50ms latency, zero network calls).
   */
  public static mask(text: string): SanitizationResult {
    const startTime = Date.now();
    const result = maskDeterministicPii(text);
    const latencyMs = Date.now() - startTime;
    logger.debug('PrivacyGuard', `Masked ${result.tokenCount} token(s) in ${latencyMs}ms`, {
      latencyMs,
      detectedTypes: Array.from(new Set(result.tokens.map((t) => t.type))),
      riskLevel: result.riskLevel,
    });
    return result;
  }

  /**
   * Priority-weighted overlap resolution delegated to shared PiiDetector.
   */
  public static resolveOverlaps(matches: RawMatch[]): RawMatch[] {
    return resolveOverlaps(matches);
  }

  /**
   * Calculates privacy risk level delegated to shared PiiDetector.
   */
  public static calculateRisk(count: number, types: PIIType[]): RiskLevel {
    return calculateRisk(count, types);
  }

  /**
   * Rehydrates synthetic tokens in target structure delegated to shared PiiDetector.
   */
  public static rehydrate<T>(target: T, tokenMapOrTokens: Map<string, string> | PIITokenMap[]): T {
    return rehydrateTokens(target, tokenMapOrTokens);
  }
}
