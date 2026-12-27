import type { NerEntity, NerEntityType, NerWorkerResponse } from '@oscar/shared';

export const DEFAULT_NER_MODEL_ID = 'Xenova/bert-base-multilingual-cased-ner-hrl';

export interface RawNerToken {
  entity_group?: string;
  entity?: string;
  score?: number;
  word?: string;
  start?: number | null;
  end?: number | null;
}

export type NerPipelineFn = (text: string) => Promise<unknown>;

export interface NerAnalyzer {
  readonly modelId: string;
  analyze(text: string): Promise<NerWorkerResponse>;
}

export interface NerAnalyzerOptions {
  modelId?: string;
  cacheDir?: string;
  allowRemoteModels?: boolean;
  pipeline?: NerPipelineFn;
  pipelineFactory?: (options: {
    modelId: string;
    cacheDir?: string;
    allowRemoteModels: boolean;
  }) => NerPipelineFn;
}

const LABEL_MAP: Record<string, NerEntityType> = {
  PER: 'PER',
  PERSON: 'PER',
  LOC: 'LOC',
  LOCATION: 'LOC',
  GPE: 'LOC',
  ORG: 'ORG',
  ORGANIZATION: 'ORG',
  MISC: 'MISC',
};

/**
 * Normalizes a raw NER label (e.g. `B-PER`, `I-LOC`, `LOCATION`, `entity_group`)
 * into the canonical OSCAR `NerEntityType`, or `null` if unsupported.
 */
export function normalizeNerLabel(rawLabel: string): NerEntityType | null {
  const trimmed = rawLabel.trim().toUpperCase();
  if (!trimmed || trimmed === 'O') {
    return null;
  }

  const withoutPrefix = trimmed.replace(/^(?:B|I|S|E)-/, '');
  return LABEL_MAP[withoutPrefix] ?? null;
}

/**
 * Converts raw pipeline token outputs into validated `NerEntity[]` entries.
 * Invalid, incomplete, or out-of-bounds spans are skipped defensively.
 */
export function normalizeNerOutputs(raw: unknown, sourceText: string): NerEntity[] {
  if (!Array.isArray(raw)) {
    return [];
  }

  const entities: NerEntity[] = [];
  let searchCursor = 0;

  for (const item of raw) {
    if (!item || typeof item !== 'object') {
      continue;
    }

    const token = item as RawNerToken;
    const rawLabel =
      typeof token.entity_group === 'string'
        ? token.entity_group
        : typeof token.entity === 'string'
          ? token.entity
          : '';
    const type = normalizeNerLabel(rawLabel);
    if (!type) {
      continue;
    }

    if (typeof token.score !== 'number' || !Number.isFinite(token.score)) {
      continue;
    }

    const hasStart = token.start !== undefined && token.start !== null;
    const hasEnd = token.end !== undefined && token.end !== null;

    let start: number;
    let end: number;

    if (!hasStart && !hasEnd) {
      const candidate = typeof token.word === 'string' ? token.word.trim() : '';
      if (candidate.length === 0) {
        continue;
      }

      let idx = sourceText.indexOf(candidate, searchCursor);
      if (idx === -1) {
        const relativeIdx = sourceText
          .slice(searchCursor)
          .toLowerCase()
          .indexOf(candidate.toLowerCase());
        if (relativeIdx !== -1) {
          idx = searchCursor + relativeIdx;
        }
      }

      if (idx === -1 || idx + candidate.length > sourceText.length) {
        continue;
      }

      start = idx;
      end = idx + candidate.length;
      searchCursor = end;
    } else {
      if (
        typeof token.start !== 'number' ||
        typeof token.end !== 'number' ||
        !Number.isInteger(token.start) ||
        !Number.isInteger(token.end)
      ) {
        continue;
      }

      if (token.start < 0 || token.end <= token.start || token.end > sourceText.length) {
        continue;
      }

      start = token.start;
      end = token.end;
      searchCursor = Math.max(searchCursor, end);
    }

    const clampedScore = Math.min(1, Math.max(0, token.score));
    const sliced = sourceText.slice(start, end);
    const wordFallback = typeof token.word === 'string' ? token.word.trim() : '';
    const text = sliced.trim().length > 0 ? sliced : wordFallback;

    if (text.length === 0) {
      continue;
    }

    entities.push({
      type,
      text,
      start,
      end,
      score: clampedScore,
    });
  }

  return entities;
}

function resolveAllowRemoteModels(optionValue?: boolean): boolean {
  if (typeof optionValue === 'boolean') {
    return optionValue;
  }
  return process.env.NER_ALLOW_REMOTE_MODELS?.trim().toLowerCase() === 'true';
}

/**
 * Creates a lazy-loaded `@huggingface/transformers` token-classification pipeline.
 * The model initialization promise is cached across invocations.
 */
export function createDefaultNerPipeline(options: {
  modelId?: string;
  cacheDir?: string;
  allowRemoteModels?: boolean;
}): NerPipelineFn {
  const modelId =
    options.modelId?.trim() || process.env.NER_MODEL_ID?.trim() || DEFAULT_NER_MODEL_ID;
  const cacheDir = options.cacheDir?.trim() || process.env.NER_CACHE_DIR?.trim() || undefined;
  const allowRemoteModels = resolveAllowRemoteModels(options.allowRemoteModels);

  let pipelinePromise: Promise<
    (text: string, options?: { aggregation_strategy?: string }) => Promise<unknown>
  > | null = null;

  const getPipeline = async () => {
    if (!pipelinePromise) {
      pipelinePromise = (async () => {
        const transformers = await import('@huggingface/transformers');
        if (cacheDir) {
          transformers.env.cacheDir = cacheDir;
        }
        transformers.env.allowRemoteModels = allowRemoteModels;
        const instance = await transformers.pipeline('token-classification', modelId);
        return instance as unknown as (
          text: string,
          options?: { aggregation_strategy?: string },
        ) => Promise<unknown>;
      })();
    }
    return pipelinePromise;
  };

  return async (text: string): Promise<unknown> => {
    const runner = await getPipeline();
    return runner(text, { aggregation_strategy: 'simple' });
  };
}

/**
 * Creates a Tier-2 ONNX NER analyzer wrapping either an injected pipeline
 * function/factory or the default lazy `@huggingface/transformers` pipeline.
 */
export function createNerAnalyzer(options: NerAnalyzerOptions = {}): NerAnalyzer {
  const modelId =
    options.modelId?.trim() || process.env.NER_MODEL_ID?.trim() || DEFAULT_NER_MODEL_ID;
  const cacheDir = options.cacheDir?.trim() || process.env.NER_CACHE_DIR?.trim() || undefined;
  const allowRemoteModels = resolveAllowRemoteModels(options.allowRemoteModels);

  const pipelineFn: NerPipelineFn =
    options.pipeline ??
    (options.pipelineFactory
      ? options.pipelineFactory({ modelId, cacheDir, allowRemoteModels })
      : createDefaultNerPipeline({ modelId, cacheDir, allowRemoteModels }));

  return {
    modelId,
    async analyze(text: string): Promise<NerWorkerResponse> {
      const startTime = performance.now();
      const rawOutput = await pipelineFn(text);
      const entities = normalizeNerOutputs(rawOutput, text);
      const durationMs = Math.max(0, Math.round((performance.now() - startTime) * 100) / 100);

      return {
        entities,
        modelId,
        durationMs,
      };
    },
  };
}
