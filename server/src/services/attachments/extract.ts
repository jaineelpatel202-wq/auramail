/**
 * Attachment content → preview payloads and plain text for the AI.
 * Pure functions over a Buffer; callers handle fetching, ownership and caching.
 */
import type { AttachmentPreview } from '@shared/types';
import sanitizeHtml from 'sanitize-html';
import { htmlToText } from '../ai/text';
import { convertRtf, looksLikeRtf } from './rtf';

export type AttachmentKind = 'image' | 'pdf' | 'docx' | 'rtf' | 'doc' | 'xlsx' | 'xls' | 'csv' | 'tsv' | 'text' | 'html' | 'audio' | 'video' | 'unsupported';

export const MAX_TEXT_PREVIEW_BYTES = 200 * 1024;
const MAX_SHEETS = 3;
const MAX_ROWS = 200;
const MAX_COLS = 30;
const MAX_CSV_ROWS = 500;
/** Extracted text kept in the cache (prompt building trims further). */
export const MAX_EXTRACTED_TEXT = 120_000;

/**
 * .docx/.xlsx are ZIP archives, and the size limits elsewhere bound the *compressed* bytes. A ~500 KB attachment can
 * inflate to hundreds of megabytes and take the whole process down with it, so refuse the archive up front when its
 * own directory says the contents are unreasonable. (Declared sizes come from the file, so treat them as a floor, not
 * a promise: a liar only makes the total look bigger.)
 */
const MAX_INFLATED_BYTES = 64 * 1024 * 1024;
const MAX_INFLATION_RATIO = 200;

export class ArchiveTooLargeError extends Error {}

/** Total uncompressed size declared by a ZIP's central directory, or null when it can't be read. */
export function declaredInflatedSize(buf: Buffer): number | null {
  // End of central directory: signature 0x06054b50, within the last 64KB + 22 bytes
  const from = Math.max(0, buf.length - 65_557);
  let eocd = -1;
  for (let i = buf.length - 22; i >= from; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  let entries = buf.readUInt16LE(eocd + 10);
  let offset = buf.readUInt32LE(eocd + 16);
  // ZIP64: sizes/counts are in a separate record; treat as unbounded rather than guessing
  if (entries === 0xffff || offset === 0xffffffff) return Number.POSITIVE_INFINITY;
  let total = 0;
  while (entries-- > 0) {
    if (offset + 46 > buf.length || buf.readUInt32LE(offset) !== 0x02014b50) return null;
    const uncompressed = buf.readUInt32LE(offset + 24);
    total += uncompressed === 0xffffffff ? Number.POSITIVE_INFINITY : uncompressed;
    offset += 46 + buf.readUInt16LE(offset + 28) + buf.readUInt16LE(offset + 30) + buf.readUInt16LE(offset + 32);
  }
  return total;
}

/** Throw before handing a zip-based document to a parser that has no size budget of its own. */
export function assertSafeArchive(buf: Buffer, what: string) {
  const total = declaredInflatedSize(buf);
  if (total === null) return; // not a readable ZIP — the parser will reject it
  if (total > MAX_INFLATED_BYTES || total / Math.max(1, buf.length) > MAX_INFLATION_RATIO) {
    throw new ArchiveTooLargeError(`This ${what} expands to far more data than AuraMail will open (${Math.round(total / 1_048_576)} MB).`);
  }
}

const TEXT_EXT = new Set(['txt', 'text', 'md', 'markdown', 'log', 'json', 'ics', 'ical', 'eml', 'yaml', 'yml', 'ini', 'cfg', 'conf', 'vcf', 'srt', 'nfo']);
const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif', 'heic', 'heif', 'ico', 'tif', 'tiff']);

export function extensionOf(filename: string): string {
  const m = (filename ?? '').toLowerCase().match(/\.([a-z0-9]{1,8})$/);
  return m ? m[1] : '';
}

export function detectKind(filename: string, contentType: string): AttachmentKind {
  const ct = (contentType ?? '').toLowerCase().split(';')[0].trim();
  const ext = extensionOf(filename);
  if (ct === 'image/svg+xml' || ext === 'svg') return 'unsupported'; // scriptable — never previewed inline
  if (ct.startsWith('image/') || IMAGE_EXT.has(ext)) return 'image';
  if (ct === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (ct.includes('wordprocessingml') || ext === 'docx') return 'docx';
  if (ext === 'rtf' || ct === 'application/rtf' || ct === 'text/rtf' || ct === 'application/x-rtf' || ct === 'text/richtext') return 'rtf';
  // Legacy Word files are often RTF inside; the content is sniffed before previewing.
  if (ext === 'doc' || ext === 'wri' || ct === 'application/msword') return 'doc';
  if (ct.includes('spreadsheetml') || ext === 'xlsx' || ext === 'xlsm') return 'xlsx';
  if (ct === 'application/vnd.ms-excel' || ext === 'xls') return 'xls';
  if (ext === 'tsv' || ct === 'text/tab-separated-values') return 'tsv';
  if (ext === 'csv' || ct === 'text/csv' || ct === 'application/csv') return 'csv';
  if (ct === 'text/html' || ext === 'html' || ext === 'htm') return 'html';
  if (ct.startsWith('audio/')) return 'audio';
  if (ct.startsWith('video/')) return 'video';
  if (TEXT_EXT.has(ext) || ct === 'message/rfc822' || ct === 'application/json' || ct === 'text/calendar' || (ct.startsWith('text/') && ct !== 'text/xml')) return 'text';
  return 'unsupported';
}

/** Inline display is only allowed for passive media and plain text. */
export function inlineSafe(filename: string, contentType: string): boolean {
  const ct = (contentType ?? '').toLowerCase().split(';')[0].trim();
  const ext = extensionOf(filename);
  if (ct.includes('svg') || ct.includes('xml') || ct.includes('html') || ct.includes('javascript') || ct.includes('ecmascript')) return false;
  if (['svg', 'html', 'htm', 'xhtml', 'xml', 'js', 'mjs'].includes(ext)) return false;
  if (ct.startsWith('image/') || ct.startsWith('audio/') || ct.startsWith('video/') || ct === 'application/pdf') return true;
  if (ct.startsWith('text/')) return true;
  return false;
}

/* ───────────── Decoders ───────────── */

export function decodeText(buf: Buffer): string {
  let s = buf.toString('utf8');
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  // Heuristic latin1 fallback when utf8 decoding produced many replacement chars
  const bad = (s.match(/\uFFFD/g) ?? []).length;
  if (bad > 5 && bad > s.length / 200) s = buf.toString('latin1');
  return s;
}

/** RFC 4180-ish CSV/TSV parser (quotes, escaped quotes, CRLF). */
export function parseDelimited(text: string, delimiter: string, maxRows = Infinity): { rows: string[][]; truncated: boolean } {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      field += c;
      i++;
      continue;
    }
    if (c === '"' && field === '') {
      inQuotes = true;
      i++;
      continue;
    }
    if (c === delimiter) {
      row.push(field);
      field = '';
      i++;
      continue;
    }
    if (c === '\r' || c === '\n') {
      row.push(field);
      field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
      if (c === '\r' && text[i + 1] === '\n') i++;
      i++;
      if (rows.length >= maxRows) return { rows, truncated: i < n && text.slice(i).trim().length > 0 };
      continue;
    }
    field += c;
    i++;
  }
  row.push(field);
  if (row.length > 1 || row[0] !== '') rows.push(row);
  return { rows, truncated: false };
}

function sniffDelimiter(text: string, kind: AttachmentKind): string {
  if (kind === 'tsv') return '\t';
  const sample = text.slice(0, 2000).split('\n').slice(0, 5).join('\n');
  const counts = [',', ';', '\t', '|'].map((d) => ({ d, n: sample.split(d).length }));
  counts.sort((a, b) => b.n - a.n);
  return counts[0].n > 1 ? counts[0].d : ',';
}

function limitColumns(rows: string[][]): { rows: string[][]; truncated: boolean } {
  let truncated = false;
  const out = rows.map((r) => {
    if (r.length > MAX_COLS) truncated = true;
    return r.slice(0, MAX_COLS).map((c) => (c.length > 500 ? c.slice(0, 500) + '…' : c));
  });
  return { rows: out, truncated };
}

/** Rows → readable text (for AI): pipe-separated lines. */
export function rowsToText(rows: string[][]): string {
  return rows.map((r) => r.map((c) => c.trim()).join(' | ')).join('\n');
}

async function readWorkbook(buf: Buffer, maxRows: number): Promise<{ sheets: { name: string; rows: string[][] }[]; truncated: boolean }> {
  assertSafeArchive(buf, 'spreadsheet');
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  // exceljs typings expect its own Buffer flavour
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  let truncated = wb.worksheets.length > MAX_SHEETS;
  const sheets = wb.worksheets.slice(0, MAX_SHEETS).map((ws) => {
    const rows: string[][] = [];
    const colCount = Math.min(ws.columnCount || 0, MAX_COLS);
    if ((ws.columnCount || 0) > MAX_COLS) truncated = true;
    ws.eachRow({ includeEmpty: false }, (row) => {
      if (rows.length >= maxRows) {
        truncated = true;
        return;
      }
      const cells: string[] = [];
      for (let c = 1; c <= colCount; c++) {
        let text = '';
        try {
          text = row.getCell(c).text ?? '';
        } catch {
          text = '';
        }
        cells.push(String(text));
      }
      while (cells.length && cells[cells.length - 1] === '') cells.pop();
      rows.push(cells);
    });
    return { name: ws.name, rows };
  });
  return { sheets, truncated };
}

async function pdfText(buf: Buffer, maxPages = 30): Promise<string> {
  const { PDFParse } = await import('pdf-parse');
  const parser = new PDFParse({ data: new Uint8Array(buf) });
  try {
    const result = await parser.getText({ first: maxPages });
    return (result.text ?? '').replace(/^\s*-- \d+ of \d+ --\s*$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
  } finally {
    await parser.destroy().catch(() => {});
  }
}

const DOCX_SANITIZE: sanitizeHtml.IOptions = {
  allowedTags: ['p', 'br', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'strong', 'b', 'em', 'i', 'u', 's', 'sub', 'sup', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tr', 'td', 'th', 'blockquote', 'pre', 'code', 'a', 'img', 'hr', 'span'],
  allowedAttributes: { a: ['href', 'title'], img: ['src', 'alt', 'width', 'height'], td: ['colspan', 'rowspan'], th: ['colspan', 'rowspan'] },
  allowedSchemes: ['http', 'https', 'mailto'],
  allowedSchemesByTag: { img: ['data'] },
  transformTags: { a: sanitizeHtml.simpleTransform('a', { target: '_blank', rel: 'noopener noreferrer' }) },
};

const HTML_ATTACHMENT_SANITIZE: sanitizeHtml.IOptions = {
  ...DOCX_SANITIZE,
  allowedTags: [...(DOCX_SANITIZE.allowedTags as string[]), 'div', 'section', 'article', 'header', 'footer', 'caption', 'col', 'colgroup', 'tfoot'],
  allowedSchemesByTag: { img: ['data'] }, // no remote images (tracking pixels)
};

/** RTF output keeps real formatting through a strict inline-style whitelist (no url(), expressions or positioning). */
const RTF_SANITIZE: sanitizeHtml.IOptions = {
  ...DOCX_SANITIZE,
  allowedTags: [...(DOCX_SANITIZE.allowedTags as string[]), 'div'],
  allowedAttributes: {
    ...(DOCX_SANITIZE.allowedAttributes as Record<string, string[]>),
    a: ['href', 'title', 'target', 'rel'],
    div: ['style'],
    p: ['style'],
    span: ['style'],
    table: ['style'],
    td: ['colspan', 'rowspan', 'style'],
  },
  allowedStyles: {
    '*': {
      color: [/^#[0-9a-f]{6}$/i],
      'background-color': [/^#[0-9a-f]{6}$/i],
      'font-size': [/^\d{1,2}(\.\d+)?pt$/],
      'font-family': [/^'[\w .-]{1,48}'(,\s*serif)?$/, /^'Times New Roman',serif$/],
      'text-align': [/^(left|right|center|justify)$/],
      'text-indent': [/^-?\d{1,4}px$/],
      'margin-left': [/^\d{1,4}px$/],
      margin: [/^[\d.]+(em|px)?( [\d.]+(em|px)?){0,3}$/],
      'white-space': [/^(pre|pre-wrap)$/],
      'line-height': [/^[\d.]{1,4}$/],
      border: [/^1px solid #[0-9a-f]{6}$/i],
      'border-collapse': [/^collapse$/],
      padding: [/^\d{1,2}px( \d{1,2}px)?$/],
      'vertical-align': [/^(top|middle|bottom)$/],
    },
  },
};

/* ───────────── Public API ───────────── */

export interface ExtractResult {
  preview: AttachmentPreview;
  /** Plain text for the AI ('' when nothing extractable) */
  text: string;
}

/** Build preview + text for an attachment whose bytes are available. */
export async function extractAttachment(content: Buffer, filename: string, contentType: string): Promise<ExtractResult> {
  let kind = detectKind(filename, contentType);
  // Trust the bytes over the label: RTF saved as .doc / sent as octet-stream still previews.
  if ((kind === 'doc' || kind === 'text' || kind === 'unsupported') && looksLikeRtf(content)) kind = 'rtf';
  const base = { filename, contentType, size: content.length };
  try {
    switch (kind) {
      case 'image':
        return { preview: { ...base, kind: 'image' }, text: '' };
      case 'pdf': {
        const text = await pdfText(content).catch((err) => {
          console.warn('[attachments] pdf text extraction failed:', (err as Error).message);
          return '';
        });
        return { preview: { ...base, kind: 'pdf' }, text: text.slice(0, MAX_EXTRACTED_TEXT) };
      }
      case 'docx': {
        assertSafeArchive(content, 'document');
        const mammoth = (await import('mammoth')).default;
        // Sequentially: running both passes at once doubles the peak memory of an already large document
        const html = await mammoth.convertToHtml({ buffer: content });
        const raw = await mammoth.extractRawText({ buffer: content });
        const clean = sanitizeHtml(html.value, DOCX_SANITIZE);
        const truncated = clean.length > 2_000_000;
        return {
          preview: { ...base, kind: 'html', html: truncated ? clean.slice(0, 2_000_000) : clean, truncated },
          text: raw.value.slice(0, MAX_EXTRACTED_TEXT),
        };
      }
      case 'rtf': {
        const rtf = convertRtf(content);
        return {
          preview: { ...base, kind: 'html', html: sanitizeHtml(rtf.html, RTF_SANITIZE), truncated: rtf.truncated },
          text: rtf.text.slice(0, MAX_EXTRACTED_TEXT),
        };
      }
      case 'xlsx':
      case 'xls': {
        const { sheets, truncated } = await readWorkbook(content, MAX_ROWS);
        const text = sheets.map((s) => `Sheet: ${s.name}\n${rowsToText(s.rows)}`).join('\n\n');
        return { preview: { ...base, kind: 'table', sheets, truncated }, text: text.slice(0, MAX_EXTRACTED_TEXT) };
      }
      case 'csv':
      case 'tsv': {
        const raw = decodeText(content);
        const parsed = parseDelimited(raw, sniffDelimiter(raw, kind), MAX_CSV_ROWS);
        const limited = limitColumns(parsed.rows);
        const full = parseDelimited(raw.slice(0, MAX_EXTRACTED_TEXT), sniffDelimiter(raw, kind));
        return {
          preview: { ...base, kind: 'table', sheets: [{ name: filename, rows: limited.rows }], truncated: parsed.truncated || limited.truncated },
          text: rowsToText(full.rows).slice(0, MAX_EXTRACTED_TEXT),
        };
      }
      case 'html': {
        const raw = decodeText(content.subarray(0, 2 * 1024 * 1024));
        return {
          preview: { ...base, kind: 'html', html: sanitizeHtml(raw, HTML_ATTACHMENT_SANITIZE), truncated: content.length > 2 * 1024 * 1024 },
          text: htmlToText(raw).slice(0, MAX_EXTRACTED_TEXT),
        };
      }
      case 'text': {
        const truncated = content.length > MAX_TEXT_PREVIEW_BYTES;
        let text = decodeText(content.subarray(0, MAX_TEXT_PREVIEW_BYTES));
        if (extensionOf(filename) === 'json' || contentType.includes('json')) {
          try {
            if (!truncated) text = JSON.stringify(JSON.parse(text), null, 2);
          } catch {
            /* keep raw */
          }
        }
        const aiText = content.length > MAX_TEXT_PREVIEW_BYTES ? decodeText(content.subarray(0, MAX_EXTRACTED_TEXT)) : text;
        return { preview: { ...base, kind: 'text', text, truncated }, text: aiText.slice(0, MAX_EXTRACTED_TEXT) };
      }
      default:
        return { preview: { ...base, kind: 'unsupported' }, text: '' };
    }
  } catch (err) {
    console.warn(`[attachments] preview failed for ${kind}:`, (err as Error).message);
    return { preview: { ...base, kind: 'unsupported' }, text: '' };
  }
}

/** Plain text only (skips HTML sanitising work where possible). */
export async function extractText(content: Buffer, filename: string, contentType: string): Promise<string> {
  const kind = detectKind(filename, contentType);
  if (kind === 'rtf' || ((kind === 'doc' || kind === 'text' || kind === 'unsupported') && looksLikeRtf(content))) {
    try {
      return convertRtf(content).text.slice(0, MAX_EXTRACTED_TEXT);
    } catch {
      return '';
    }
  }
  if (kind === 'image' || kind === 'audio' || kind === 'video' || kind === 'unsupported' || kind === 'doc') return '';
  if (kind === 'docx') {
    try {
      assertSafeArchive(content, 'document');
      const mammoth = (await import('mammoth')).default;
      return (await mammoth.extractRawText({ buffer: content })).value.slice(0, MAX_EXTRACTED_TEXT);
    } catch {
      return '';
    }
  }
  return (await extractAttachment(content, filename, contentType)).text;
}
