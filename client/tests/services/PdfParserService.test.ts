import { describe, it, expect, vi } from 'vitest';
import { DocumentChunkSchema } from '@oscar/shared';
import {
  MAX_PDF_CANVAS_DIMENSION,
  MAX_PDF_PAGES,
  PdfParserService,
  type PdfJsLoader,
} from '../../src/services/PdfParserService';

const DOC_ID = 'doc_1234567890abcdef';

const OPS = {
  paintImageXObject: 85,
  paintInlineImageXObject: 86,
  paintImageMaskXObject: 87,
};

describe('PdfParserService', () => {
  it('extracts multi-page paragraphs, detects images, and destroys document cleanly', async () => {
    const cleanup = vi.fn().mockResolvedValue(undefined);
    const destroy = vi.fn().mockResolvedValue(undefined);

    const loader: PdfJsLoader = async () => ({
      OPS,
      getDocument: () => ({
        promise: Promise.resolve({
          numPages: 3,
          cleanup,
          destroy,
          getPage: async (pageNumber: number) => {
            if (pageNumber === 1) {
              return {
                getTextContent: async () => ({
                  items: [
                    { str: 'First', transform: [1, 0, 0, 12, 50, 700] },
                    { str: 'paragraph line.', transform: [1, 0, 0, 12, 90, 700] },
                    { str: 'Second paragraph.', transform: [1, 0, 0, 12, 50, 640] },
                  ],
                }),
                getOperatorList: async () => ({ fnArray: [1, 2, 3] }),
              };
            }
            if (pageNumber === 2) {
              return {
                getTextContent: async () => ({
                  items: [{ str: '   ' }],
                }),
                getOperatorList: async () => ({ fnArray: [] }),
              };
            }
            return {
              getTextContent: async () => ({
                items: [{ str: 'Diagram page caption.', transform: [1, 0, 0, 12, 50, 500] }],
              }),
              getOperatorList: async () => ({ fnArray: [OPS.paintImageXObject] }),
            };
          },
        }),
      }),
    });

    const chunks = await PdfParserService.parse(new Uint8Array([0x25, 0x50, 0x44, 0x46]), {
      docId: DOC_ID,
      documentTitle: 'Annual Report',
      loader,
    });

    expect(chunks).toHaveLength(3);
    for (const chunk of chunks) {
      expect(() => DocumentChunkSchema.parse(chunk)).not.toThrow();
      expect(chunk.docId).toBe(DOC_ID);
      expect(chunk.documentTitle).toBe('Annual Report');
    }

    expect(chunks[0].pageNumber).toBe(1);
    expect(chunks[0].paragraphIndex).toBe(0);
    expect(chunks[0].text).toBe('First paragraph line.');
    expect(chunks[0].hasImages).toBe(false);

    expect(chunks[1].pageNumber).toBe(1);
    expect(chunks[1].paragraphIndex).toBe(1);
    expect(chunks[1].text).toBe('Second paragraph.');

    expect(chunks[2].pageNumber).toBe(3);
    expect(chunks[2].hasImages).toBe(true);

    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('falls back to hasImages: false when getOperatorList fails or is absent', async () => {
    const destroy = vi.fn().mockResolvedValue(undefined);
    const loader: PdfJsLoader = async () => ({
      OPS,
      getDocument: () => ({
        promise: Promise.resolve({
          numPages: 2,
          destroy,
          getPage: async (pageNumber: number) => {
            if (pageNumber === 1) {
              return {
                getTextContent: async () => ({
                  items: [{ str: 'Operator list throws.', transform: [1, 0, 0, 12, 0, 700] }],
                }),
                getOperatorList: async () => {
                  throw new Error('Operator list unavailable');
                },
              };
            }
            return {
              getTextContent: async () => ({
                items: [{ str: 'No operator list method.', transform: [1, 0, 0, 12, 0, 700] }],
              }),
            };
          },
        }),
      }),
    });

    const chunks = await PdfParserService.parse(new Uint8Array([1, 2, 3]), {
      docId: DOC_ID,
      documentTitle: 'Fallback Test',
      loader,
    });

    expect(chunks).toHaveLength(2);
    expect(chunks[0].hasImages).toBe(false);
    expect(chunks[1].hasImages).toBe(false);
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('still cleans up document when getPage rejects', async () => {
    const destroy = vi.fn().mockResolvedValue(undefined);
    const loader: PdfJsLoader = async () => ({
      OPS,
      getDocument: () => ({
        promise: Promise.resolve({
          numPages: 1,
          destroy,
          getPage: async () => {
            throw new Error('Corrupt PDF page');
          },
        }),
      }),
    });

    await expect(
      PdfParserService.parse(new Uint8Array([1]), {
        docId: DOC_ID,
        documentTitle: 'Corrupt',
        loader,
      }),
    ).rejects.toThrow('Corrupt PDF page');
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('destroys loadingTask if promise rejects before doc is resolved', async () => {
    const taskDestroy = vi.fn().mockResolvedValue(undefined);
    const loader: PdfJsLoader = async () => ({
      OPS,
      getDocument: () => ({
        promise: Promise.reject(new Error('Password required')),
        destroy: taskDestroy,
      }),
    });

    await expect(
      PdfParserService.parse(new Uint8Array([1]), {
        docId: DOC_ID,
        documentTitle: 'Locked',
        loader,
      }),
    ).rejects.toThrow('Password required');
    expect(taskDestroy).toHaveBeenCalledTimes(1);
  });

  it('handles inline/mask images, hasEOL breaks, and splits long paragraphs', async () => {
    const longParagraph = 'Word '.repeat(4500);
    const cleanup = vi.fn().mockRejectedValue(new Error('cleanup error ignored'));
    const destroy = vi.fn().mockResolvedValue(undefined);

    const loader: PdfJsLoader = async () => ({
      OPS,
      getDocument: () => ({
        promise: Promise.resolve({
          numPages: 2,
          cleanup,
          destroy,
          getPage: async (pageNumber: number) => {
            if (pageNumber === 1) {
              return {
                getTextContent: async () => ({
                  items: [
                    { str: 'Line A', hasEOL: false },
                    { str: '', hasEOL: true },
                    { str: longParagraph, hasEOL: true },
                  ],
                }),
                getOperatorList: async () => ({ fnArray: [OPS.paintInlineImageXObject] }),
              };
            }
            return {
              getTextContent: async () => ({
                items: [{ str: 'Mask image page' }],
              }),
              getOperatorList: async () => ({ fnArray: [OPS.paintImageMaskXObject] }),
            };
          },
        }),
      }),
    });

    const chunks = await PdfParserService.parse(new Uint8Array([1, 2]), {
      docId: DOC_ID,
      documentTitle: '   ',
      loader,
    });

    expect(chunks.length).toBeGreaterThanOrEqual(4);
    expect(chunks[0].documentTitle).toBe('Untitled');
    expect(chunks[0].text).toBe('Line A');
    expect(chunks[0].hasImages).toBe(true);
    expect(chunks[chunks.length - 1].hasImages).toBe(true);
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('configures GlobalWorkerOptions.workerSrc when using the default lazy pdfjs-dist loader', async () => {
    vi.doMock('pdfjs-dist', () => ({
      GlobalWorkerOptions: { workerSrc: '' },
      OPS,
      getDocument: () => ({
        promise: Promise.resolve({
          numPages: 1,
          getPage: async () => ({
            getTextContent: async () => ({
              items: [{ str: 'Default loader page', transform: [1, 0, 0, 12, 0, 700] }],
            }),
            getOperatorList: async () => ({ fnArray: [] }),
          }),
          destroy: vi.fn().mockResolvedValue(undefined),
        }),
      }),
    }));

    const chunks = await PdfParserService.parse(new Uint8Array([0x25, 0x50, 0x44, 0x46]), {
      docId: DOC_ID,
      documentTitle: 'Default Loader',
    });

    expect(chunks).toHaveLength(1);
    expect(chunks[0].text).toBe('Default loader page');
    vi.doUnmock('pdfjs-dist');
  });

  describe('renderPageToPngBase64', () => {
    function createMockCanvas(toDataURL: (type?: string, quality?: number) => string) {
      const ctx = { fillRect: vi.fn() } as unknown as CanvasRenderingContext2D;
      const canvas = {
        width: 0,
        height: 0,
        getContext: vi.fn().mockReturnValue(ctx),
        toDataURL: vi.fn(toDataURL),
      } as unknown as HTMLCanvasElement;
      return canvas;
    }

    it('renders the requested single page to PNG base64 and cleans up in finally', async () => {
      const cleanup = vi.fn().mockResolvedValue(undefined);
      const destroy = vi.fn().mockResolvedValue(undefined);
      const getPage = vi.fn().mockResolvedValue({
        getTextContent: async () => ({ items: [] }),
        getViewport: ({ scale }: { scale: number }) => ({
          width: 200 * scale,
          height: 300 * scale,
        }),
        render: () => ({ promise: Promise.resolve() }),
      });

      const canvas = createMockCanvas(() => 'data:image/png;base64,QUJDRA==');
      const loader: PdfJsLoader = async () => ({
        OPS,
        getDocument: () => ({
          promise: Promise.resolve({ numPages: 5, getPage, cleanup, destroy }),
        }),
      });

      const result = await PdfParserService.renderPageToPngBase64(new Uint8Array([1, 2, 3]), 3, {
        loader,
        createCanvas: () => canvas,
      });

      expect(result).toEqual({
        imageBase64: 'QUJDRA==',
        imageMimeType: 'image/png',
      });
      expect(getPage).toHaveBeenCalledTimes(1);
      expect(getPage).toHaveBeenCalledWith(3);
      expect(cleanup).toHaveBeenCalledTimes(1);
      expect(destroy).toHaveBeenCalledTimes(1);
    });

    it('passes isEvalSupported: false to getDocument and enforces page count and canvas dimension caps', async () => {
      const getDocumentParse = vi.fn(() => ({
        promise: Promise.resolve({
          numPages: MAX_PDF_PAGES + 1,
          destroy: vi.fn().mockResolvedValue(undefined),
          getPage: async () => ({ getTextContent: async () => ({ items: [] }) }),
        }),
      }));

      await expect(
        PdfParserService.parse(new Uint8Array([1, 2, 3]), {
          docId: DOC_ID,
          documentTitle: 'Too Many Pages',
          loader: async () => ({ OPS, getDocument: getDocumentParse }),
        }),
      ).rejects.toThrow(/maximum allowed page count/i);

      expect(getDocumentParse).toHaveBeenCalledWith(
        expect.objectContaining({ isEvalSupported: false }),
      );

      // Enforces custom maxPages override in parse
      await expect(
        PdfParserService.parse(new Uint8Array([1]), {
          docId: DOC_ID,
          documentTitle: 'Custom Page Cap',
          maxPages: 2,
          loader: async () => ({
            OPS,
            getDocument: () => ({
              promise: Promise.resolve({
                numPages: 3,
                destroy: vi.fn().mockResolvedValue(undefined),
                getPage: async () => ({ getTextContent: async () => ({ items: [] }) }),
              }),
            }),
          }),
        }),
      ).rejects.toThrow(/3 > 2/);

      // Enforces MAX_PDF_PAGES and isEvalSupported: false in renderPageToPngBase64
      const getDocumentRenderTooMany = vi.fn(() => ({
        promise: Promise.resolve({
          numPages: MAX_PDF_PAGES + 1,
          destroy: vi.fn().mockResolvedValue(undefined),
          getPage: async () => ({ getTextContent: async () => ({ items: [] }) }),
        }),
      }));
      await expect(
        PdfParserService.renderPageToPngBase64(new Uint8Array([1]), 1, {
          loader: async () => ({ OPS, getDocument: getDocumentRenderTooMany }),
        }),
      ).rejects.toThrow(/maximum allowed page count/i);
      expect(getDocumentRenderTooMany).toHaveBeenCalledWith(
        expect.objectContaining({ isEvalSupported: false }),
      );

      // Proportionally clamps oversized canvas dimensions to MAX_PDF_CANVAS_DIMENSION
      const capturedSizes: Array<{ w: number; h: number }> = [];
      const canvas = createMockCanvas(() => 'data:image/png;base64,QUJDRA==');
      const getDocumentOversized = vi.fn(() => ({
        promise: Promise.resolve({
          numPages: 1,
          destroy: vi.fn().mockResolvedValue(undefined),
          getPage: async () => ({
            getTextContent: async () => ({ items: [] }),
            getViewport: ({ scale }: { scale: number }) => ({
              width: 10_000 * scale,
              height: 5_000 * scale,
            }),
            render: () => ({ promise: Promise.resolve() }),
          }),
        }),
      }));

      await PdfParserService.renderPageToPngBase64(new Uint8Array([1]), 1, {
        loader: async () => ({ OPS, getDocument: getDocumentOversized }),
        initialScale: 1,
        maxCanvasDimension: 2_000,
        createCanvas: (w, h) => {
          capturedSizes.push({ w, h });
          return canvas;
        },
      });

      expect(MAX_PDF_CANVAS_DIMENSION).toBe(4_096);
      expect(capturedSizes[0]).toEqual({ w: 2_000, h: 1_000 });
      expect(getDocumentOversized).toHaveBeenCalledWith(
        expect.objectContaining({ isEvalSupported: false }),
      );

      // Rejects invalid (non-finite / non-positive) viewport dimensions
      await expect(
        PdfParserService.renderPageToPngBase64(new Uint8Array([1]), 1, {
          loader: async () => ({
            OPS,
            getDocument: () => ({
              promise: Promise.resolve({
                numPages: 1,
                destroy: vi.fn().mockResolvedValue(undefined),
                getPage: async () => ({
                  getTextContent: async () => ({ items: [] }),
                  getViewport: () => ({ width: Number.NaN, height: 100 }),
                  render: () => ({ promise: Promise.resolve() }),
                }),
              }),
            }),
          }),
        }),
      ).rejects.toThrow(/Invalid PDF page viewport dimensions/i);
    });

    it('scales down and falls back to JPEG (0.82) when PNG exceeds maxDecodedBytes', async () => {
      const destroy = vi.fn().mockResolvedValue(undefined);
      const largeBase64 = 'A'.repeat(200);
      const smallJpegBase64 = 'QUJDRA==';
      const toDataURL = vi.fn((mime?: string) => {
        if (mime === 'image/jpeg') {
          return `data:image/jpeg;base64,${smallJpegBase64}`;
        }
        return `data:image/png;base64,${largeBase64}`;
      });
      const canvas = createMockCanvas(toDataURL);

      const loader: PdfJsLoader = async () => ({
        OPS,
        getDocument: () => ({
          promise: Promise.resolve({
            numPages: 1,
            destroy,
            getPage: async () => ({
              getTextContent: async () => ({ items: [] }),
              getViewport: ({ scale }: { scale: number }) => ({
                width: 100 * scale,
                height: 100 * scale,
              }),
              render: () => ({ promise: Promise.resolve() }),
            }),
          }),
        }),
      });

      const result = await PdfParserService.renderPageToPngBase64(new Uint8Array([1]), 1, {
        loader,
        maxDecodedBytes: 32,
        createCanvas: () => canvas,
      });

      expect(result).toEqual({
        imageBase64: smallJpegBase64,
        imageMimeType: 'image/jpeg',
      });
      expect(toDataURL).toHaveBeenCalledWith('image/jpeg', 0.82);
      expect(destroy).toHaveBeenCalledTimes(1);
    });

    it('throws when rendered page still exceeds maxDecodedBytes after JPEG fallbacks', async () => {
      const destroy = vi.fn().mockResolvedValue(undefined);
      const largeBase64 = 'A'.repeat(200);
      const canvas = createMockCanvas((mime) => `data:${mime};base64,${largeBase64}`);

      const loader: PdfJsLoader = async () => ({
        OPS,
        getDocument: () => ({
          promise: Promise.resolve({
            numPages: 1,
            destroy,
            getPage: async () => ({
              getTextContent: async () => ({ items: [] }),
              getViewport: ({ scale }: { scale: number }) => ({
                width: 100 * scale,
                height: 100 * scale,
              }),
              render: () => ({ promise: Promise.resolve() }),
            }),
          }),
        }),
      });

      await expect(
        PdfParserService.renderPageToPngBase64(new Uint8Array([1]), 1, {
          loader,
          maxDecodedBytes: 16,
          createCanvas: () => canvas,
        }),
      ).rejects.toThrow(/exceeds maximum allowed image size/i);
      expect(destroy).toHaveBeenCalledTimes(1);
    });

    it('rejects invalid page numbers and out-of-bounds pages', async () => {
      const destroy = vi.fn().mockResolvedValue(undefined);
      const loader: PdfJsLoader = async () => ({
        OPS,
        getDocument: () => ({
          promise: Promise.resolve({
            numPages: 2,
            destroy,
            getPage: async () => ({
              getTextContent: async () => ({ items: [] }),
            }),
          }),
        }),
      });

      await expect(
        PdfParserService.renderPageToPngBase64(new Uint8Array([1]), 0, { loader }),
      ).rejects.toThrow(/Invalid page number/i);

      await expect(
        PdfParserService.renderPageToPngBase64(new Uint8Array([1]), 1.5, { loader }),
      ).rejects.toThrow(/Invalid page number/i);

      await expect(
        PdfParserService.renderPageToPngBase64(new Uint8Array([1]), 5, { loader }),
      ).rejects.toThrow(/out of bounds/i);
      expect(destroy).toHaveBeenCalledTimes(1);
    });

    it('throws cleanly when canvas 2D context is unavailable or render API missing', async () => {
      const destroy = vi.fn().mockResolvedValue(undefined);
      const nullCtxCanvas = {
        width: 0,
        height: 0,
        getContext: vi.fn().mockReturnValue(null),
      } as unknown as HTMLCanvasElement;

      const loaderNoCtx: PdfJsLoader = async () => ({
        OPS,
        getDocument: () => ({
          promise: Promise.resolve({
            numPages: 1,
            destroy,
            getPage: async () => ({
              getTextContent: async () => ({ items: [] }),
              getViewport: () => ({ width: 100, height: 100 }),
              render: () => ({ promise: Promise.resolve() }),
            }),
          }),
        }),
      });

      await expect(
        PdfParserService.renderPageToPngBase64(new Uint8Array([1]), 1, {
          loader: loaderNoCtx,
          createCanvas: () => nullCtxCanvas,
        }),
      ).rejects.toThrow(/Canvas 2D context is unavailable/i);
      expect(destroy).toHaveBeenCalledTimes(1);

      const taskDestroy = vi.fn().mockResolvedValue(undefined);
      const loaderReject: PdfJsLoader = async () => ({
        OPS,
        getDocument: () => ({
          promise: Promise.reject(new Error('Load failed')),
          destroy: taskDestroy,
        }),
      });

      await expect(
        PdfParserService.renderPageToPngBase64(new Uint8Array([1]), 1, { loader: loaderReject }),
      ).rejects.toThrow('Load failed');
      expect(taskDestroy).toHaveBeenCalledTimes(1);

      const loaderNoRender: PdfJsLoader = async () => ({
        OPS,
        getDocument: () => ({
          promise: Promise.resolve({
            numPages: 1,
            getPage: async () => ({
              getTextContent: async () => ({ items: [] }),
            }),
          }),
        }),
      });

      await expect(
        PdfParserService.renderPageToPngBase64(new Uint8Array([1]), 1, { loader: loaderNoRender }),
      ).rejects.toThrow(/rendering API is unavailable/i);
    });
  });
});
