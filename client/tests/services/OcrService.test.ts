import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { OCR_DEFAULT_LANGUAGES } from '@oscar/shared';
import {
  recognizeImageLocally,
  type OcrProgress,
  type OcrWorkerLike,
} from '../../src/services/OcrService';
import { logger } from '../../src/utils/logger';

const mockTesseractCreateWorker = vi.fn();
vi.mock('tesseract.js', () => ({
  createWorker: (...args: unknown[]) => mockTesseractCreateWorker(...args),
}));

describe('OcrService', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    delete (window as unknown as { __oscarOcrMock?: unknown }).__oscarOcrMock;
    vi.restoreAllMocks();
  });

  it('recognizes image via mocked worker, forwards progress, terminates worker, and logs zero PII', async () => {
    const infoSpy = vi.spyOn(logger, 'info').mockImplementation(() => undefined);
    const terminate = vi.fn(async () => undefined);
    const recognize = vi.fn(async () => ({
      data: { text: '  Invoice for Alice Newman alice.newman@example.com  ' },
    }));

    const worker: OcrWorkerLike = { recognize, terminate };
    const progressEvents: OcrProgress[] = [];

    const createWorkerFn = vi.fn(async (_lang, _oem, opts) => {
      opts?.logger?.({ status: 'recognizing text', progress: 0.42 });
      return worker;
    });

    const imgFile = new File([new Uint8Array([1, 2, 3, 4])], 'receipt.png', { type: 'image/png' });
    const result = await recognizeImageLocally(imgFile, {
      language: 'deu',
      createWorkerFn,
      onProgress: (p) => progressEvents.push(p),
    });

    expect(createWorkerFn).toHaveBeenCalledWith('deu', 1, expect.objectContaining({ logger: expect.any(Function) }));
    expect(recognize).toHaveBeenCalledWith(imgFile);
    expect(terminate).toHaveBeenCalledTimes(1);
    expect(progressEvents).toEqual([{ status: 'recognizing text', progress: 0.42 }]);
    expect(result.text).toBe('Invoice for Alice Newman alice.newman@example.com');
    expect(result.language).toBe('deu');
    expect(result.characterCount).toBe(result.text.length);
    expect(result.durationMs).toBeGreaterThanOrEqual(0);

    expect(infoSpy).toHaveBeenCalledTimes(1);
    const loggedMeta = JSON.stringify(infoSpy.mock.calls[0]);
    expect(loggedMeta).not.toContain('Alice Newman');
    expect(loggedMeta).not.toContain('alice.newman@example.com');
    expect(loggedMeta).toContain('"status":"success"');
    expect(loggedMeta).toContain(`"characterCount":${result.characterCount}`);
  });

  it('always terminates worker even when recognize throws and logs zero-PII error', async () => {
    const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
    const terminate = vi.fn(async () => undefined);
    const recognize = vi.fn(async () => {
      throw new Error('WASM decode error');
    });

    const createWorkerFn = vi.fn(async () => ({ recognize, terminate }));
    const imgFile = new File([new Uint8Array([1, 2, 3])], 'broken.jpg', { type: 'image/jpeg' });

    await expect(recognizeImageLocally(imgFile, { createWorkerFn })).rejects.toThrow(
      'WASM decode error',
    );
    expect(terminate).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalledWith(
      'OcrService',
      'Local OCR failed',
      expect.objectContaining({
        language: OCR_DEFAULT_LANGUAGES,
        status: 'error',
      }),
    );
  });

  it('rejects empty files before creating a worker', async () => {
    const createWorkerFn = vi.fn();
    const emptyFile = new File([], 'empty.png', { type: 'image/png' });

    await expect(recognizeImageLocally(emptyFile, { createWorkerFn })).rejects.toThrow(
      /non-empty image file/i,
    );
    expect(createWorkerFn).not.toHaveBeenCalled();
  });

  it('supports recognizeFn dependency injection', async () => {
    const recognizeFn = vi.fn(async (_file, opts) => {
      opts.onProgress?.({ status: 'recognizing', progress: 0.75 });
      return 'Recognized Polish note: ąęćłńóśźż';
    });
    const imgFile = new File([new Uint8Array([9, 8, 7])], 'note.png', { type: 'image/png' });

    const progress: OcrProgress[] = [];
    const result = await recognizeImageLocally(imgFile, {
      recognizeFn,
      onProgress: (p) => progress.push(p),
    });

    expect(recognizeFn).toHaveBeenCalledTimes(1);
    expect(result.language).toBe(OCR_DEFAULT_LANGUAGES);
    expect(result.text).toBe('Recognized Polish note: ąęćłńóśźż');
    expect(progress).toEqual([{ status: 'recognizing', progress: 0.75 }]);
  });

  it('warns without failing if worker.terminate rejects', async () => {
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const worker: OcrWorkerLike = {
      recognize: async () => ({ data: { text: 'OK' } }),
      terminate: async () => {
        throw new Error('terminate boom');
      },
    };
    const imgFile = new File([new Uint8Array([1, 2])], 'ok.png', { type: 'image/png' });

    const result = await recognizeImageLocally(imgFile, {
      createWorkerFn: async () => worker,
    });

    expect(result.text).toBe('OK');
    expect(warnSpy).toHaveBeenCalledWith(
      'OcrService',
      'OCR worker termination failed',
      expect.objectContaining({ status: 'terminate_error' }),
    );
  });

  it('uses DEV window.__oscarOcrMock when present in development mode', async () => {
    (window as unknown as { __oscarOcrMock?: () => Promise<string> }).__oscarOcrMock = async () =>
      'Mocked OCR output';
    const imgFile = new File([new Uint8Array([5, 6])], 'scan.png', { type: 'image/png' });

    const result = await recognizeImageLocally(imgFile);
    expect(result.text).toBe('Mocked OCR output');
  });

  it('uses default tesseract.js createWorker wrapper and handles missing progress fields', async () => {
    const terminate = vi.fn(async () => undefined);
    const recognize = vi.fn(async () => ({ data: { text: 'Default worker text' } }));
    mockTesseractCreateWorker.mockImplementationOnce(
      async (_lang: string, _oem: number, opts?: { logger?: (m: { status?: string; progress?: number }) => void }) => {
        opts?.logger?.({ status: 'loading', progress: 0.5 });
        opts?.logger?.({});
        return { recognize, terminate };
      },
    );

    const progressEvents: OcrProgress[] = [];
    const imgFile = new File([new Uint8Array([1, 2, 3])], 'default.png', { type: 'image/png' });
    const result = await recognizeImageLocally(imgFile, {
      onProgress: (p) => progressEvents.push(p),
    });

    expect(mockTesseractCreateWorker).toHaveBeenCalledTimes(1);
    expect(result.text).toBe('Default worker text');
    expect(terminate).toHaveBeenCalledTimes(1);
    expect(progressEvents).toEqual([
      { status: 'loading', progress: 0.5 },
      { status: 'recognizing', progress: 0 },
    ]);
  });

  it('wraps non-Error rejections into an Error', async () => {
    const imgFile = new File([new Uint8Array([1, 2])], 'fail.png', { type: 'image/png' });
    await expect(
      recognizeImageLocally(imgFile, {
        recognizeFn: async () => {
          throw 'string failure';
        },
      }),
    ).rejects.toThrow('Local OCR processing failed.');
  });
});
