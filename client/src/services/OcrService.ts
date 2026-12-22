import { OCR_DEFAULT_LANGUAGES, OCR_SUPPORTED_LANGUAGES, type OcrLanguage } from '@oscar/shared';
import { logger } from '../utils/logger';

export interface OcrProgress {
  status: string;
  progress: number;
}

export interface OcrResult {
  text: string;
  language: OcrLanguage;
  durationMs: number;
  characterCount: number;
}

export interface OcrWorkerLike {
  recognize: (image: File | Blob | string) => Promise<{ data: { text: string } }>;
  terminate: () => Promise<unknown>;
}

export type OcrCreateWorkerFn = (
  language: OcrLanguage,
  oem?: number,
  options?: { logger?: (message: OcrProgress) => void },
) => Promise<OcrWorkerLike>;

export type OcrRecognizeFn = (
  file: File | Blob,
  options: { language: OcrLanguage; onProgress?: (progress: OcrProgress) => void },
) => Promise<string>;

export interface OcrServiceOptions {
  language?: OcrLanguage;
  onProgress?: (progress: OcrProgress) => void;
  createWorkerFn?: OcrCreateWorkerFn;
  recognizeFn?: OcrRecognizeFn;
}

type OscarOcrMockFn = (
  file: File | Blob,
  options: { language: OcrLanguage; onProgress?: (progress: OcrProgress) => void },
) => Promise<string> | string;

interface WindowWithOcrMock extends Window {
  __oscarOcrMock?: OscarOcrMockFn;
}

const DEFAULT_OEM_LSTM_ONLY = 1;

function resolveLanguage(language?: OcrLanguage): OcrLanguage {
  if (language && OCR_SUPPORTED_LANGUAGES.includes(language)) {
    return language;
  }
  return OCR_DEFAULT_LANGUAGES;
}

async function defaultCreateWorker(
  language: OcrLanguage,
  oem = DEFAULT_OEM_LSTM_ONLY,
  options?: { logger?: (message: OcrProgress) => void },
): Promise<OcrWorkerLike> {
  const tesseract = await import('tesseract.js');
  return (await tesseract.createWorker(language, oem, {
    logger: (msg: { status?: string; progress?: number }) => {
      if (options?.logger) {
        options.logger({
          status: typeof msg.status === 'string' ? msg.status : 'recognizing',
          progress: typeof msg.progress === 'number' ? msg.progress : 0,
        });
      }
    },
  })) as unknown as OcrWorkerLike;
}

/**
 * Runs local browser-only OCR on an image file using Tesseract.js.
 * Always terminates the OCR worker in a `finally` block (§7.3 Pillar 4).
 * Logs strictly zero-PII telemetry (language, durationMs, status, characterCount).
 */
export async function recognizeImageLocally(
  file: File | Blob,
  options: OcrServiceOptions = {},
): Promise<OcrResult> {
  if (!file || file.size <= 0) {
    throw new Error('Please select a valid, non-empty image file for OCR.');
  }

  const language = resolveLanguage(options.language);
  const startMs = Date.now();
  const { onProgress } = options;

  try {
    let rawText: string;

    if (options.recognizeFn) {
      rawText = await options.recognizeFn(file, { language, onProgress });
    } else if (
      import.meta.env.DEV &&
      typeof window !== 'undefined' &&
      typeof (window as WindowWithOcrMock).__oscarOcrMock === 'function'
    ) {
      const mockFn = (window as WindowWithOcrMock).__oscarOcrMock!;
      onProgress?.({ status: 'recognizing text', progress: 0.5 });
      rawText = await mockFn(file, { language, onProgress });
      onProgress?.({ status: 'done', progress: 1 });
    } else {
      const createWorkerFn = options.createWorkerFn ?? defaultCreateWorker;
      const worker = await createWorkerFn(language, DEFAULT_OEM_LSTM_ONLY, {
        logger: onProgress,
      });

      try {
        const response = await worker.recognize(file);
        rawText = response.data.text ?? '';
      } finally {
        try {
          await worker.terminate();
        } catch {
          logger.warn('OcrService', 'OCR worker termination failed', {
            language,
            status: 'terminate_error',
          });
        }
      }
    }

    const text = rawText.trim();
    const durationMs = Math.max(0, Date.now() - startMs);
    const result: OcrResult = {
      text,
      language,
      durationMs,
      characterCount: text.length,
    };

    logger.info('OcrService', 'Local OCR completed', {
      language,
      durationMs,
      status: 'success',
      characterCount: result.characterCount,
    });

    return result;
  } catch (err: unknown) {
    const durationMs = Math.max(0, Date.now() - startMs);
    logger.error('OcrService', 'Local OCR failed', {
      language,
      durationMs,
      status: 'error',
    });
    throw err instanceof Error ? err : new Error('Local OCR processing failed.');
  }
}
