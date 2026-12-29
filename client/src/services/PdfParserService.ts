import { VISION_MAX_IMAGE_BYTES, type DocumentChunk } from '@oscar/shared';

export const MAX_PDF_PAGES = 500;
export const MAX_PDF_CANVAS_DIMENSION = 4_096;
const MAX_CHUNK_TEXT_LENGTH = 20_000;
const MAX_CHUNK_ID_LENGTH = 120;
const MAX_DOC_TITLE_LENGTH = 200;
const DEFAULT_RENDER_INITIAL_SCALE = 1.5;
const JPEG_FALLBACK_QUALITY = 0.82;
const PNG_SCALES = [1, 0.75, 0.5];
const JPEG_SCALES = [1, 0.75, 0.5, 0.35];

export interface PdfViewportLike {
  width: number;
  height: number;
}

export interface PdfRenderTaskLike {
  promise: Promise<void>;
}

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
  getViewport?: (params: { scale: number }) => PdfViewportLike;
  render?: (params: {
    canvasContext: CanvasRenderingContext2D;
    viewport: PdfViewportLike;
  }) => PdfRenderTaskLike;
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
  getDocument: (src: { data: Uint8Array; isEvalSupported: boolean }) => PdfLoadingTaskLike;
}

export type PdfJsLoader = () => Promise<PdfJsModuleLike>;

export interface PdfParseOptions {
  docId: string;
  documentTitle: string;
  /** Optional injectable pdfjs-dist loader for deterministic unit testing. */
  loader?: PdfJsLoader;
  /** Override maximum allowed PDF page count (defaults to MAX_PDF_PAGES = 500). */
  maxPages?: number;
}

export interface PdfRenderPageOptions {
  /** Optional injectable pdfjs-dist loader for deterministic unit testing. */
  loader?: PdfJsLoader;
  /** Maximum allowed decoded image bytes (defaults to VISION_MAX_IMAGE_BYTES = 2 MB). */
  maxDecodedBytes?: number;
  /** Initial viewport scale factor (defaults to 1.5). */
  initialScale?: number;
  /** Override maximum canvas width/height in pixels (defaults to MAX_PDF_CANVAS_DIMENSION = 4,096). */
  maxCanvasDimension?: number;
  /** Optional canvas factory for deterministic unit testing. */
  createCanvas?: (w: number, h: number) => HTMLCanvasElement;
}

function getDecodedBase64Bytes(base64: string): number {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.floor((base64.length * 3) / 4) - padding;
}

function stripDataUrlPrefix(dataUrl: string, mimeType: 'image/png' | 'image/jpeg'): string {
  const prefix = `data:${mimeType};base64,`;
  if (dataUrl.startsWith(prefix)) {
    return dataUrl.slice(prefix.length);
  }
  const commaIdx = dataUrl.indexOf(',');
  return commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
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
    const maxPages = options.maxPages ?? MAX_PDF_PAGES;
    const loader = options.loader ?? (() => this.defaultLoader());
    const pdfjs = await loader();
    const loadingTask = pdfjs.getDocument({
      data: new Uint8Array(bytes),
      isEvalSupported: false,
    });
    let pdfDoc: PdfDocumentProxyLike | null = null;

    try {
      pdfDoc = await loadingTask.promise;
      if (pdfDoc.numPages > maxPages) {
        throw new Error(
          `PDF exceeds maximum allowed page count (${pdfDoc.numPages} > ${maxPages}).`,
        );
      }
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

  /**
   * Renders strictly a single requested PDF page to an in-RAM canvas and exports
   * base64-encoded PNG (with scale-down and JPEG 0.82 fallback if decoded bytes
   * exceed `maxDecodedBytes`). Destroys/cleans up the PDF document in `finally`.
   */
  public static async renderPageToPngBase64(
    bytes: Uint8Array,
    pageNumber: number,
    options: PdfRenderPageOptions = {},
  ): Promise<{ imageBase64: string; imageMimeType: 'image/png' | 'image/jpeg' }> {
    if (!Number.isInteger(pageNumber) || pageNumber < 1) {
      throw new Error(`Invalid page number: ${pageNumber}. Must be a positive integer.`);
    }

    const maxDecodedBytes = options.maxDecodedBytes ?? VISION_MAX_IMAGE_BYTES;
    const initialScale = options.initialScale ?? DEFAULT_RENDER_INITIAL_SCALE;
    const maxCanvasDimension = options.maxCanvasDimension ?? MAX_PDF_CANVAS_DIMENSION;
    const createCanvas =
      options.createCanvas ??
      ((w: number, h: number): HTMLCanvasElement => {
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        return canvas;
      });

    const loader = options.loader ?? (() => this.defaultLoader());
    const pdfjs = await loader();
    const loadingTask = pdfjs.getDocument({
      data: new Uint8Array(bytes),
      isEvalSupported: false,
    });
    let pdfDoc: PdfDocumentProxyLike | null = null;

    try {
      pdfDoc = await loadingTask.promise;
      if (pdfDoc.numPages > MAX_PDF_PAGES) {
        throw new Error(
          `PDF exceeds maximum allowed page count (${pdfDoc.numPages} > ${MAX_PDF_PAGES}).`,
        );
      }
      if (pageNumber > pdfDoc.numPages) {
        throw new Error(
          `Page ${pageNumber} is out of bounds (document has ${pdfDoc.numPages} pages).`,
        );
      }

      const page = await pdfDoc.getPage(pageNumber);
      if (typeof page.getViewport !== 'function' || typeof page.render !== 'function') {
        throw new Error('PDF page rendering API is unavailable.');
      }

      const renderVariant = async (
        scale: number,
        mimeType: 'image/png' | 'image/jpeg',
      ): Promise<{
        imageBase64: string;
        imageMimeType: 'image/png' | 'image/jpeg';
        decodedBytes: number;
      }> => {
        const rawViewport = page.getViewport!({ scale });
        if (
          !Number.isFinite(rawViewport.width) ||
          !Number.isFinite(rawViewport.height) ||
          rawViewport.width <= 0 ||
          rawViewport.height <= 0
        ) {
          throw new Error('Invalid PDF page viewport dimensions.');
        }
        const longestEdge = Math.max(rawViewport.width, rawViewport.height);
        const clampFactor = longestEdge > maxCanvasDimension ? maxCanvasDimension / longestEdge : 1;
        const viewport =
          clampFactor < 1 ? page.getViewport!({ scale: scale * clampFactor }) : rawViewport;
        const width = Math.min(maxCanvasDimension, Math.max(1, Math.round(viewport.width)));
        const height = Math.min(maxCanvasDimension, Math.max(1, Math.round(viewport.height)));
        const canvas = createCanvas(width, height);
        canvas.width = width;
        canvas.height = height;

        const ctx = canvas.getContext('2d');
        if (!ctx) {
          throw new Error('Canvas 2D context is unavailable for PDF rendering.');
        }

        await page.render!({ canvasContext: ctx, viewport }).promise;
        const dataUrl =
          mimeType === 'image/jpeg'
            ? canvas.toDataURL('image/jpeg', JPEG_FALLBACK_QUALITY)
            : canvas.toDataURL('image/png');
        const imageBase64 = stripDataUrlPrefix(dataUrl, mimeType);
        const decodedBytes = getDecodedBase64Bytes(imageBase64);

        return { imageBase64, imageMimeType: mimeType, decodedBytes };
      };

      for (const factor of PNG_SCALES) {
        const candidate = await renderVariant(initialScale * factor, 'image/png');
        if (candidate.decodedBytes <= maxDecodedBytes) {
          return {
            imageBase64: candidate.imageBase64,
            imageMimeType: candidate.imageMimeType,
          };
        }
      }

      for (const factor of JPEG_SCALES) {
        const candidate = await renderVariant(initialScale * factor, 'image/jpeg');
        if (candidate.decodedBytes <= maxDecodedBytes) {
          return {
            imageBase64: candidate.imageBase64,
            imageMimeType: candidate.imageMimeType,
          };
        }
      }

      throw new Error(
        `Rendered page ${pageNumber} exceeds maximum allowed image size (${maxDecodedBytes} bytes).`,
      );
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
