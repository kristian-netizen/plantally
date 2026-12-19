// PlanTally: render an Estimate (engine/estimate.ts) as a bill of
// quantities (xlsx + PDF) and a customer quote PDF. Added in the PlanTally
// fork of pdf2takeoff (Apache-2.0); not part of upstream.

import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { money, unitText, type Estimate, type EstimateSpec } from '../engine/estimate.ts';

const A4: [number, number] = [595.28, 841.89];
const M = 40;
const INK = rgb(0.1, 0.1, 0.12);
const MUTED = rgb(0.42, 0.42, 0.46);
const RULE = rgb(0.82, 0.82, 0.85);
const BAND = rgb(0.95, 0.95, 0.96);

/** pdf-lib's standard fonts only encode WinAnsi: swap what they can't print. */
function safe(s: string): string {
  return s
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[^\x20-\x7e\u00a0-\u00ff]/g, '');
}

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  for (const para of safe(text).split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/)) {
      const tryLine = line ? line + ' ' + word : word;
      if (font.widthOfTextAtSize(tryLine, size) <= width) line = tryLine;
      else {
        if (line) out.push(line);
        line = word;
      }
    }
    out.push(line);
  }
  return out;
}

interface Col { key: string; title: string; width: number; align?: 'left' | 'right' }

class Doc {
  pdf!: PDFDocument;
  font!: PDFFont;
  bold!: PDFFont;
  page!: PDFPage;
  y = 0;
  pages: PDFPage[] = [];
  private title: string;
  private spec: EstimateSpec;
  constructor(title: string, spec: EstimateSpec) {
    this.title = title;
    this.spec = spec;
  }
  async init() {
    this.pdf = await PDFDocument.create();
    this.pdf.setTitle(this.title);
    this.pdf.setProducer('PlanTally');
    this.font = await this.pdf.embedFont(StandardFonts.Helvetica);
    this.bold = await this.pdf.embedFont(StandardFonts.HelveticaBold);
    this.newPage();
  }
  newPage() {
    this.page = this.pdf.addPage(A4);
    this.pages.push(this.page);
    this.y = A4[1] - M;
  }
  ensure(h: number, onBreak?: () => void) {
    if (this.y - h < M + 24) {
      this.newPage();
      onBreak?.();
    }
  }
  text(s: string, x: number, size = 9, font = this.font, color = INK) {
    this.page.drawText(safe(s), { x, y: this.y, size, font, color });
  }
  right(s: string, xRight: number, size = 9, font = this.font, color = INK) {
    const t = safe(s);
    this.page.drawText(t, { x: xRight - font.widthOfTextAtSize(t, size), y: this.y, size, font, color });
  }
  rule(color = RULE) {
    this.page.drawLine({ start: { x: M, y: this.y }, end: { x: A4[0] - M, y: this.y }, thickness: 0.6, color });
  }
  header(kind: string) {
    const b = this.spec.business;
    this.text(b.name, M, 16, this.bold);
    this.right(kind, A4[0] - M, 16, this.bold);
    this.y -= 14;
    const left = [b.abn ? 'ABN ' + b.abn : '', b.licence ? 'Licence ' + b.licence : '', b.address ?? '', [b.phone, b.email].filter(Boolean).join('  ')].filter(Boolean);
    const j = this.spec.job;
    const rightLines = [j.reference ? 'Ref ' + j.reference : '', j.date ? 'Date ' + j.date : '', j.valid_days ? 'Valid for ' + j.valid_days + ' days' : ''].filter(Boolean);
    const n = Math.max(left.length, rightLines.length);
    for (let i = 0; i < n; i++) {
      if (left[i]) this.text(left[i], M, 8.5, this.font, MUTED);
      if (rightLines[i]) this.right(rightLines[i], A4[0] - M, 8.5, this.font, MUTED);
      this.y -= 11;
    }
    this.y -= 6;
    this.rule();
    this.y -= 16;
    const c = this.spec.customer;
    this.text('Prepared for', M, 8, this.bold, MUTED);
    this.text('Job', 300, 8, this.bold, MUTED);
    this.y -= 12;
    const cl = [c.name, c.address ?? '', c.email ?? ''].filter(Boolean);
    const jl = [j.name, j.address ?? ''].filter(Boolean);
    for (let i = 0; i < Math.max(cl.length, jl.length); i++) {
      if (cl[i]) this.text(cl[i], M, 9.5, i === 0 ? this.bold : this.font);
      if (jl[i]) this.text(jl[i], 300, 9.5, i === 0 ? this.bold : this.font);
      this.y -= 12;
    }
    this.y -= 10;
  }
  table(cols: Col[], rows: Record<string, string>[], opts: { band?: (r: Record<string, string>) => boolean; boldRow?: (r: Record<string, string>) => boolean } = {}) {
    const xs: number[] = [];
    let x = M;
    for (const c of cols) { xs.push(x); x += c.width; }
    const head = () => {
      this.page.drawRectangle({ x: M, y: this.y - 4, width: A4[0] - 2 * M, height: 15, color: BAND });
      cols.forEach((c, i) => (c.align === 'right' ? this.right(c.title, xs[i] + c.width - 4, 8, this.bold, MUTED) : this.text(c.title, xs[i] + 3, 8, this.bold, MUTED)));
      this.y -= 16;
    };
    head();
    for (const r of rows) {
      const wrapped = cols.map((c) => (c.align === 'right' ? [safe(r[c.key] ?? '')] : wrap(r[c.key] ?? '', this.font, 8.5, c.width - 8)));
      const h = Math.max(...wrapped.map((w) => w.length)) * 10.5 + 4;
      this.ensure(h, head);
      if (opts.band?.(r)) this.page.drawRectangle({ x: M, y: this.y - h + 9, width: A4[0] - 2 * M, height: h, color: BAND });
      const f = opts.boldRow?.(r) ? this.bold : this.font;
      wrapped.forEach((lines, i) => {
        const c = cols[i];
        lines.forEach((ln, k) => {
          const yy = this.y - k * 10.5;
          if (c.align === 'right') {
            const w = f.widthOfTextAtSize(ln, 8.5);
            this.page.drawText(ln, { x: xs[i] + c.width - 4 - w, y: yy, size: 8.5, font: f, color: INK });
          } else this.page.drawText(ln, { x: xs[i] + 3, y: yy, size: 8.5, font: f, color: INK });
        });
      });
      this.y -= h;
    }
  }
  totals(e: Estimate) {
    this.ensure(80);
    this.y -= 4;
    this.rule();
    this.y -= 16;
    const xL = A4[0] - M - 210;
    const row = (label: string, value: string, b = false) => {
      this.text(label, xL, b ? 11 : 9.5, b ? this.bold : this.font);
      this.right(value, A4[0] - M, b ? 11 : 9.5, b ? this.bold : this.font);
      this.y -= b ? 16 : 13;
    };
    row('Subtotal (ex GST)', money(e.subtotal));
    row(`GST ${e.gst_pct}%`, money(e.gst));
    row('Total (inc GST)', money(e.total), true);
    if (e.deposit_pct) row(`Deposit ${e.deposit_pct}% to book in`, money(e.deposit));
    this.y -= 8;
  }
  list(title: string, items: string[] | undefined) {
    if (!items?.length) return;
    this.ensure(30);
    this.text(title, M, 9.5, this.bold);
    this.y -= 13;
    for (const it of items) {
      const lines = wrap(it, this.font, 8.5, A4[0] - 2 * M - 12);
      this.ensure(lines.length * 10.5 + 2);
      lines.forEach((ln, k) => {
        if (k === 0) this.text('-', M + 2, 8.5);
        this.text(ln, M + 12, 8.5);
        this.y -= 10.5;
      });
    }
    this.y -= 8;
  }
  async finish(footer: string) {
    const n = this.pages.length;
    this.pages.forEach((p, i) => {
      p.drawText(safe(`${footer}  -  page ${i + 1} of ${n}`), { x: M, y: 22, size: 7.5, font: this.font, color: MUTED });
    });
    return this.pdf.save();
  }
}

const qty = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

/** The bill of quantities as a PDF: every line, its source, section subtotals and the totals. */
export async function boqPdf(spec: EstimateSpec, e: Estimate): Promise<Uint8Array> {
  const d = new Doc(`Bill of quantities - ${spec.job.name}`, spec);
  await d.init();
  d.header('Bill of Quantities');
  const cols: Col[] = [
    { key: 'no', title: 'Item', width: 36 },
    { key: 'desc', title: 'Description', width: 175 },
    { key: 'qty', title: 'Qty', width: 46, align: 'right' },
    { key: 'unit', title: 'Unit', width: 34 },
    { key: 'rate', title: 'Rate', width: 62, align: 'right' },
    { key: 'amount', title: 'Amount', width: 72, align: 'right' },
    { key: 'src', title: 'Source', width: 90 },
  ];
  const rows: Record<string, string>[] = [];
  for (const s of e.sections) {
    rows.push({ no: '', desc: s.name.toUpperCase(), qty: '', unit: '', rate: '', amount: '', src: '', _section: '1' });
    for (const l of s.lines) {
      rows.push({ no: l.no, desc: l.description + (l.waste_pct ? ` (incl. ${l.waste_pct}% waste)` : ''), qty: qty(l.quantity), unit: unitText(l.unit), rate: money(l.rate!), amount: money(l.amount!), src: l.source });
    }
    rows.push({ no: '', desc: `Subtotal ${s.name}`, qty: '', unit: '', rate: '', amount: money(s.subtotal), src: '', _sub: '1' });
  }
  d.table(cols, rows, { band: (r) => r._section === '1', boldRow: (r) => r._section === '1' || r._sub === '1' });
  d.totals(e);
  if (e.unpriced.length) {
    d.list('Not priced (no rate, unit mismatch or no quantity)', e.unpriced.map((l) => `${l.description}: ${l.flags.join('; ')}`));
  }
  d.list('On the plans, not in the scope (not priced)', spec.not_in_scope);
  d.list('Assumptions', spec.assumptions);
  d.list('Questions', spec.questions);
  return d.finish(`${spec.business.name} - ${spec.job.name} - bill of quantities`);
}

/** The customer quote: lines or section totals, GST, deposit, inclusions and terms. */
export async function quotePdf(spec: EstimateSpec, e: Estimate): Promise<Uint8Array> {
  const d = new Doc(`Quote - ${spec.job.name}`, spec);
  await d.init();
  d.header('Quote');
  if (spec.quote_detail === 'sections') {
    d.table(
      [{ key: 'desc', title: 'Scope', width: 400 }, { key: 'amount', title: 'Amount (ex GST)', width: 115, align: 'right' }],
      e.sections.map((s) => ({ desc: s.name, amount: money(s.subtotal) })),
    );
  } else {
    const rows: Record<string, string>[] = [];
    for (const s of e.sections) {
      rows.push({ desc: s.name.toUpperCase(), qty: '', unit: '', rate: '', amount: '', _section: '1' });
      for (const l of s.lines) rows.push({ desc: l.description, qty: qty(l.quantity), unit: unitText(l.unit), rate: money(l.rate!), amount: money(l.amount!) });
    }
    d.table(
      [
        { key: 'desc', title: 'Description', width: 255 },
        { key: 'qty', title: 'Qty', width: 55, align: 'right' },
        { key: 'unit', title: 'Unit', width: 40 },
        { key: 'rate', title: 'Rate', width: 75, align: 'right' },
        { key: 'amount', title: 'Amount', width: 90, align: 'right' },
      ],
      rows,
      { band: (r) => r._section === '1', boldRow: (r) => r._section === '1' },
    );
  }
  d.totals(e);
  d.list('Not included', [...(spec.exclusions ?? []), ...(spec.not_in_scope ?? [])]);
  d.list('Assumptions', spec.assumptions);
  d.list('Terms', spec.terms);
  return d.finish(`${spec.business.name} - quote for ${spec.job.name}`);
}

/** The BOQ as an editable workbook: amounts and totals are live formulas. */
export async function boqXlsx(spec: EstimateSpec, e: Estimate): Promise<Uint8Array> {
  const XLSX = await import('xlsx');
  type Cell = { v: string | number; t?: string; f?: string; z?: string };
  const aoa: (Cell | null)[][] = [];
  const s = (v: string): Cell => ({ v, t: 's' });
  const n = (v: number, z?: string): Cell => ({ v, t: 'n', ...(z ? { z } : {}) });
  const MONEY = '$#,##0.00';
  aoa.push([s(spec.business.name)], [s('Bill of quantities: ' + spec.job.name)], [s(spec.job.address ?? '')], []);
  aoa.push(['Item', 'Code', 'Description', 'Measured', 'Waste %', 'Qty', 'Unit', 'Rate', 'Amount', 'Source'].map(s));
  const subRefs: string[] = [];
  for (const sec of e.sections) {
    aoa.push([null, null, s(sec.name.toUpperCase())]);
    const first = aoa.length + 1;
    for (const l of sec.lines) {
      const r = aoa.length + 1;
      aoa.push([s(l.no), s(l.code), s(l.description), l.measured === null ? null : n(l.measured), n(l.waste_pct), n(l.quantity), s(unitText(l.unit)), n(l.rate!, MONEY), { v: l.amount!, t: 'n', f: `ROUND(F${r}*H${r},2)`, z: MONEY }, s(l.source)]);
    }
    const last = aoa.length;
    const r = aoa.length + 1;
    aoa.push([null, null, s('Subtotal ' + sec.name), null, null, null, null, null, { v: sec.subtotal, t: 'n', f: `SUM(I${first}:I${last})`, z: MONEY }]);
    subRefs.push(`I${r}`);
  }
  aoa.push([]);
  const rs = aoa.length + 1;
  aoa.push([null, null, s('Subtotal (ex GST)'), null, null, null, null, null, { v: e.subtotal, t: 'n', f: subRefs.length ? subRefs.join('+') : '0', z: MONEY }]);
  aoa.push([null, null, s(`GST ${e.gst_pct}%`), null, null, null, null, null, { v: e.gst, t: 'n', f: `ROUND(I${rs}*${e.gst_pct / 100},2)`, z: MONEY }]);
  aoa.push([null, null, s('Total (inc GST)'), null, null, null, null, null, { v: e.total, t: 'n', f: `I${rs}+I${rs + 1}`, z: MONEY }]);
  const ws = XLSX.utils.aoa_to_sheet(aoa as unknown as unknown[][]);
  ws['!cols'] = [{ wch: 7 }, { wch: 10 }, { wch: 44 }, { wch: 10 }, { wch: 8 }, { wch: 9 }, { wch: 6 }, { wch: 11 }, { wch: 13 }, { wch: 40 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'BOQ');
  if (e.unpriced.length) {
    const u = XLSX.utils.aoa_to_sheet([['Item', 'Description', 'Qty', 'Unit', 'Why not priced'], ...e.unpriced.map((l) => [l.no, l.description, l.quantity, unitText(l.unit), l.flags.join('; ')])]);
    XLSX.utils.book_append_sheet(wb, u, 'Not priced');
  }
  return new Uint8Array(XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer);
}
