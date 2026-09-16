/**
 * OWNER: Agent B. Minimal, byte-preserving MIME helpers used for PGP/MIME (RFC 3156).
 * All functions operate on "binary strings" (latin1) so that bytes survive round-trips exactly.
 */

export interface HeaderField {
  /** Lower-cased header name */
  name: string;
  /** Unfolded value */
  value: string;
  /** Original header text including folded continuation lines (no trailing CRLF) */
  raw: string;
}

export const toBinary = (buf: Buffer) => buf.toString('latin1');
export const fromBinary = (s: string) => Buffer.from(s, 'latin1');

/** Normalise every line ending to CRLF. */
export function toCRLF(s: string): string {
  return s.replace(/\r?\n/g, '\r\n');
}

/** Split an entity into its header block and body. Works with CRLF or LF input. */
export function splitEntity(entity: string): { header: string; body: string } {
  const crlf = entity.indexOf('\r\n\r\n');
  const lf = entity.indexOf('\n\n');
  if (crlf === -1 && lf === -1) return { header: entity, body: '' };
  if (crlf !== -1 && (lf === -1 || crlf <= lf)) return { header: entity.slice(0, crlf), body: entity.slice(crlf + 4) };
  return { header: entity.slice(0, lf), body: entity.slice(lf + 2) };
}

export function parseHeaders(header: string): HeaderField[] {
  const lines = header.split(/\r?\n/);
  const out: HeaderField[] = [];
  for (const line of lines) {
    if (/^[ \t]/.test(line) && out.length > 0) {
      const last = out[out.length - 1];
      last.raw += '\r\n' + line;
      last.value += ' ' + line.trim();
      continue;
    }
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    out.push({ name: line.slice(0, idx).trim().toLowerCase(), value: line.slice(idx + 1).trim(), raw: line });
  }
  return out;
}

export function getHeader(headers: HeaderField[], name: string): string | undefined {
  return headers.find((h) => h.name === name)?.value;
}

export interface ContentType {
  type: string;
  params: Record<string, string>;
}

export function parseContentType(value: string | undefined): ContentType {
  if (!value) return { type: 'text/plain', params: {} };
  const parts: string[] = [];
  let cur = '';
  let quoted = false;
  for (const ch of value) {
    if (ch === '"') quoted = !quoted;
    if (ch === ';' && !quoted) {
      parts.push(cur);
      cur = '';
    } else cur += ch;
  }
  parts.push(cur);
  const type = (parts.shift() ?? '').trim().toLowerCase() || 'text/plain';
  const params: Record<string, string> = {};
  for (const p of parts) {
    const eq = p.indexOf('=');
    if (eq === -1) continue;
    const key = p.slice(0, eq).trim().toLowerCase();
    let val = p.slice(eq + 1).trim();
    if (val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1).replace(/\\(.)/g, '$1');
    params[key] = val;
  }
  return { type, params };
}

/**
 * Split a multipart body into its parts (exact bytes between delimiters; the CRLF preceding a delimiter
 * belongs to the delimiter as per RFC 2046). Input must be CRLF-normalised.
 */
export function splitMultipart(body: string, boundary: string): string[] {
  // Prepend CRLF so the first delimiter (at the very start of the body) matches like the others.
  const text = '\r\n' + body;
  const marker = '\r\n--' + boundary;
  const parts: string[] = [];
  let idx = findDelimiter(text, marker, 0);
  while (idx !== -1) {
    const after = idx + marker.length;
    if (text.startsWith('--', after)) break; // close-delimiter
    const lineEnd = text.indexOf('\r\n', after);
    if (lineEnd === -1) break;
    const next = findDelimiter(text, marker, lineEnd);
    if (next === -1) {
      parts.push(text.slice(lineEnd + 2));
      break;
    }
    parts.push(next === lineEnd ? '' : text.slice(lineEnd + 2, next));
    idx = next;
  }
  return parts;
}

/** Find a delimiter line: marker followed only by optional whitespace / "--" before the line end. */
function findDelimiter(text: string, marker: string, from: number): number {
  let idx = text.indexOf(marker, from);
  while (idx !== -1) {
    const after = idx + marker.length;
    const rest = text.slice(after, after + 80);
    if (/^(--)?[ \t]*(\r\n|$)/.test(rest)) return idx;
    idx = text.indexOf(marker, idx + 1);
  }
  return -1;
}

export function randomBoundary(prefix = 'am'): string {
  let s = '';
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  for (let i = 0; i < 24; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return `----${prefix}-${s}`;
}

/** Headers describing content (belong to the inner entity for PGP/MIME). */
export function isContentHeader(name: string): boolean {
  return name.startsWith('content-');
}
