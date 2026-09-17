/**
 * RTF -> sanitisable HTML + plain text, so .rtf attachments preview inline (and feed the AI) without downloading.
 *
 * Built on `rtf-stream-parser`:
 *  - Outlook/Exchange "encapsulated" RTF (\fromhtml / \fromtext) is de-encapsulated to its original HTML/text.
 *  - Everything else (Word, WordPad, TextEdit, LibreOffice...) is rendered from the token stream here:
 *    paragraphs, alignment/indent, bold/italic/underline/strike, super/subscript, font family & size,
 *    text/highlight colours, hyperlinks, tables, bullets, PNG/JPEG pictures, codepages and \uN unicode.
 *
 * Output is NOT trusted HTML - callers must run it through sanitize-html (see RTF_SANITIZE in extract.ts).
 */
import { TextDecoder } from 'node:util';
import { Tokenize, deEncapsulateSync } from 'rtf-stream-parser';
// Not re-exported from the package root, but part of its published dist.
import { recodeSymbolFontText } from 'rtf-stream-parser/dist/src/decode.js';

export interface RtfConversion {
  html: string;
  text: string;
  truncated: boolean;
}

const enum T {
  GROUP_START = 0,
  GROUP_END = 1,
  CONTROL = 2,
  TEXT = 3,
}

interface Token {
  type: T;
  word?: string;
  param?: number;
  data?: Buffer;
}

const MAX_HTML = 2_000_000;
const MAX_TEXT = 120_000;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_IMAGES_TOTAL = 12 * 1024 * 1024;
const MAX_TOKEN_BYTES = 32 * 1024 * 1024;

/* ------------- Codepages ------------- */

const CODEPAGE_LABEL: Record<number, string> = {
  874: 'windows-874',
  932: 'shift_jis',
  936: 'gbk',
  949: 'euc-kr',
  950: 'big5',
  1250: 'windows-1250',
  1251: 'windows-1251',
  1252: 'windows-1252',
  1253: 'windows-1253',
  1254: 'windows-1254',
  1255: 'windows-1255',
  1256: 'windows-1256',
  1257: 'windows-1257',
  1258: 'windows-1258',
  10000: 'macintosh',
  20866: 'koi8-r',
  28591: 'iso-8859-1',
  65001: 'utf-8',
};

/** \fcharsetN -> Windows codepage */
const CHARSET_CODEPAGE: Record<number, number> = {
  0: 1252,
  77: 10000,
  128: 932,
  129: 949,
  134: 936,
  136: 950,
  161: 1253,
  162: 1254,
  163: 1258,
  177: 1255,
  178: 1256,
  186: 1257,
  204: 1251,
  222: 874,
  238: 1250,
};

const decoderCache = new Map<number, TextDecoder>();
function decoderFor(codepage: number): TextDecoder {
  let dec = decoderCache.get(codepage);
  if (dec) return dec;
  try {
    dec = new TextDecoder(CODEPAGE_LABEL[codepage] ?? 'windows-1252');
  } catch {
    dec = new TextDecoder('windows-1252');
  }
  decoderCache.set(codepage, dec);
  return dec;
}

/** Decoder callback for rtf-stream-parser (it asks for encodings as "cp1252"). */
function decodeCp(buf: Buffer, enc: string): string {
  const cp = Number(String(enc).replace(/^cp/i, ''));
  return decoderFor(Number.isFinite(cp) ? cp : 1252).decode(buf);
}

/* ------------- Destinations ------------- */

/** Groups whose content is never shown. */
const SKIP_DESTINATIONS = new Set([
  'stylesheet', 'info', 'header', 'headerl', 'headerr', 'headerf', 'footer', 'footerl', 'footerr', 'footerf',
  'footnote', 'ftnsep', 'ftnsepc', 'ftncn', 'aftnsep', 'aftnsepc', 'aftncn', 'listtable', 'listoverridetable',
  'revtbl', 'rsidtbl', 'generator', 'xmlnstbl', 'themedata', 'colorschememapping', 'datastore', 'latentstyles',
  'pgdsctbl', 'mmathPr', 'object', 'objdata', 'objclass', 'nonshppict', 'bkmkstart', 'bkmkend', 'fldtype',
  'datafield', 'formfield', 'shpinst', 'sp', 'sn', 'sv', 'template', 'userprops', 'docvar', 'filetbl',
  'protusertbl', 'xform', 'panose', 'falt', 'fontemb', 'fontfile', 'leveltext', 'levelnumbers', 'pnseclvl',
  'atnid', 'atnauthor', 'annotation', 'atnref', 'atndate', 'private', 'wgrffmtfilter', 'passwordhash',
  'htmltag', 'mhtmltag', 'defchp', 'defpap', 'pgptbl', 'tc', 'tcn', 'xe', 'rxe', 'txe', 'pnseclvl', 'blipuid',
  'picprop', 'hl', 'hlloc', 'hlsrc', 'hlfr', 'upr', 'ud', 'category', 'comment', 'company', 'operator',
  'title', 'subject', 'author', 'manager', 'keywords', 'doccomm', 'hlinkbase', 'creatim', 'revtim', 'printim',
  'buptim', 'ebcstart', 'ebcend', 'fchars', 'lchars', 'pnstart', 'pntxta', 'pntxtb', 'oldcprops', 'oldpprops',
  'oldtprops', 'oldsprops', 'shpgrp', 'shprslt', 'do', 'dptxbxtext', 'factoidname', 'mmath',
]);

/** Optional (\*) destinations we still understand. */
const KNOWN_OPTIONAL = new Set(['fldinst', 'shppict', 'listtext', 'pntext', 'pn']);

/* ------------- State ------------- */

interface Fmt {
  b: boolean;
  i: boolean;
  ul: boolean;
  strike: boolean;
  sup: boolean;
  sub: boolean;
  hidden: boolean;
  caps: boolean;
  fs: number; // half-points, 0 = default
  cf: number; // colour table index, 0 = auto
  bg: number;
  font: number; // font table index, -1 = default
  link: string | null;
}

type Dest = 'normal' | 'skip' | 'fonttbl' | 'fontentry' | 'colortbl' | 'fldinst' | 'pict';

interface Group {
  dest: Dest;
  fmt: Fmt;
  uc: number;
  /** true for the very first token after `{` (destination word position) */
  fresh: boolean;
  optional: boolean;
  field: FieldCtx | null;
  pict: PictCtx | null;
}

interface FieldCtx {
  inst: string;
}

interface PictCtx {
  kind: 'png' | 'jpeg' | 'other';
  hex: string[];
  hexLen: number;
  bin: Buffer[];
  wgoal: number;
  hgoal: number;
  scalex: number;
  scaley: number;
}

interface FontEntry {
  name: string;
  codepage: number | null;
  symbol: boolean;
}

interface Para {
  align: '' | 'left' | 'center' | 'right' | 'justify';
  li: number; // twips
  fi: number; // twips
  intbl: boolean;
}

const defaultFmt = (): Fmt => ({ b: false, i: false, ul: false, strike: false, sup: false, sub: false, hidden: false, caps: false, fs: 0, cf: 0, bg: 0, font: -1, link: null });
const defaultPara = (): Para => ({ align: '', li: 0, fi: 0, intbl: false });

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const SPECIAL_CHARS: Record<string, string> = {
  emdash: '\u2014',
  endash: '\u2013',
  bullet: '\u2022',
  lquote: '\u2018',
  rquote: '\u2019',
  ldblquote: '\u201C',
  rdblquote: '\u201D',
  '~': '\u00A0',
  _: '\u2011',
  emspace: '\u2003',
  enspace: '\u2002',
  qmspace: '\u2005',
  zwj: '\u200D',
  zwnj: '\u200C',
  ltrmark: '\u200E',
  rtlmark: '\u200F',
  '{': '{',
  '}': '}',
  '\\': '\\',
};

class RtfRenderer {
  private stack: Group[] = [];
  private g: Group = { dest: 'normal', fmt: defaultFmt(), uc: 1, fresh: false, optional: false, field: null, pict: null };

  private defaultCodepage = 1252;
  private defaultFont = -1;
  private fonts = new Map<number, FontEntry>();
  private fontDefIndex = 0;
  private fontDefName = '';
  private fontDefCp: number | null = null;
  private fontDefSymbol = false;
  private colors: (string | null)[] = [];
  private colorR = -1;
  private colorG = -1;
  private colorB = -1;

  private para: Para = defaultPara();
  private runKey = '';
  private runFmt: Fmt = defaultFmt();
  private runText = '';
  private paraHtml = '';
  private paraText = '';

  private cellHtml = '';
  private cellText = '';
  private rowCells: string[] = [];
  private rowTexts: string[] = [];
  private tableRows: string[] = [];

  private out: string[] = [];
  private outLen = 0;
  private textOut: string[] = [];
  private textLen = 0;
  truncated = false;

  private pendingBytes: number[] = [];
  private pendingCp = 1252;
  private ucSkip = 0;
  private imageBytes = 0;

  handle(tok: Token) {
    if (this.truncated) return;
    switch (tok.type) {
      case T.GROUP_START:
        this.flushBytes();
        this.stack.push(this.g);
        this.g = { ...this.g, fmt: { ...this.g.fmt }, fresh: true, optional: false, field: this.g.field, pict: null };
        if (this.g.dest === 'fonttbl') this.startFontEntry();
        this.ucSkip = 0;
        return;
      case T.GROUP_END:
        this.flushBytes();
        this.endGroup();
        this.ucSkip = 0;
        return;
      case T.CONTROL:
        this.control(tok);
        return;
      case T.TEXT:
        this.g.fresh = false;
        if (tok.data) this.textBytes(tok.data);
        return;
    }
  }

  /* -- groups & destinations -- */

  private endGroup() {
    const closing = this.g;
    if (closing.dest === 'fontentry') this.commitFontEntry();
    if (closing.dest === 'pict' && closing.pict && (this.stack.at(-1)?.pict !== closing.pict)) this.emitPicture(closing.pict);
    const parent = this.stack.pop();
    if (!parent) return;
    // A field's instruction is parsed when its result starts; nothing to do on close besides restoring state.
    this.g = parent;
  }

  private enterDestination(word: string, optional: boolean): boolean {
    const g = this.g;
    if (g.dest === 'skip' || g.dest === 'fldinst' || g.dest === 'colortbl') return g.dest === 'skip';
    if (word === 'fonttbl') {
      g.dest = 'fonttbl';
      return true;
    }
    if (word === 'colortbl') {
      g.dest = 'colortbl';
      this.colors = [];
      this.colorR = this.colorG = this.colorB = -1;
      return true;
    }
    if (word === 'fldinst') {
      g.dest = 'fldinst';
      if (!g.field) g.field = { inst: '' };
      return true;
    }
    if (word === 'fldrslt') {
      const url = g.field ? parseHyperlink(g.field.inst) : null;
      if (url) g.fmt.link = url;
      g.dest = 'normal';
      return true;
    }
    if (word === 'field') {
      g.field = { inst: '' };
      return true;
    }
    if (word === 'pict') {
      g.dest = 'pict';
      g.pict = { kind: 'other', hex: [], hexLen: 0, bin: [], wgoal: 0, hgoal: 0, scalex: 100, scaley: 100 };
      return true;
    }
    if (SKIP_DESTINATIONS.has(word) || (optional && !KNOWN_OPTIONAL.has(word))) {
      g.dest = 'skip';
      return true;
    }
    return false;
  }

  /* -- controls -- */

  private control(tok: Token) {
    const word = tok.word ?? '';
    const param = tok.param;
    const g = this.g;

    if (word === '*') {
      g.optional = true;
      return;
    }

    // The first control word of a group (optionally after \*) may name a destination.
    if (g.fresh || g.optional) {
      const optional = g.optional;
      g.fresh = false;
      g.optional = false;
      if (this.enterDestination(word, optional)) return;
    }
    if (g.dest === 'skip') return;

    if (word === "'" ) {
      if (this.ucSkip > 0) {
        this.ucSkip--;
        return;
      }
      if (g.dest === 'pict') return;
      const byte = tok.data?.[0];
      if (byte !== undefined) this.pushByte(byte);
      return;
    }
    if (word === 'bin') {
      if (g.dest === 'pict' && g.pict && tok.data) g.pict.bin.push(tok.data);
      return;
    }
    if (word === 'u' && param !== undefined) {
      this.flushBytes();
      const cp = param < 0 ? param + 65536 : param;
      this.emitText(String.fromCharCode(cp));
      this.ucSkip = g.uc;
      return;
    }

    this.flushBytes();

    switch (g.dest) {
      case 'fonttbl':
      case 'fontentry':
        this.fontControl(word, param);
        return;
      case 'colortbl':
        if (word === 'red') this.colorR = param ?? 0;
        else if (word === 'green') this.colorG = param ?? 0;
        else if (word === 'blue') this.colorB = param ?? 0;
        return;
      case 'pict':
        this.pictControl(word, param);
        return;
      case 'fldinst':
        return;
    }

    const special = SPECIAL_CHARS[word];
    if (special !== undefined) {
      this.emitText(special);
      return;
    }

    const on = param === undefined || param !== 0;
    const fmt = g.fmt;
    switch (word) {
      /* document */
      case 'ansicpg':
        if (param) this.defaultCodepage = param;
        return;
      case 'mac':
        this.defaultCodepage = 10000;
        return;
      case 'pc':
      case 'pca':
        this.defaultCodepage = 1252;
        return;
      case 'deff':
        this.defaultFont = param ?? -1;
        return;
      case 'uc':
        g.uc = Math.max(0, param ?? 1);
        return;
      /* paragraphs & structure */
      case 'par':
      case 'sect':
      case '\n': // backslash + newline: paragraph break (Cocoa / TextEdit RTF)
      case '\r':
        this.endParagraph();
        return;
      case 'pard':
        this.para = defaultPara();
        return;
      case 'line':
        this.emitHtml('<br>', '\n');
        return;
      case 'tab':
        this.emitText('\t');
        return;
      case 'page':
        this.endParagraph();
        this.flushTable();
        this.pushBlock('<hr>', '\n');
        return;
      case 'ql':
        this.para.align = 'left';
        return;
      case 'qc':
        this.para.align = 'center';
        return;
      case 'qr':
        this.para.align = 'right';
        return;
      case 'qj':
        this.para.align = 'justify';
        return;
      case 'li':
        this.para.li = param ?? 0;
        return;
      case 'fi':
        this.para.fi = param ?? 0;
        return;
      case 'intbl':
        this.para.intbl = true;
        return;
      case 'cell':
      case 'nestcell':
        this.endCell();
        return;
      case 'row':
      case 'nestrow':
        this.endRow();
        return;
      /* character formatting */
      case 'plain':
        g.fmt = { ...defaultFmt(), link: fmt.link, font: this.defaultFont };
        return;
      case 'b':
        fmt.b = on;
        return;
      case 'i':
        fmt.i = on;
        return;
      case 'ul':
      case 'uld':
      case 'uldash':
      case 'uldb':
      case 'ulth':
      case 'ulw':
      case 'ulwave':
        fmt.ul = on;
        return;
      case 'ulnone':
        fmt.ul = false;
        return;
      case 'strike':
      case 'striked':
        fmt.strike = on;
        return;
      case 'super':
        fmt.sup = true;
        fmt.sub = false;
        return;
      case 'sub':
        fmt.sub = true;
        fmt.sup = false;
        return;
      case 'nosupersub':
        fmt.sup = fmt.sub = false;
        return;
      case 'v':
        fmt.hidden = on;
        return;
      case 'caps':
      case 'scaps':
        fmt.caps = on;
        return;
      case 'fs':
        fmt.fs = param ?? 0;
        return;
      case 'cf':
        fmt.cf = param ?? 0;
        return;
      case 'cb':
      case 'highlight':
      case 'chcbpat':
        fmt.bg = param ?? 0;
        return;
      case 'f':
        fmt.font = param ?? -1;
        return;
    }
  }

  /* -- fonts -- */

  private startFontEntry() {
    this.g.dest = 'fontentry';
    this.fontDefName = '';
    this.fontDefCp = null;
    this.fontDefSymbol = false;
  }

  private fontControl(word: string, param: number | undefined) {
    if (word === 'f') {
      if (this.g.dest === 'fonttbl' && this.fontDefName) this.commitFontEntry();
      this.fontDefIndex = param ?? 0;
    } else if (word === 'fcharset') {
      if (param === 2) this.fontDefSymbol = true;
      else if (param !== undefined && param !== 1 && CHARSET_CODEPAGE[param] !== undefined) this.fontDefCp = CHARSET_CODEPAGE[param];
    } else if (word === 'cpg' && param) {
      this.fontDefCp = param;
    }
  }

  private commitFontEntry() {
    const name = this.fontDefName.replace(/;\s*$/, '').trim();
    if (!this.fonts.has(this.fontDefIndex) || name) {
      this.fonts.set(this.fontDefIndex, { name, codepage: this.fontDefCp, symbol: this.fontDefSymbol || /^(symbol|wingdings|webdings)/i.test(name) });
    }
    this.fontDefName = '';
    this.fontDefCp = null;
    this.fontDefSymbol = false;
  }

  /* -- pictures -- */

  private pictControl(word: string, param: number | undefined) {
    const p = this.g.pict;
    if (!p) return;
    switch (word) {
      case 'pngblip':
        p.kind = 'png';
        return;
      case 'jpegblip':
        p.kind = 'jpeg';
        return;
      case 'emfblip':
      case 'wmetafile':
      case 'macpict':
      case 'dibitmap':
      case 'wbitmap':
      case 'pmmetafile':
        p.kind = 'other';
        return;
      case 'picwgoal':
        p.wgoal = param ?? 0;
        return;
      case 'pichgoal':
        p.hgoal = param ?? 0;
        return;
      case 'picscalex':
        p.scalex = param ?? 100;
        return;
      case 'picscaley':
        p.scaley = param ?? 100;
        return;
    }
  }

  private emitPicture(p: PictCtx) {
    if (p.kind === 'other') {
      this.emitHtml('<span style="color:#6b7280">[image]</span>', '[image]');
      return;
    }
    const data = p.bin.length ? Buffer.concat(p.bin) : Buffer.from(p.hex.join('').replace(/[^0-9a-f]/gi, ''), 'hex');
    if (!data.length || data.length > MAX_IMAGE_BYTES || this.imageBytes + data.length > MAX_IMAGES_TOTAL) {
      this.emitHtml('<span style="color:#6b7280">[image]</span>', '[image]');
      return;
    }
    this.imageBytes += data.length;
    const width = p.wgoal ? Math.round(((p.wgoal / 15) * p.scalex) / 100) : 0;
    const height = p.hgoal ? Math.round(((p.hgoal / 15) * p.scaley) / 100) : 0;
    const size = width && height ? ` width="${width}" height="${height}"` : '';
    this.emitHtml(`<img src="data:image/${p.kind};base64,${data.toString('base64')}" alt=""${size}>`, '');
  }

  /* -- text -- */

  private textBytes(data: Buffer) {
    const g = this.g;
    if (g.dest === 'pict') {
      if (g.pict && g.pict.hexLen < MAX_IMAGE_BYTES * 2 + 64) {
        const s = data.toString('latin1');
        g.pict.hex.push(s);
        g.pict.hexLen += s.length;
      }
      return;
    }
    let start = 0;
    if (this.ucSkip > 0) {
      start = Math.min(this.ucSkip, data.length);
      this.ucSkip -= start;
    }
    for (let i = start; i < data.length; i++) this.pushByte(data[i]);
  }

  private currentFont(): FontEntry | undefined {
    return this.fonts.get(this.g.fmt.font >= 0 ? this.g.fmt.font : this.defaultFont);
  }

  private currentCodepage(): number {
    const font = this.currentFont();
    // Symbol fonts: keep raw byte values (0-255) so they can be mapped through the font's glyph table.
    if (font?.symbol) return 28591;
    return font?.codepage ?? this.defaultCodepage;
  }

  private pushByte(byte: number) {
    const g = this.g;
    if (g.dest === 'skip' || g.dest === 'pict') return;
    const cp = g.dest === 'fontentry' || g.dest === 'fonttbl' || g.dest === 'colortbl' || g.dest === 'fldinst' ? this.defaultCodepage : this.currentCodepage();
    if (this.pendingBytes.length && cp !== this.pendingCp) this.flushBytes();
    this.pendingCp = cp;
    this.pendingBytes.push(byte);
    if (this.pendingBytes.length >= 8192) this.flushBytes();
  }

  private flushBytes() {
    if (!this.pendingBytes.length) return;
    const text = decoderFor(this.pendingCp).decode(Uint8Array.from(this.pendingBytes));
    this.pendingBytes = [];
    this.routeText(text);
  }

  private routeText(text: string) {
    const g = this.g;
    switch (g.dest) {
      case 'fonttbl':
      case 'fontentry': {
        const parts = text.split(';');
        for (let i = 0; i < parts.length; i++) {
          this.fontDefName += parts[i];
          if (i < parts.length - 1) this.commitFontEntry();
        }
        return;
      }
      case 'colortbl': {
        for (const ch of text) {
          if (ch !== ';') continue;
          this.colors.push(this.colorR < 0 ? null : `#${hex2(this.colorR)}${hex2(this.colorG)}${hex2(this.colorB)}`);
          this.colorR = this.colorG = this.colorB = -1;
        }
        return;
      }
      case 'fldinst':
        if (g.field) g.field.inst += text;
        return;
      case 'normal':
        this.emitText(text.replace(/[\r\n]/g, ''));
        return;
    }
  }

  /* -- output -- */

  private emitText(text: string) {
    if (!text || this.g.dest !== 'normal') return;
    const fmt = this.g.fmt;
    if (fmt.hidden) return;
    const font = this.currentFont();
    if (font?.symbol) text = recodeSymbol(text, font.name);
    if (fmt.caps) text = text.toUpperCase();
    const key = this.fmtKey(fmt);
    if (key !== this.runKey) {
      this.flushRun();
      this.runKey = key;
      this.runFmt = { ...fmt };
    }
    this.runText += text;
    this.paraText += text;
  }

  /** Inline HTML that isn't text (line breaks, images). */
  private emitHtml(html: string, text: string) {
    if (this.g.dest !== 'normal' && this.g.dest !== 'pict') return;
    this.flushRun();
    this.paraHtml += html;
    this.paraText += text;
  }

  private fmtKey(f: Fmt): string {
    return [f.b, f.i, f.ul, f.strike, f.sup, f.sub, f.fs, f.cf, f.bg, f.font, f.link].join('|');
  }

  private flushRun() {
    if (!this.runText) return;
    const f = this.runFmt;
    let html = esc(this.runText);
    const styles: string[] = [];
    const color = f.cf ? this.colors[f.cf] : null;
    const bg = f.bg ? this.colors[f.bg] : null;
    const font = this.fonts.get(f.font >= 0 ? f.font : this.defaultFont);
    if (color) styles.push(`color:${color}`);
    if (bg) styles.push(`background-color:${bg}`);
    if (f.fs && f.fs !== 24) styles.push(`font-size:${Math.max(6, Math.min(72, f.fs / 2))}pt`);
    if (font?.name && !font.symbol && /^[\w .'-]{1,48}$/.test(font.name)) styles.push(`font-family:'${font.name}'`);
    if (styles.length) html = `<span style="${styles.join(';')}">${html}</span>`;
    if (f.sup) html = `<sup>${html}</sup>`;
    if (f.sub) html = `<sub>${html}</sub>`;
    if (f.strike) html = `<s>${html}</s>`;
    if (f.ul) html = `<u>${html}</u>`;
    if (f.i) html = `<em>${html}</em>`;
    if (f.b) html = `<strong>${html}</strong>`;
    if (f.link) html = `<a href="${esc(f.link)}">${html}</a>`;
    this.paraHtml += html;
    this.runText = '';
  }

  private paragraphMarkup(): { html: string; text: string } {
    this.flushBytes();
    this.flushRun();
    const styles: string[] = ['margin:0 0 0.35em', 'white-space:pre-wrap'];
    const p = this.para;
    if (p.align && p.align !== 'left') styles.push(`text-align:${p.align}`);
    if (p.li > 0) styles.push(`margin-left:${Math.round(p.li / 15)}px`);
    if (p.fi) styles.push(`text-indent:${Math.round(p.fi / 15)}px`);
    const inner = this.paraHtml || '<br>';
    const html = `<p style="${styles.join(';')}">${inner}</p>`;
    const text = this.paraText;
    this.paraHtml = '';
    this.paraText = '';
    return { html, text };
  }

  private endParagraph() {
    const { html, text } = this.paragraphMarkup();
    if (this.para.intbl) {
      this.cellHtml += html;
      this.cellText += (this.cellText ? '\n' : '') + text;
      return;
    }
    this.flushTable();
    this.pushBlock(html, text + '\n');
  }

  private endCell() {
    if (this.paraHtml || this.runText || this.pendingBytes.length) {
      const { html, text } = this.paragraphMarkup();
      this.cellHtml += html;
      this.cellText += (this.cellText ? '\n' : '') + text;
    }
    this.rowCells.push(`<td style="border:1px solid #d1d5db;padding:4px 8px;vertical-align:top">${this.cellHtml || '<br>'}</td>`);
    this.rowTexts.push(this.cellText.replace(/\s+/g, ' ').trim());
    this.cellHtml = '';
    this.cellText = '';
  }

  private endRow() {
    if (this.cellHtml || this.paraHtml || this.runText) this.endCell();
    if (this.rowCells.length) {
      this.tableRows.push(`<tr>${this.rowCells.join('')}</tr>`);
      this.appendText(this.rowTexts.join(' | ') + '\n');
    }
    this.rowCells = [];
    this.rowTexts = [];
    this.para.intbl = false;
  }

  private flushTable() {
    if (this.rowCells.length) this.endRow();
    if (!this.tableRows.length) return;
    this.pushBlock(`<table style="border-collapse:collapse;margin:0.5em 0">${this.tableRows.join('')}</table>`, '');
    this.tableRows = [];
  }

  private pushBlock(html: string, text: string) {
    if (this.outLen + html.length > MAX_HTML) {
      this.truncated = true;
      return;
    }
    this.out.push(html);
    this.outLen += html.length;
    this.appendText(text);
  }

  private appendText(text: string) {
    if (this.textLen >= MAX_TEXT) return;
    this.textOut.push(text);
    this.textLen += text.length;
  }

  finish(): RtfConversion {
    this.flushBytes();
    if (this.paraHtml || this.runText) this.endParagraph();
    if (this.cellHtml || this.rowCells.length) this.endRow();
    this.flushTable();
    // Drop trailing empty paragraphs Word likes to add.
    while (this.out.length && /^<p[^>]*><br><\/p>$/.test(this.out[this.out.length - 1])) this.out.pop();
    return {
      html: `<div style="font-family:'Times New Roman',serif;font-size:12pt;line-height:1.4;color:#111318">${this.out.join('')}</div>`,
      text: this.textOut.join('').replace(/\n{3,}/g, '\n\n').trim().slice(0, MAX_TEXT),
      truncated: this.truncated,
    };
  }
}

function hex2(n: number): string {
  return Math.max(0, Math.min(255, n)).toString(16).padStart(2, '0');
}

function parseHyperlink(inst: string): string | null {
  const m = inst.match(/HYPERLINK\s+(?:\\l\s+)?"([^"]+)"/i) ?? inst.match(/HYPERLINK\s+(\S+)/i);
  if (!m) return null;
  const url = m[1].trim();
  return /^(https?:|mailto:)/i.test(url) ? url : null;
}

/** Symbol-font characters (raw bytes or U+F0xx private-use code points) -> real Unicode glyphs. */
function recodeSymbol(text: string, fontName: string): string {
  const bytes = text.replace(/[\uF000-\uF0FF]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xf000));
  const known = ['Symbol', 'Wingdings', 'Wingdings 2', 'Wingdings 3', 'Webdings'].find((n) => n.toLowerCase() === fontName.trim().toLowerCase());
  const mapped = known ? recodeSymbolFontText(bytes, known, 'keep') : undefined;
  // Unknown symbol fonts: the most common glyph in documents is the list bullet.
  return mapped ?? bytes.replace(/[\u00B7\u00A7]/g, '\u2022');
}

export function looksLikeRtf(buf: Buffer): boolean {
  // latin1 view of the first bytes; a UTF-8 BOM shows up as "\u00EF\u00BB\u00BF".
  return buf.subarray(0, 32).toString('latin1').replace(/^\u00EF\u00BB\u00BF/, '').trimStart().startsWith('{\\rtf');
}

function isEncapsulated(buf: Buffer): boolean {
  const head = buf.subarray(0, 4096).toString('latin1');
  return /\\fromhtml1|\\fromtext/.test(head);
}

/** Tokenise synchronously, feeding each token to `onToken` (same technique rtf-stream-parser's deEncapsulateSync uses). */
function tokenizeSync(buf: Buffer, onToken: (t: Token) => void) {
  const tokenizer = new Tokenize({ maxTokenSize: MAX_TOKEN_BYTES });
  const onError = (err?: unknown) => {
    if (err) throw err;
  };
  tokenizer.push = (token: unknown) => {
    if (token) onToken(token as Token);
    return true;
  };
  tokenizer._transform(buf, undefined, onError);
  tokenizer._flush(onError);
}

export function convertRtf(buf: Buffer): RtfConversion {
  if (isEncapsulated(buf)) {
    try {
      const result = deEncapsulateSync(buf, { decode: decodeCp, mode: 'either', maxTokenSize: MAX_TOKEN_BYTES });
      const body = typeof result.text === 'string' ? result.text : decodeCp(result.text, 'cp1252');
      if (result.mode === 'html') {
        return { html: body.slice(0, MAX_HTML), text: htmlishToText(body), truncated: body.length > MAX_HTML };
      }
      const html = body
        .split(/\r?\n/)
        .map((line) => `<p style="margin:0 0 0.35em;white-space:pre-wrap">${esc(line) || '<br>'}</p>`)
        .join('');
      return { html: html.slice(0, MAX_HTML), text: body.slice(0, MAX_TEXT), truncated: html.length > MAX_HTML };
    } catch {
      /* fall through to the renderer */
    }
  }
  const renderer = new RtfRenderer();
  tokenizeSync(buf, (t) => renderer.handle(t));
  return renderer.finish();
}

function htmlishToText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_TEXT);
}
