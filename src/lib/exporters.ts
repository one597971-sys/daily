import JSZip from 'jszip';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { cell } from './format';
type Row = Record<string, unknown>;
export interface Sheet { title: string; subtitle: string; columns: string[]; rows: Row[]; file: string }

function save(blob: Blob, name: string) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
// leading = + - @ in text (e.g. a customer name from an SMS) must not run as a spreadsheet formula
const safe = (v: unknown) => (typeof v === 'string' && /^[=+\-@\t]/.test(v) ? "'" + v : v ?? '');
export function csv(s: Sheet) {
  const q = (v: unknown) => `"${String(safe(v)).replace(/"/g, '""')}"`;
  const lines = [[s.title], [s.subtitle], [], s.columns, ...s.rows.map((r) => s.columns.map((c) => r[c]))];
  save(new Blob(['﻿' + lines.map((l) => l.map(q).join(',')).join('\r\n')], { type: 'text/csv' }), s.file + '.csv');
}
export async function xlsx(s: Sheet) {
  const esc = (v: unknown) => String(v ?? '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const c = (v: unknown, bold = false) => typeof v === 'number' ? `<c><v>${v}</v></c>` : `<c t="inlineStr"${bold ? ' s="1"' : ''}><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
  const data = [[c(s.title, true)], [c(s.subtitle)], [], s.columns.map((h) => c(h, true)), ...s.rows.map((r) => s.columns.map((k) => c(r[k])))];
  const ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const ct = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
  const z = new JSZip();
  z.file('[Content_Types].xml', `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${ct}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${ct}.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="${ct}.styles+xml"/></Types>`);
  z.file('_rels/.rels', `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  z.file('xl/workbook.xml', `<workbook ${ns} xmlns:r="${rel}"><sheets><sheet name="Report" sheetId="1" r:id="r1"/></sheets></workbook>`);
  z.file('xl/_rels/workbook.xml.rels', `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="r2" Type="${rel}/styles" Target="styles.xml"/></Relationships>`);
  z.file('xl/styles.xml', `<styleSheet ${ns}><fonts count="2"><font/><font><b/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf/><xf fontId="1" applyFont="1"/></cellXfs></styleSheet>`);
  z.file('xl/worksheets/sheet1.xml', `<worksheet ${ns}><sheetFormatPr defaultRowHeight="15"/><cols><col min="1" max="${s.columns.length}" width="18" customWidth="1"/></cols><sheetData>${data.map((r) => `<row>${r.join('')}</row>`).join('')}</sheetData></worksheet>`);
  save(await z.generateAsync({ type: 'blob', mimeType: ct + '.sheet' }), s.file + '.xlsx');
}
export async function pdf(s: Sheet) {
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const W = 842, H = 595, M = 32, size = 8, colW = (W - 2 * M) / s.columns.length;
  const clean = (t: string) => t.replace(/−/g, '-').replace(/\s+/g, ' ').replace(/[^\x20-\x7e\xa0-\xff]/g, '?');
  const wrap = (t: string, f = font) => {
    const out: string[] = []; let line = '';
    for (const ch of clean(t)) { if (f.widthOfTextAtSize(line + ch, size) > colW - 6) { out.push(line); line = ch; } else line += ch; }
    return [...out, line];
  };
  let page = doc.addPage([W, H]), y = H - M;
  const row = (vals: string[], f = font) => {
    const cells = vals.map((v) => wrap(v, f)), h = Math.max(...cells.map((c) => c.length)) * 10 + 4;
    if (y - h < M) { page = doc.addPage([W, H]); y = H - M; if (f === font) row(s.columns, bold); }
    cells.forEach((c, i) => c.forEach((t, j) => page.drawText(t, { x: M + i * colW, y: y - 9 - j * 10, size, font: f })));
    y -= h; page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.4, color: rgb(0.82, 0.84, 0.83) });
  };
  page.drawText(clean(s.title), { x: M, y: y - 14, size: 15, font: bold, color: rgb(0.04, 0.3, 0.2) });
  page.drawText(clean(s.subtitle), { x: M, y: y - 29, size: 9, font }); y -= 40;
  row(s.columns, bold);
  for (const r of s.rows) row(s.columns.map((c) => cell(c, r[c])));
  save(new Blob([await doc.save() as BlobPart], { type: 'application/pdf' }), s.file + '.pdf');
}
