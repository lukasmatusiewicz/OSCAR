import type { DocumentChunk } from '@oscar/shared';

const MAX_CHUNK_TEXT_LENGTH = 20_000;
const MAX_CHUNK_ID_LENGTH = 120;
const MAX_DOC_TITLE_LENGTH = 200;

export interface PdfTextItemLike {
  str?: string;
  hasEOL?: boolean;
  transform?: number[];
}

export interface PdfOperatorListLike {
  fnArray: number[];
}

export interface PdfPageProxyLike {
  getTextContent: () => Promise<{ items: PdfTextItemLike[] }>;
  getOperatorList?: () => Promise<PdfOperatorListLike>;
}

export interface PdfDocumentProxyLike {
  numPages: number;
  getPage: (pageNumber: number) => Promise<PdfPageProxyLike>;
  destroy?: () => Promise<void> | void;
  cleanup?: () => Promise<void> | void;
}

export interface PdfLoadingTaskLike {
  promise: Promise<PdfDocumentProxyLike>;
  destroy?: () => Promise<void> | void;
}

export interface PdfJsModuleLike {
  GlobalWorkerOptions?: { workerSrc: string };
  OPS: {
    paintImageXObject: number;
    paintInlineImageXObject: number;
    paintImageMaskXObject: number;
  };
  getDocument: (src: { data: Uint8Array }) => PdfLoadingTaskLike;
}

export type PdfJsLoader = () => Promise<PdfJsModuleLike>;

export interface PdfParseOptions {
  docId: string;
  documentTitle: string;
  /** Optional injectable pdfjs-dist loader for deterministic unit testing. */
  loader?: PdfJsLoader;
}

function splitLongText(text: string, maxLen: number): string[] {
  if (text.length <= maxLen) return [text];
  const parts: string[] = [];
  for (let i = 0; i < text.length; i += maxLen) {
    const slice = text.slice(i, i + maxLen).trim();
    if (slice) parts.push(slice);
  }
  return parts;
}

function groupItemsIntoParagraphs(items: readonly PdfTextItemLike[]): string[] {
  const paragraphs: string[] = [];
  let currentParts: string[] = [];
  let lastY: number | null = null;
  let lastFontSize = 12;

  const flush = () => {
    const joined = currentParts.join(' ').replace(/\s+/g, ' ').trim();
    if (joined.length > 0) {
      paragraphs.push(joined);
    }
    currentParts = [];
  };

  for (const item of items) {
    const rawStr = typeof item.str === 'string' ? item.str : '';
    const trimmed = rawStr.trim();

    const y =
      Array.isArray(item.transform) && item.transform.length >= 6 ? item.transform[5] : null;
    const scaleY =
      Array.isArray(item.transform) && item.transform.length >= 4 ? Math.abs(item.transform[3]) : 0;
    const fontSize = scaleY > 0 ? scaleY : lastFontSize;

    if (lastY !== null && y !== null) {
      const gap = Math.abs(lastY - y);
      if (gap > fontSize * 1.8 && currentParts.length > 0) {
        flush();
      }
    }

    if (trimmed.length > 0) {
      currentParts.push(trimmed);
    }

    if (y !== null) {
      lastY = y;
      lastFontSize = fontSize;
    }

    if (item.hasEOL && currentParts.length > 0 && trimmed.length === 0) {
      flush();
    }
  }

  flush();
  return paragraphs;
}

async function detectPageImages(
  page: PdfPageProxyLike,
  ops: PdfJsModuleLike['OPS'],
): Promise<boolean> {
  if (typeof page.getOperatorList !== 'function') {
    return false;
  }
  try {
    const opList = await page.getOperatorList();
    return opList.fnArray.some(
      (fn) =>
        fn === ops.paintImageXObject ||
        fn === ops.paintInlineImageXObject ||
        fn === ops.paintImageMaskXObject,
    );
  } catch {
    return false;
  }
}

/**
 * Lazy client-side PDF parser using `pdfjs-dist` behind an injectable loader.
 * Groups page text items into paragraphs and detects embedded images per page.
 */
export class PdfParserService {
  private static async defaultLoader(): Promise<PdfJsModuleLike> {
    const pdfjs = (await import('pdfjs-dist')) as unknown as PdfJsModuleLike;
    if (pdfjs.GlobalWorkerOptions) {
      pdfjs.GlobalWorkerOptions.workerSrc = new URL(
        'pdfjs-dist/build/pdf.worker.min.mjs',
        import.meta.url,
      ).toString();
    }
    return pdfjs;
  }

  public static async parse(bytes: Uint8Array, options: PdfParseOptions): Promise<DocumentChunk[]> {
    const loader = options.loader ?? (() => this.defaultLoader());
    const pdfjs = await loader();
    const loadingTask = pdfjs.getDocument({ data: new Uint8Array(bytes) });
    let pdfDoc: PdfDocumentProxyLike | null = null;

    try {
      pdfDoc = await loadingTask.promise;
      const safeDocTitle =
        options.documentTitle.trim().slice(0, MAX_DOC_TITLE_LENGTH) || 'Untitled';
      const chunks: DocumentChunk[] = [];

      for (let pageNumber = 1; pageNumber <= pdfDoc.numPages; pageNumber++) {
        const page = await pdfDoc.getPage(pageNumber);
        const textContent = await page.getTextContent();
        const paragraphs = groupItemsIntoParagraphs(textContent.items);
        if (paragraphs.length === 0) {
          continue;
        }
        const hasImages = await detectPageImages(page, pdfjs.OPS);

        let paragraphIndex = 0;
        for (const paragraph of paragraphs) {
          for (const piece of splitLongText(paragraph, MAX_CHUNK_TEXT_LENGTH)) {
            const chunkId = `${options.docId}:pg${pageNumber}:p${paragraphIndex}`.slice(
              0,
              MAX_CHUNK_ID_LENGTH,
            );
            chunks.push({
              id: chunkId,
              docId: options.docId,
              documentTitle: safeDocTitle,
              pageNumber,
              paragraphIndex,
              text: piece,
              hasImages,
            });
            paragraphIndex += 1;
          }
        }
      }

      return chunks;
    } finally {
      if (pdfDoc) {
        if (typeof pdfDoc.cleanup === 'function') {
          await Promise.resolve(pdfDoc.cleanup()).catch(() => undefined);
        }
        if (typeof pdfDoc.destroy === 'function') {
          await Promise.resolve(pdfDoc.destroy()).catch(() => undefined);
        }
      } else if (typeof loadingTask.destroy === 'function') {
        await Promise.resolve(loadingTask.destroy()).catch(() => undefined);
      }
    }
  }
}
