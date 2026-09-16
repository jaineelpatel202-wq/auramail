import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { extractAttachment, detectKind, inlineSafe } from './extract';
import { attachmentFacts } from '../ai/engine/analyze';
import { trimAttachmentText } from '../ai/text';

async function main() {
  // xlsx
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Budget');
  ws.addRow(['Item', 'Owner', 'Amount (USD)']);
  ws.addRow(['Design sprint', 'Priya', 12000]);
  ws.addRow(['Backend build', 'Alex', 28000]);
  ws.addRow(['Total', '', { formula: 'C2+C3', result: 40000 }]);
  wb.addWorksheet('Notes').addRow(['hello']);
  const xbuf = Buffer.from(await wb.xlsx.writeBuffer());
  const x = await extractAttachment(xbuf, 'budget.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  console.log('XLSX', x.preview.kind, JSON.stringify(x.preview.sheets), '\n text:', JSON.stringify(x.text), '\n facts:', attachmentFacts('budget.xlsx', x.text)?.sentences);

  // docx (minimal package)
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file('word/document.xml', '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Statement of Work</w:t></w:r></w:p><w:p><w:r><w:t>Total fee: $18,500 payable within 30 days. Start date: 1 October 2026.</w:t></w:r></w:p></w:body></w:document>');
  const dbuf = await zip.generateAsync({ type: 'nodebuffer' });
  const d = await extractAttachment(dbuf, 'sow.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  console.log('DOCX', d.preview.kind, d.preview.html, '\n text:', JSON.stringify(d.text), '\n facts:', attachmentFacts('sow.docx', d.text)?.sentences);

  // pdf (hand-built, one page of text)
  const content = 'BT /F1 18 Tf 50 750 Td (Invoice INV-555 Amount due: $1,240.00 Due date: 5 October) Tj ET';
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => { offsets.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  const t0 = Date.now();
  const p = await extractAttachment(Buffer.from(pdf, 'latin1'), 'inv.pdf', 'application/pdf');
  console.log('PDF', p.preview.kind, JSON.stringify(p.text), Date.now() - t0, 'ms', '\n facts:', attachmentFacts('inv.pdf', p.text)?.sentences);

  // html / svg / json / eml / unknown
  const h = await extractAttachment(Buffer.from('<html><body><script>alert(1)</script><h1 onclick="x()">Hi</h1><img src="https://track.er/p.gif"><p>Total: $5</p></body></html>'), 'page.html', 'text/html');
  console.log('HTML', h.preview.kind, h.preview.html, JSON.stringify(h.text));
  console.log('JSON', JSON.stringify((await extractAttachment(Buffer.from('{"a":1,"b":[1,2]}'), 'data.json', 'application/json')).preview));
  console.log('kinds', ['x.svg:image/svg+xml', 'x.bin:application/octet-stream', 'x.eml:message/rfc822', 'x.ics:text/calendar', 'x.tsv:text/plain', 'x.png:image/png', 'x.xml:text/xml'].map((s) => { const [f, c] = s.split(':'); return `${f}=${detectKind(f, c)}/${inlineSafe(f, c) ? 'inline' : 'download'}`; }).join(' '));
  const long = 'Intro paragraph. '.repeat(400) + '\n' + Array.from({ length: 200 }, (_, i) => `Line ${i} filler text without numbers here`).join('\n') + '\nGrand total: $99,000\nDue date: 1 Dec';
  const trimmed = trimAttachmentText(long, 4000);
  console.log('TRIM', trimmed.length, trimmed.includes('Grand total: $99,000'), trimmed.includes('Due date: 1 Dec'));
}
main().catch((e) => { console.error(e); process.exit(1); });
