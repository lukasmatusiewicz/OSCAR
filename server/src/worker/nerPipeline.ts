import {
  DEFAULT_NER_CONFIDENCE_THRESHOLD,
  NER_ENTITY_LABELS,
  type NerEntity,
  type NerEntityType,
  type NerWorkerResponse,
} from '@oscar/shared';
import { createGlinerRunner, DEFAULT_GLINER_MODEL_ID, type GlinerRunner } from './glinerRunner.js';

export const DEFAULT_NER_MODEL_ID = DEFAULT_GLINER_MODEL_ID;

export interface RawNerToken {
  spanText?: string;
  text?: string;
  label?: string;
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
  confidenceThreshold?: number;
  labels?: readonly string[];
  pipeline?: NerPipelineFn;
  pipelineFactory?: (options: {
    modelId: string;
    cacheDir?: string;
    allowRemoteModels: boolean;
    confidenceThreshold: number;
  }) => NerPipelineFn;
}

const LABEL_MAP: Record<string, NerEntityType> = {
  // Classic token-classification labels
  PER: 'PER',
  PERSON: 'PER',
  LOC: 'LOC',
  LOCATION: 'LOC',
  GPE: 'LOC',
  ORG: 'ORG',
  ORGANIZATION: 'ORG',
  MISC: 'MISC',
  // GLiNER multilingual zero-shot labels (uppercased for case-insensitive lookup)
  'STREET ADDRESS': 'ADDR',
  CITY: 'LOC',
  'POSTAL CODE': 'ADDR',
  'DATE OF BIRTH': 'DATE',
  DATE: 'DATE',
  'LICENSE PLATE': 'ID',
  'VEHICLE IDENTIFICATION NUMBER': 'ID',
  'INSURANCE NUMBER': 'ID',
  IBAN: 'ID',
  'PHONE NUMBER': 'CONTACT',
  'EMAIL ADDRESS': 'CONTACT',
};

/**
 * Resolves the NER confidence threshold from an explicit override or the
 * `NER_CONFIDENCE_THRESHOLD` environment variable.
 * Falls back to `DEFAULT_NER_CONFIDENCE_THRESHOLD` (`0.4`) when unset, non-numeric,
 * non-finite, or outside `[0, 1]`.
 */
export function resolveConfidenceThreshold(override?: number): number {
  if (typeof override === 'number') {
    if (Number.isFinite(override) && override >= 0 && override <= 1) {
      return override;
    }
    return DEFAULT_NER_CONFIDENCE_THRESHOLD;
  }

  const rawEnv = process.env.NER_CONFIDENCE_THRESHOLD?.trim();
  if (!rawEnv) {
    return DEFAULT_NER_CONFIDENCE_THRESHOLD;
  }

  const parsed = Number(rawEnv);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) {
    return DEFAULT_NER_CONFIDENCE_THRESHOLD;
  }

  return parsed;
}

/**
 * Normalizes a raw NER label (classic BIO/BIOES such as `B-PER` / `LOCATION`, or
 * GLiNER zero-shot labels such as `street address` / `iban`) into the canonical
 * OSCAR `NerEntityType`, or `null` if unsupported.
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
 * Converts raw GLiNER or token-classification pipeline outputs into validated
 * `NerEntity[]` entries. Invalid, incomplete, below-threshold, or out-of-bounds
 * spans are skipped defensively.
 */
export function normalizeNerOutputs(
  raw: unknown,
  sourceText: string,
  threshold?: number,
): NerEntity[] {
  if (!Array.isArray(raw)) {
    return [];
  }

  const hasThreshold =
    typeof threshold === 'number' && Number.isFinite(threshold) && threshold >= 0 && threshold <= 1;

  const entities: NerEntity[] = [];
  let searchCursor = 0;

  for (const item of raw) {
    if (!item || typeof item !== 'object') {
      continue;
    }

    const token = item as RawNerToken;
    const rawLabel =
      typeof token.label === 'string'
        ? token.label
        : typeof token.entity_group === 'string'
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

    const clampedScore = Math.min(1, Math.max(0, token.score));
    if (hasThreshold && clampedScore < threshold) {
      continue;
    }

    const hasStart = token.start !== undefined && token.start !== null;
    const hasEnd = token.end !== undefined && token.end !== null;
    const fallbackString =
      typeof token.spanText === 'string'
        ? token.spanText
        : typeof token.text === 'string'
          ? token.text
          : typeof token.word === 'string'
            ? token.word
            : '';

    let start: number;
    let end: number;

    if (!hasStart && !hasEnd) {
      const candidate = fallbackString.trim();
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

    const sliced = sourceText.slice(start, end);
    const trimmedFallback = fallbackString.trim();
    const text = sliced.trim().length > 0 ? sliced : trimmedFallback;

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
 * Creates a lazy-loaded GLiNER zero-shot ONNX NER pipeline using `createGlinerRunner`
 * (`onnxruntime-node` + `@huggingface/transformers` `AutoTokenizer`).
 * The runner initialization promise is cached across invocations.
 *
 * Honest operational limitations:
 * - Quantized ONNX weights (`onnx/model_quantized.onnx`) are large and add cold-start latency.
 * - Cloud Run deployments require tokenizer files alongside the ONNX model in `NER_CACHE_DIR`.
 * - If weights are not pre-baked into the container image, `NER_ALLOW_REMOTE_MODELS=true`
 *   must be set so the worker can fetch them on startup.
 */
export function createDefaultNerPipeline(options: {
  modelId?: string;
  cacheDir?: string;
  allowRemoteModels?: boolean;
  confidenceThreshold?: number;
  labels?: readonly string[];
}): NerPipelineFn {
  const modelId =
    options.modelId?.trim() || process.env.NER_MODEL_ID?.trim() || DEFAULT_NER_MODEL_ID;
  const cacheDir = options.cacheDir?.trim() || process.env.NER_CACHE_DIR?.trim() || undefined;
  const allowRemoteModels = resolveAllowRemoteModels(options.allowRemoteModels);
  const threshold = resolveConfidenceThreshold(options.confidenceThreshold);
  const labels = options.labels ?? NER_ENTITY_LABELS;

  let runnerPromise: Promise<GlinerRunner> | null = null;

  const getRunner = async (): Promise<GlinerRunner> => {
    if (!runnerPromise) {
      runnerPromise = Promise.resolve(
        createGlinerRunner({
          modelId,
          cacheDir,
          allowRemoteModels,
          threshold,
          labels,
        }),
      );
    }
    return runnerPromise;
  };

  return async (text: string): Promise<unknown> => {
    const runner = await getRunner();
    return runner.run(text, { threshold, labels });
  };
}

/**
 * Creates a Tier-2 ONNX NER analyzer wrapping either an injected pipeline
 * function/factory or the default lazy GLiNER runner pipeline.
 */
export function createNerAnalyzer(options: NerAnalyzerOptions = {}): NerAnalyzer {
  const modelId =
    options.modelId?.trim() || process.env.NER_MODEL_ID?.trim() || DEFAULT_NER_MODEL_ID;
  const cacheDir = options.cacheDir?.trim() || process.env.NER_CACHE_DIR?.trim() || undefined;
  const allowRemoteModels = resolveAllowRemoteModels(options.allowRemoteModels);
  const confidenceThreshold = resolveConfidenceThreshold(options.confidenceThreshold);

  const pipelineFn: NerPipelineFn =
    options.pipeline ??
    (options.pipelineFactory
      ? options.pipelineFactory({ modelId, cacheDir, allowRemoteModels, confidenceThreshold })
      : createDefaultNerPipeline({
          modelId,
          cacheDir,
          allowRemoteModels,
          confidenceThreshold,
          labels: options.labels,
        }));

  return {
    modelId,
    async analyze(text: string): Promise<NerWorkerResponse> {
      const startTime = performance.now();
      const rawOutput = await pipelineFn(text);
      const entities = normalizeNerOutputs(rawOutput, text, confidenceThreshold);
      const durationMs = Math.max(0, Math.round((performance.now() - startTime) * 100) / 100);

      return {
        entities,
        modelId,
        durationMs,
      };
    },
  };
}
