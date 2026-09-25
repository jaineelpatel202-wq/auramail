/**
 * A streaming ZIP writer, in about a hundred lines.
 *
 * An export of a large mailbox is hundreds of megabytes of text. Buffering that to build an archive would hold
 * the lot in memory for as long as the download takes, so entries are deflated and written as they are produced
 * and nothing but the central directory is kept — a few dozen bytes per file.
 *
 * Only what the format needs: deflate (method 8), no encryption, no zip64. A 4GB export would overflow the
 * 32-bit fields, so `addFile` refuses past that rather than writing an archive that silently unpacks wrong.
 */
import { deflateRaw } from 'node:zlib';
import { promisify } from 'node:util';
import type { Writable } from 'node:stream';

const deflate = promisify(deflateRaw);

/** ZIP counts sizes and offsets in 32 bits. Past this an archive needs zip64, which this writer does not do. */
const LIMIT = 0xffffffff;

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** MS-DOS date and time, which is what the format stores. Seconds have two-second resolution; that is the format. */
function dosStamp(at: Date): { date: number; time: number } {
  return {
    date: (((at.getFullYear() - 1980) & 0x7f) << 9) | ((at.getMonth() + 1) << 5) | at.getDate(),
    time: (at.getHours() << 11) | (at.getMinutes() << 5) | (at.getSeconds() >> 1),
  };
}

interface Entry {
  name: Buffer;
  crc: number;
  compressed: number;
  raw: number;
  offset: number;
  date: number;
  time: number;
}

export class ZipWriter {
  private entries: Entry[] = [];
  private offset = 0;
  private finished = false;

  constructor(
    private out: Writable,
    /** Passed in rather than read from the clock, so an export can be reproduced. */
    private at: Date,
  ) {}

  private async write(buf: Buffer) {
    if (!this.out.write(buf)) await new Promise<void>((r) => this.out.once('drain', r));
    this.offset += buf.length;
  }

  /** Add one file. `body` is deflated here, so the caller can hand over a chapter at a time and forget it. */
  async addFile(path: string, body: string | Buffer) {
    if (this.finished) throw new Error('zip already finished');
    const raw = Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8');
    const name = Buffer.from(path.replace(/\\/g, '/'), 'utf8');
    const packed = await deflate(raw, { level: 6 });
    if (raw.length > LIMIT || this.offset + packed.length > LIMIT) throw new Error('export too large for a zip32 archive');

    const { date, time } = dosStamp(this.at);
    const crc = crc32(raw);
    this.entries.push({ name, crc, compressed: packed.length, raw: raw.length, offset: this.offset, date, time });

    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); // local file header
    head.writeUInt16LE(20, 4); // version needed: 2.0, deflate
    head.writeUInt16LE(0x0800, 6); // flag: names and comments are UTF-8
    head.writeUInt16LE(8, 8); // method: deflate
    head.writeUInt16LE(time, 10);
    head.writeUInt16LE(date, 12);
    head.writeUInt32LE(crc, 14);
    head.writeUInt32LE(packed.length, 18);
    head.writeUInt32LE(raw.length, 22);
    head.writeUInt16LE(name.length, 26);
    await this.write(head);
    await this.write(name);
    await this.write(packed);
  }

  /** Write the central directory. Nothing may be added afterwards. */
  async finish() {
    if (this.finished) return;
    this.finished = true;
    const start = this.offset;
    for (const e of this.entries) {
      const rec = Buffer.alloc(46);
      rec.writeUInt32LE(0x02014b50, 0); // central directory header
      rec.writeUInt16LE(20, 4); // version made by
      rec.writeUInt16LE(20, 6); // version needed
      rec.writeUInt16LE(0x0800, 8);
      rec.writeUInt16LE(8, 10);
      rec.writeUInt16LE(e.time, 12);
      rec.writeUInt16LE(e.date, 14);
      rec.writeUInt32LE(e.crc, 16);
      rec.writeUInt32LE(e.compressed, 20);
      rec.writeUInt32LE(e.raw, 24);
      rec.writeUInt16LE(e.name.length, 28);
      rec.writeUInt32LE(e.offset, 42);
      await this.write(rec);
      await this.write(e.name);
    }
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0); // end of central directory
    end.writeUInt16LE(this.entries.length, 8);
    end.writeUInt16LE(this.entries.length, 10);
    end.writeUInt32LE(this.offset - start, 12);
    end.writeUInt32LE(start, 16);
    await this.write(end);
  }

  get count() {
    return this.entries.length;
  }
}
