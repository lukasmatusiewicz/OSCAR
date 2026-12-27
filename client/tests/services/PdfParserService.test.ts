import { describe, it, expect, vi } from 'vitest';
import { DocumentChunkSchema } from '@oscar/shared';
import { PdfParserService, type PdfJsLoader } from '../../src/services/PdfParserService';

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
});
