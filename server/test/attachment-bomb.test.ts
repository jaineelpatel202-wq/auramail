import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deflateRawSync } from 'node:zlib';
import { extractAttachment, assertSafeArchive, declaredInflatedSize, ArchiveTooLargeError } from '../src/services/attachments/extract';

/** Minimal single-entry ZIP whose one file inflates to `size` bytes. */
function zipBomb(name: string, size: number): Buffer {
  const raw = Buffer.alloc(size, 0x20);
  const deflated = deflateRawSync(raw, { level: 9 });
  const crc = 0;
  const nameBuf = Buffer.from(name);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8); // deflate
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(deflated.length, 18);
  local.writeUInt32LE(size, 22);
  local.writeUInt16LE(nameBuf.length, 26);
  const localPart = Buffer.concat([local, nameBuf, deflated]);

  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(deflated.length, 20);
  central.writeUInt32LE(size, 24); // uncompressed size
  central.writeUInt16LE(nameBuf.length, 28);
  const centralPart = Buffer.concat([central, nameBuf]);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(centralPart.length, 12);
  eocd.writeUInt32LE(localPart.length, 16);
  return Buffer.concat([localPart, centralPart, eocd]);
}

test('a zip bomb is refused before any office parser sees it', async () => {
  const bomb = zipBomb('word/document.xml', 400 * 1024 * 1024);
  assert.ok(bomb.length < 1_000_000, `bomb is small on disk (${bomb.length} bytes)`);
  assert.equal(declaredInflatedSize(bomb), 400 * 1024 * 1024);
  assert.throws(() => assertSafeArchive(bomb, 'document'), ArchiveTooLargeError);

  // …and through the real entry point, for both .docx and .xlsx, without exhausting memory
  const before = process.memoryUsage().heapUsed;
  for (const [filename, contentType] of [
    ['bomb.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    ['bomb.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  ] as const) {
    const res = await extractAttachment(bomb, filename, contentType);
    assert.ok(!res.text.trim(), `${filename} yields no text`);
  }
  const grew = (process.memoryUsage().heapUsed - before) / 1_048_576;
  assert.ok(grew < 200, `heap grew by ${grew.toFixed(0)} MB, expected the bomb to be refused`);
});

test('ordinary office files still open', async () => {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet('Data').addRow(['Invoice', 2231]);
  const xlsx = Buffer.from(await wb.xlsx.writeBuffer());
  assert.ok((declaredInflatedSize(xlsx) ?? 0) > 0);
  assert.doesNotThrow(() => assertSafeArchive(xlsx, 'spreadsheet'));
  const res = await extractAttachment(xlsx, 'book.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  assert.match(res.text, /Invoice/);
});
