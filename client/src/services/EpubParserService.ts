import type { DocumentChunk } from '@oscar/shared';

export const MAX_EPUB_ENTRY_BYTES = 10 * 1024 * 1024; // 10 MB per entry
export const MAX_EPUB_TOTAL_BYTES = 50 * 1024 * 1024; // 50 MB total decompressed
export const MAX_EPUB_COMPRESSED_BYTES = 25 * 1024 * 1024; // 25 MB total compressed archive
export const MAX_EPUB_ENTRY_COUNT = 2_000; // Maximum ZIP archive entries
const MAX_CHUNK_TEXT_LENGTH = 20_000;
const MAX_CHUNK_ID_LENGTH = 120;
const MAX_CHAPTER_TITLE_LENGTH = 300;
const MAX_DOC_TITLE_LENGTH = 200;

export interface EpubArchiveFileInfo {
  name: string;
  size: number;
  originalSize: number;
}

export type EpubUnzipFn = (
  data: Uint8Array,
  opts?: { filter?: (file: EpubArchiveFileInfo) => boolean },
) => Record<string, Uint8Array>;

export interface EpubParseOptions {
  docId: string;
  documentTitle: string;
  /** Optional injectable unzip implementation for deterministic unit testing. */
  unzipFn?: EpubUnzipFn;
  /** Override per-entry decompressed byte cap (defaults to 10 MB). */
  maxEntryBytes?: number;
  /** Override total decompressed byte cap (defaults to 50 MB). */
  maxTotalBytes?: number;
  /** Override total compressed archive byte cap (defaults to 25 MB). */
  maxCompressedBytes?: number;
  /** Override maximum ZIP entry count cap (defaults to 2,000). */
  maxEntryCount?: number;
}

export class EpubSecurityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EpubSecurityError';
  }
}

export class EpubParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EpubParseError';
  }
}

/**
 * Validates an EPUB archive path against traversal segments (`..`), leading slashes,
 * and Windows drive prefixes (e.g. `C:`).
 */
export function validateArchivePath(entryPath: string): string {
  const normalized = entryPath.replace(/\\/g, '/');
  if (normalized.startsWith('/')) {
    throw new EpubSecurityError(`Rejected absolute EPUB archive path: "${entryPath}"`);
  }
  if (/^[a-zA-Z]:/.test(normalized)) {
    throw new EpubSecurityError(`Rejected drive-prefixed EPUB archive path: "${entryPath}"`);
  }
  const segments = normalized.split('/');
  for (const seg of segments) {
    if (seg === '..') {
      throw new EpubSecurityError(`Rejected path traversal segment in EPUB: "${entryPath}"`);
    }
  }
  return normalized;
}

function resolveRelativePath(baseDir: string, href: string): string {
  const cleanHref = decodeURIComponent(href.split('#')[0] ?? '').replace(/\\/g, '/');
  if (!cleanHref) return '';
  if (cleanHref.startsWith('/')) {
    throw new EpubSecurityError(`Rejected absolute OPF href: "${href}"`);
  }
  const combined = baseDir ? `${baseDir}/${cleanHref}` : cleanHref;
  const resolved: string[] = [];
  for (const segment of combined.split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') {
      if (resolved.length === 0) {
        throw new EpubSecurityError(`Rejected OPF path escaping archive root: "${href}"`);
      }
      resolved.pop();
    } else {
      resolved.push(segment);
    }
  }
  return resolved.join('/');
}

function getDirName(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx === -1 ? '' : path.slice(0, idx);
}

function normalizeText(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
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

function parseXmlDocument(xml: string, mimeType: DOMParserSupportedType): Document | null {
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(xml, mimeType);
    if (doc.querySelector('parsererror')) {
      return null;
    }
    return doc;
  } catch {
    return null;
  }
}

function parseNavTocTitles(navXml: string, navPath: string, tocMap: Map<string, string>): void {
  const doc =
    parseXmlDocument(navXml, 'application/xhtml+xml') ?? parseXmlDocument(navXml, 'text/html');
  if (!doc) return;
  const navDir = getDirName(navPath);
  const links = doc.querySelectorAll('nav a[href]');
  for (const link of Array.from(links)) {
    const href = link.getAttribute('href');
    const title = normalizeText(link.textContent ?? '');
    if (!href || !title) continue;
    try {
      const target = resolveRelativePath(navDir, href);
      if (target && !tocMap.has(target)) {
        tocMap.set(target, title.slice(0, MAX_CHAPTER_TITLE_LENGTH));
      }
    } catch {
      // Ignore malformed TOC entry without failing the whole book.
    }
  }
}

function parseNcxTocTitles(ncxXml: string, ncxPath: string, tocMap: Map<string, string>): void {
  const doc = parseXmlDocument(ncxXml, 'application/xml');
  if (!doc) return;
  const ncxDir = getDirName(ncxPath);
  const navPoints = doc.getElementsByTagName('navPoint');
  for (const point of Array.from(navPoints)) {
    const labelText = point.getElementsByTagName('text')[0]?.textContent ?? '';
    const contentSrc = point.getElementsByTagName('content')[0]?.getAttribute('src') ?? '';
    const title = normalizeText(labelText);
    if (!title || !contentSrc) continue;
    try {
      const target = resolveRelativePath(ncxDir, contentSrc);
      if (target && !tocMap.has(target)) {
        tocMap.set(target, title.slice(0, MAX_CHAPTER_TITLE_LENGTH));
      }
    } catch {
      // Ignore malformed NCX entry without failing the whole book.
    }
  }
}

function extractChapterParagraphs(chapterDoc: Document): {
  paragraphs: string[];
  hasImages: boolean;
} {
  const hasImages =
    chapterDoc.getElementsByTagName('img').length > 0 ||
    chapterDoc.getElementsByTagName('svg').length > 0 ||
    chapterDoc.getElementsByTagName('image').length > 0;

  const blockSelector = 'h1, h2, h3, h4, h5, h6, p, li, blockquote';
  const blocks = Array.from(chapterDoc.querySelectorAll(blockSelector));
  const paragraphs: string[] = [];

  for (const el of blocks) {
    // Avoid duplicating text inside nested blocks (e.g., <p> inside <blockquote> or <li>)
    if (el.querySelector(blockSelector)) {
      continue;
    }
    const text = normalizeText(el.textContent ?? '');
    if (text.length > 0) {
      paragraphs.push(text);
    }
  }

  if (paragraphs.length === 0) {
    const bodyText = normalizeText(
      chapterDoc.body?.textContent ?? chapterDoc.documentElement?.textContent ?? '',
    );
    if (bodyText.length > 0) {
      paragraphs.push(bodyText);
    }
  }

  return { paragraphs, hasImages };
}

/**
 * Lazy client-side EPUB parser using `fflate` and strict native `DOMParser`.
 * Never uses `innerHTML`. Enforces zip-bomb byte caps and rejects path traversal entries.
 */
export class EpubParserService {
  private static async loadUnzipFn(): Promise<EpubUnzipFn> {
    const fflate = await import('fflate');
    return fflate.unzipSync as unknown as EpubUnzipFn;
  }

  public static async parse(
    bytes: Uint8Array,
    options: EpubParseOptions,
  ): Promise<DocumentChunk[]> {
    const maxEntryBytes = options.maxEntryBytes ?? MAX_EPUB_ENTRY_BYTES;
    const maxTotalBytes = options.maxTotalBytes ?? MAX_EPUB_TOTAL_BYTES;
    const maxCompressedBytes = options.maxCompressedBytes ?? MAX_EPUB_COMPRESSED_BYTES;
    const maxEntryCount = options.maxEntryCount ?? MAX_EPUB_ENTRY_COUNT;

    if (bytes.byteLength > maxCompressedBytes) {
      throw new EpubSecurityError(
        `EPUB archive exceeds compressed size limit (${bytes.byteLength} > ${maxCompressedBytes} bytes).`,
      );
    }

    const unzipFn = options.unzipFn ?? (await this.loadUnzipFn());

    let plannedTotalBytes = 0;
    let plannedEntryCount = 0;
    let securityFailure: Error | null = null;

    const rawEntries = unzipFn(bytes, {
      filter(file) {
        try {
          validateArchivePath(file.name);
        } catch (err) {
          securityFailure = err instanceof Error ? err : new EpubSecurityError(String(err));
          throw securityFailure;
        }
        plannedEntryCount += 1;
        if (plannedEntryCount > maxEntryCount) {
          securityFailure = new EpubSecurityError(
            `EPUB archive exceeds maximum entry count (${plannedEntryCount} > ${maxEntryCount}).`,
          );
          throw securityFailure;
        }
        const reportedSize = Math.max(file.originalSize ?? 0, file.size ?? 0);
        if (reportedSize > maxEntryBytes) {
          securityFailure = new EpubSecurityError(
            `EPUB entry "${file.name}" exceeds per-entry limit (${reportedSize} > ${maxEntryBytes} bytes).`,
          );
          throw securityFailure;
        }
        plannedTotalBytes += reportedSize;
        if (plannedTotalBytes > maxTotalBytes) {
          securityFailure = new EpubSecurityError(
            `EPUB archive exceeds total decompressed limit (${plannedTotalBytes} > ${maxTotalBytes} bytes).`,
          );
          throw securityFailure;
        }
        return true;
      },
    });

    if (securityFailure) {
      throw securityFailure;
    }

    // Post-decompression verification against spoofed zip headers
    const rawEntryList = Object.entries(rawEntries);
    if (rawEntryList.length > maxEntryCount) {
      throw new EpubSecurityError(
        `EPUB archive entry count exceeds limit (${rawEntryList.length} > ${maxEntryCount}).`,
      );
    }
    const entries = new Map<string, Uint8Array>();
    let actualTotalBytes = 0;
    for (const [rawPath, content] of rawEntryList) {
      const safePath = validateArchivePath(rawPath);
      if (content.byteLength > maxEntryBytes) {
        throw new EpubSecurityError(
          `EPUB entry "${safePath}" decompressed size exceeds limit (${content.byteLength} > ${maxEntryBytes} bytes).`,
        );
      }
      actualTotalBytes += content.byteLength;
      if (actualTotalBytes > maxTotalBytes) {
        throw new EpubSecurityError(
          `EPUB total decompressed size exceeds limit (${actualTotalBytes} > ${maxTotalBytes} bytes).`,
        );
      }
      entries.set(safePath, content);
    }

    const decoder = new TextDecoder('utf-8', { fatal: false });
    const containerBytes = entries.get('META-INF/container.xml');
    if (!containerBytes) {
      throw new EpubParseError('Missing META-INF/container.xml in EPUB archive.');
    }

    const containerDoc = parseXmlDocument(decoder.decode(containerBytes), 'application/xml');
    const opfPathRaw = containerDoc?.getElementsByTagName('rootfile')[0]?.getAttribute('full-path');
    if (!opfPathRaw) {
      throw new EpubParseError('Invalid META-INF/container.xml: missing rootfile full-path.');
    }

    const opfPath = validateArchivePath(opfPathRaw);
    const opfBytes = entries.get(opfPath);
    if (!opfBytes) {
      throw new EpubParseError(`OPF package document not found at "${opfPath}".`);
    }

    const opfDoc = parseXmlDocument(decoder.decode(opfBytes), 'application/xml');
    if (!opfDoc) {
      throw new EpubParseError(`Malformed OPF package document at "${opfPath}".`);
    }

    const opfDir = getDirName(opfPath);
    const manifest = new Map<string, { href: string; mediaType: string; properties: string }>();
    let navPath: string | null = null;
    let ncxPath: string | null = null;

    for (const item of Array.from(opfDoc.getElementsByTagName('item'))) {
      const id = item.getAttribute('id');
      const href = item.getAttribute('href');
      if (!id || !href) continue;
      const mediaType = item.getAttribute('media-type') ?? '';
      const properties = item.getAttribute('properties') ?? '';
      const resolvedHref = resolveRelativePath(opfDir, href);
      manifest.set(id, { href: resolvedHref, mediaType, properties });

      if (/\bnav\b/.test(properties)) {
        navPath = resolvedHref;
      } else if (mediaType === 'application/x-dtbncx+xml') {
        ncxPath = resolvedHref;
      }
    }

    const tocMap = new Map<string, string>();
    if (navPath) {
      const navBytes = entries.get(navPath);
      if (navBytes) {
        parseNavTocTitles(decoder.decode(navBytes), navPath, tocMap);
      }
    }
    if (tocMap.size === 0 && ncxPath) {
      const ncxBytes = entries.get(ncxPath);
      if (ncxBytes) {
        parseNcxTocTitles(decoder.decode(ncxBytes), ncxPath, tocMap);
      }
    }

    const spineRefs = Array.from(opfDoc.getElementsByTagName('itemref'))
      .map((ref) => ref.getAttribute('idref'))
      .filter((idref): idref is string => Boolean(idref));

    const safeDocTitle = options.documentTitle.trim().slice(0, MAX_DOC_TITLE_LENGTH) || 'Untitled';
    const chunks: DocumentChunk[] = [];
    let chapterIdx = 0;

    for (const idref of spineRefs) {
      const item = manifest.get(idref);
      if (!item) continue;
      const chapterBytes = entries.get(item.href);
      if (!chapterBytes) continue;

      const chapterXml = decoder.decode(chapterBytes);
      const chapterDoc =
        parseXmlDocument(chapterXml, 'application/xhtml+xml') ??
        parseXmlDocument(chapterXml, 'text/html');
      if (!chapterDoc) continue;

      const { paragraphs, hasImages } = extractChapterParagraphs(chapterDoc);
      const headingText = normalizeText(
        chapterDoc.querySelector('h1, h2, h3, title')?.textContent ?? '',
      );
      const chapterTitle =
        tocMap.get(item.href) ??
        (headingText ? headingText.slice(0, MAX_CHAPTER_TITLE_LENGTH) : undefined);

      let paragraphIndex = 0;
      for (const paragraph of paragraphs) {
        for (const piece of splitLongText(paragraph, MAX_CHUNK_TEXT_LENGTH)) {
          const chunkId = `${options.docId}:ch${chapterIdx}:p${paragraphIndex}`.slice(
            0,
            MAX_CHUNK_ID_LENGTH,
          );
          chunks.push({
            id: chunkId,
            docId: options.docId,
            documentTitle: safeDocTitle,
            ...(chapterTitle ? { chapterTitle } : {}),
            paragraphIndex,
            text: piece,
            hasImages,
          });
          paragraphIndex += 1;
        }
      }
      chapterIdx += 1;
    }

    return chunks;
  }
}
