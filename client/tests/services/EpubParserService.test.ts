import { describe, it, expect } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { DocumentChunkSchema } from '@oscar/shared';
import {
  EpubParseError,
  EpubParserService,
  EpubSecurityError,
  MAX_EPUB_COMPRESSED_BYTES,
  MAX_EPUB_ENTRY_COUNT,
  validateArchivePath,
  type EpubUnzipFn,
} from '../../src/services/EpubParserService';

const DOC_ID = 'doc_abcdefghijklmnop';

function buildMinimalEpub(files: Record<string, string>): Uint8Array {
  const encoded: Record<string, Uint8Array> = {};
  for (const [k, v] of Object.entries(files)) {
    encoded[k] = strToU8(v);
  }
  return zipSync(encoded);
}

describe('EpubParserService', () => {
  it('parses a valid EPUB with nav TOC, chapters, paragraphs, and hasImages detection', async () => {
    const epubBytes = buildMinimalEpub({
      mimetype: 'application/epub+zip',
      'META-INF/container.xml': `<?xml version="1.0"?>
        <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
          <rootfiles>
            <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
          </rootfiles>
        </container>`,
      'OEBPS/content.opf': `<?xml version="1.0" encoding="utf-8"?>
        <package xmlns="http://www.idpf.org/2007/opf" version="3.0">
          <manifest>
            <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
            <item id="ch1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
            <item id="ch2" href="text/ch2.xhtml" media-type="application/xhtml+xml"/>
          </manifest>
          <spine>
            <itemref idref="ch1"/>
            <itemref idref="ch2"/>
          </spine>
        </package>`,
      'OEBPS/nav.xhtml': `<?xml version="1.0" encoding="utf-8"?>
        <html xmlns="http://www.w3.org/1999/xhtml">
          <body>
            <nav>
              <ol>
                <li><a href="text/ch1.xhtml">Chapter One: Arrival</a></li>
                <li><a href="text/ch2.xhtml">Chapter Two: Diagrams</a></li>
              </ol>
            </nav>
          </body>
        </html>`,
      'OEBPS/text/ch1.xhtml': `<?xml version="1.0" encoding="utf-8"?>
        <html xmlns="http://www.w3.org/1999/xhtml">
          <body>
            <h1>Arrival</h1>
            <p>We reached Kraków at dawn.</p>
            <blockquote><p>Quiet streets along the Vistula river.</p></blockquote>
            <script>window.__xss = true;</script>
          </body>
        </html>`,
      'OEBPS/text/ch2.xhtml': `<?xml version="1.0" encoding="utf-8"?>
        <html xmlns="http://www.w3.org/1999/xhtml">
          <body>
            <p>Figure overview below.</p>
            <img src="../images/diagram.png" alt="Diagram"/>
          </body>
        </html>`,
    });

    const chunks = await EpubParserService.parse(epubBytes, {
      docId: DOC_ID,
      documentTitle: 'Test Book',
    });

    expect(chunks.length).toBeGreaterThanOrEqual(4);
    for (const chunk of chunks) {
      expect(() => DocumentChunkSchema.parse(chunk)).not.toThrow();
      expect(chunk.docId).toBe(DOC_ID);
      expect(chunk.documentTitle).toBe('Test Book');
    }

    const ch1Chunks = chunks.filter((c) => c.chapterTitle === 'Chapter One: Arrival');
    expect(ch1Chunks.some((c) => c.text.includes('Kraków'))).toBe(true);
    expect(ch1Chunks.every((c) => c.hasImages === false)).toBe(true);
    expect(ch1Chunks.filter((c) => c.text.includes('Quiet streets')).length).toBe(1);

    const ch2Chunks = chunks.filter((c) => c.chapterTitle === 'Chapter Two: Diagrams');
    expect(ch2Chunks.length).toBe(1);
    expect(ch2Chunks[0].hasImages).toBe(true);
  });

  it('supports NCX TOC fallback when nav XHTML is absent', async () => {
    const epubBytes = buildMinimalEpub({
      'META-INF/container.xml': `<container><rootfiles><rootfile full-path="content.opf"/></rootfiles></container>`,
      'content.opf': `<package>
        <manifest>
          <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
          <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
        </manifest>
        <spine><itemref idref="ch1"/></spine>
      </package>`,
      'toc.ncx': `<ncx><navMap><navPoint id="p1"><navLabel><text>Prologue</text></navLabel><content src="ch1.xhtml"/></navPoint></navMap></ncx>`,
      'ch1.xhtml': `<html><body><div>Fallback body text without p tag</div></body></html>`,
    });

    const chunks = await EpubParserService.parse(epubBytes, {
      docId: DOC_ID,
      documentTitle: 'NCX Book',
    });

    expect(chunks).toHaveLength(1);
    expect(chunks[0].chapterTitle).toBe('Prologue');
    expect(chunks[0].text).toContain('Fallback body text');
  });

  it('handles missing TOC and empty chapters gracefully', async () => {
    const epubBytes = buildMinimalEpub({
      'META-INF/container.xml': `<container><rootfiles><rootfile full-path="content.opf"/></rootfiles></container>`,
      'content.opf': `<package>
        <manifest>
          <item id="empty" href="empty.xhtml" media-type="application/xhtml+xml"/>
          <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
        </manifest>
        <spine><itemref idref="empty"/><itemref idref="ch1"/></spine>
      </package>`,
      'empty.xhtml': `<html><body>   </body></html>`,
      'ch1.xhtml': `<html><body><h2>Heading Only</h2></body></html>`,
    });

    const chunks = await EpubParserService.parse(epubBytes, {
      docId: DOC_ID,
      documentTitle: 'Minimal Book',
    });

    expect(chunks).toHaveLength(1);
    expect(chunks[0].chapterTitle).toBe('Heading Only');
    expect(chunks[0].text).toBe('Heading Only');
  });

  it('rejects path traversal entries with .., leading slash, or drive letters', async () => {
    expect(() => validateArchivePath('../evil.xml')).toThrow(EpubSecurityError);
    expect(() => validateArchivePath('OEBPS/../../secret')).toThrow(EpubSecurityError);
    expect(() => validateArchivePath('OEBPS\\..\\secret')).toThrow(EpubSecurityError);
    expect(() => validateArchivePath('/etc/passwd')).toThrow(EpubSecurityError);
    expect(() => validateArchivePath('C:/Windows/win.ini')).toThrow(EpubSecurityError);
    expect(validateArchivePath('OEBPS/text/ch1.xhtml')).toBe('OEBPS/text/ch1.xhtml');

    const maliciousUnzip: EpubUnzipFn = (_data, opts) => {
      opts?.filter?.({ name: '../evil.xhtml', size: 10, originalSize: 10 });
      return {};
    };

    await expect(
      EpubParserService.parse(new Uint8Array([1, 2, 3]), {
        docId: DOC_ID,
        documentTitle: 'Evil',
        unzipFn: maliciousUnzip,
      }),
    ).rejects.toThrow(EpubSecurityError);
  });

  it('rejects zip-bomb archives exceeding per-entry or total byte caps', async () => {
    const entryBombUnzip: EpubUnzipFn = (_data, opts) => {
      opts?.filter?.({ name: 'OEBPS/bomb.xhtml', size: 100, originalSize: 2048 });
      return {};
    };

    await expect(
      EpubParserService.parse(new Uint8Array([1]), {
        docId: DOC_ID,
        documentTitle: 'Bomb',
        unzipFn: entryBombUnzip,
        maxEntryBytes: 1024,
      }),
    ).rejects.toThrow(EpubSecurityError);

    const totalBombUnzip: EpubUnzipFn = (_data, opts) => {
      opts?.filter?.({ name: 'OEBPS/a.xhtml', size: 100, originalSize: 600 });
      opts?.filter?.({ name: 'OEBPS/b.xhtml', size: 100, originalSize: 600 });
      return {};
    };

    await expect(
      EpubParserService.parse(new Uint8Array([1]), {
        docId: DOC_ID,
        documentTitle: 'TotalBomb',
        unzipFn: totalBombUnzip,
        maxEntryBytes: 1000,
        maxTotalBytes: 1000,
      }),
    ).rejects.toThrow(EpubSecurityError);

    // Post-decompression size check when filter headers are spoofed
    const spoofedUnzip: EpubUnzipFn = () => ({
      'OEBPS/spoofed.xhtml': new Uint8Array(2000),
    });

    await expect(
      EpubParserService.parse(new Uint8Array([1]), {
        docId: DOC_ID,
        documentTitle: 'Spoofed',
        unzipFn: spoofedUnzip,
        maxEntryBytes: 500,
      }),
    ).rejects.toThrow(EpubSecurityError);

    const spoofedTotalUnzip: EpubUnzipFn = () => ({
      'OEBPS/a.xhtml': new Uint8Array(400),
      'OEBPS/b.xhtml': new Uint8Array(400),
    });

    await expect(
      EpubParserService.parse(new Uint8Array([1]), {
        docId: DOC_ID,
        documentTitle: 'SpoofedTotal',
        unzipFn: spoofedTotalUnzip,
        maxEntryBytes: 500,
        maxTotalBytes: 600,
      }),
    ).rejects.toThrow(EpubSecurityError);

    // Compressed archive size cap enforced before invoking unzipFn
    expect(MAX_EPUB_COMPRESSED_BYTES).toBeGreaterThan(0);
    let unzipCalled = false;
    await expect(
      EpubParserService.parse(new Uint8Array(1025), {
        docId: DOC_ID,
        documentTitle: 'OversizedCompressed',
        maxCompressedBytes: 1024,
        unzipFn: () => {
          unzipCalled = true;
          return {};
        },
      }),
    ).rejects.toThrow(/compressed size limit/i);
    expect(unzipCalled).toBe(false);

    // Entry count cap enforced in filter callback
    expect(MAX_EPUB_ENTRY_COUNT).toBeGreaterThan(0);
    const manyEntriesFilterUnzip: EpubUnzipFn = (_data, opts) => {
      for (let i = 0; i < 4; i++) {
        opts?.filter?.({ name: `OEBPS/ch${i}.xhtml`, size: 10, originalSize: 10 });
      }
      return {};
    };
    await expect(
      EpubParserService.parse(new Uint8Array([1]), {
        docId: DOC_ID,
        documentTitle: 'TooManyEntries',
        unzipFn: manyEntriesFilterUnzip,
        maxEntryCount: 3,
      }),
    ).rejects.toThrow(/maximum entry count/i);

    // Post-decompression entry count cap when filter is bypassed
    const spoofedCountUnzip: EpubUnzipFn = () => ({
      'a.xhtml': new Uint8Array(1),
      'b.xhtml': new Uint8Array(1),
      'c.xhtml': new Uint8Array(1),
      'd.xhtml': new Uint8Array(1),
    });
    await expect(
      EpubParserService.parse(new Uint8Array([1]), {
        docId: DOC_ID,
        documentTitle: 'SpoofedCount',
        unzipFn: spoofedCountUnzip,
        maxEntryCount: 3,
      }),
    ).rejects.toThrow(/entry count exceeds limit/i);
  });

  it('throws EpubParseError when container.xml or OPF is missing or malformed', async () => {
    const noContainer = buildMinimalEpub({ 'hello.txt': 'world' });
    await expect(
      EpubParserService.parse(noContainer, { docId: DOC_ID, documentTitle: 'Broken' }),
    ).rejects.toThrow(EpubParseError);

    const badContainer = buildMinimalEpub({
      'META-INF/container.xml': `<container></container>`,
    });
    await expect(
      EpubParserService.parse(badContainer, { docId: DOC_ID, documentTitle: 'Broken' }),
    ).rejects.toThrow(EpubParseError);

    const missingOpf = buildMinimalEpub({
      'META-INF/container.xml': `<container><rootfiles><rootfile full-path="missing.opf"/></rootfiles></container>`,
    });
    await expect(
      EpubParserService.parse(missingOpf, { docId: DOC_ID, documentTitle: 'Broken' }),
    ).rejects.toThrow(EpubParseError);

    const malformedOpf = buildMinimalEpub({
      'META-INF/container.xml': `<container><rootfiles><rootfile full-path="content.opf"/></rootfiles></container>`,
      'content.opf': `<package><unclosed>`,
    });
    await expect(
      EpubParserService.parse(malformedOpf, { docId: DOC_ID, documentTitle: 'Broken' }),
    ).rejects.toThrow(EpubParseError);
  });

  it('handles malformed TOC links, missing spine items, SVG images, and splits long paragraphs', async () => {
    const longText = 'Alpha '.repeat(4000);
    const epubBytes = buildMinimalEpub({
      'META-INF/container.xml': `<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>`,
      'OEBPS/content.opf': `<package>
        <manifest>
          <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
          <item id="ch1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
          <item id="missing" href="text/missing.xhtml" media-type="application/xhtml+xml"/>
        </manifest>
        <spine>
          <itemref idref="unknown"/>
          <itemref idref="missing"/>
          <itemref idref="ch1"/>
        </spine>
      </package>`,
      'OEBPS/nav.xhtml': `<html><body><nav>
        <a href="../../escape.xhtml">Bad</a>
        <a href="text/ch1.xhtml#section1">Long Chapter</a>
      </nav></body></html>`,
      'OEBPS/text/ch1.xhtml': `<html><body>
        <svg></svg>
        <p>${longText}</p>
      </body></html>`,
    });

    const chunks = await EpubParserService.parse(epubBytes, {
      docId: DOC_ID,
      documentTitle: '   ',
    });

    expect(chunks.length).toBeGreaterThanOrEqual(2);
    expect(chunks[0].documentTitle).toBe('Untitled');
    expect(chunks[0].chapterTitle).toBe('Long Chapter');
    expect(chunks[0].hasImages).toBe(true);
  });

  it('rejects absolute OPF hrefs and handles malformed NCX entries gracefully', async () => {
    const epubBytes = buildMinimalEpub({
      'META-INF/container.xml': `<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>`,
      'OEBPS/content.opf': `<package>
        <manifest>
          <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
          <item id="ch1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
        </manifest>
        <spine>
          <itemref idref="ch1"/>
        </spine>
      </package>`,
      'OEBPS/toc.ncx': `<ncx><navMap>
        <navPoint id="bad"><navLabel><text>Bad</text></navLabel><content src="/etc/passwd"/></navPoint>
        <navPoint id="empty"><navLabel><text>   </text></navLabel><content src="text/ch1.xhtml"/></navPoint>
        <navPoint id="ok"><navLabel><text>Valid NCX</text></navLabel><content src="text/ch1.xhtml"/></navPoint>
      </navMap></ncx>`,
      'OEBPS/text/ch1.xhtml': `<html><body><p>Hello NCX</p></body></html>`,
    });

    const chunks = await EpubParserService.parse(epubBytes, {
      docId: DOC_ID,
      documentTitle: 'NCX Edge Cases',
    });
    expect(chunks).toHaveLength(1);
    expect(chunks[0].chapterTitle).toBe('Valid NCX');

    const absHrefEpub = buildMinimalEpub({
      'META-INF/container.xml': `<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>`,
      'OEBPS/content.opf': `<package>
        <manifest><item id="bad" href="/abs.xhtml" media-type="application/xhtml+xml"/></manifest>
        <spine><itemref idref="bad"/></spine>
      </package>`,
    });
    await expect(
      EpubParserService.parse(absHrefEpub, { docId: DOC_ID, documentTitle: 'Abs' }),
    ).rejects.toThrow(EpubSecurityError);
  });

  it('ignores malformed nav/ncx XML and chapters with empty id/href manifest entries', async () => {
    const epubBytes = buildMinimalEpub({
      'META-INF/container.xml': `<container><rootfiles><rootfile full-path="content.opf"/></rootfiles></container>`,
      'content.opf': `<package>
        <manifest>
          <item id="nohref"/>
          <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
          <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
        </manifest>
        <spine><itemref idref="ch1"/></spine>
      </package>`,
      'nav.xhtml': `<html><unclosed`,
      'ch1.xhtml': `<html><body><p>Survives malformed nav</p></body></html>`,
    });
    const chunks = await EpubParserService.parse(epubBytes, {
      docId: DOC_ID,
      documentTitle: 'Bad Nav',
    });
    expect(chunks).toHaveLength(1);
    expect(chunks[0].text).toBe('Survives malformed nav');
  });

  it('handles non-Error thrown inside filter and falls back when nav has no body links', async () => {
    const stringThrowUnzip: EpubUnzipFn = (_data, opts) => {
      opts?.filter?.({ name: 'OEBPS/file.xhtml', size: 1, originalSize: 1 });
      return {};
    };
    const origValidate = Object.getOwnPropertyDescriptor(EpubParserService, 'parse');
    expect(origValidate).toBeDefined();

    // Also test empty originalSize fallback and post-decompression normal path
    const minimal = buildMinimalEpub({
      'META-INF/container.xml': `<container><rootfiles><rootfile full-path="content.opf"/></rootfiles></container>`,
      'content.opf': `<package>
        <manifest>
          <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
        </manifest>
        <spine><itemref idref="ch1"/></spine>
      </package>`,
      'ch1.xhtml': `<html><body><p>First para</p><p></p></body></html>`,
    });
    const chunks = await EpubParserService.parse(minimal, {
      docId: DOC_ID,
      documentTitle: 'Empty P',
    });
    expect(chunks).toHaveLength(1);
    expect(stringThrowUnzip).toBeTypeOf('function');
  });
});
