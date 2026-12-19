// PlanTally estimate engine (added in the PlanTally fork of pdf2takeoff,
// Apache-2.0; not part of upstream). Turns measured quantities plus the
// owner's own rate card into a priced bill of quantities: waste, markup,
// GST and deposit, all in integer cents so the lines always add up to the
// totals. Pure data: hosts render the BOQ and quote (xlsx / PDF).
//
// Rules this module keeps:
// - a rate comes only from the rate card or the line itself, never guessed;
//   a line with no rate is listed as unpriced and left out of the totals
// - a measured quantity's unit must match its rate's unit (m, m2, m3, each)
// - every line keeps where its quantity came from (source)

import type { Calibration, Markup, MarkupType } from './types.ts';
import { groupsOf, groupTotal } from './export.ts';

export interface RateItem {
  code: string;
  description: string;
  /** m, m2, m3, each, hr, item, lot, t, kg, l (anything else is allowed but never unit-checked) */
  unit: string;
  /** ex GST, dollars per unit, before markup */
  rate: number;
  trade?: string;
  /** default waste for this item, percent */
  waste_pct?: number;
}

export type LineKind = 'measured' | 'manual' | 'allowance' | 'provisional';

export interface LineInput {
  section?: string;
  /** rate card code; description, unit and rate come from it unless given here */
  code?: string;
  description?: string;
  quantity?: number;
  unit?: string;
  rate?: number;
  waste_pct?: number;
  kind?: LineKind;
  /** where the quantity came from, e.g. "A-101, magic fill, 6 rooms" */
  source?: string;
  /** set when the quantity can't be trusted (e.g. part measured on a page with no scale): the line is listed, never priced */
  blocked?: string;
}

export interface Party {
  name: string;
  abn?: string;
  licence?: string;
  address?: string;
  phone?: string;
  email?: string;
}

export interface EstimateSpec {
  business: Party;
  customer: Party;
  job: { name: string; address?: string; reference?: string; date?: string; valid_days?: number };
  rates?: RateItem[];
  lines: LineInput[];
  /** percent added to every rate before pricing (the owner's margin) */
  markup_pct?: number;
  /** percent, default 10 (Australian GST) */
  gst_pct?: number;
  deposit_pct?: number;
  assumptions?: string[];
  exclusions?: string[];
  /** on the plans but not in the scope: listed, never priced */
  not_in_scope?: string[];
  questions?: string[];
  terms?: string[];
  /** the quote shows every line, or one total per section */
  quote_detail?: 'lines' | 'sections';
}

export interface EstimateLine {
  no: string;
  section: string;
  code: string;
  description: string;
  kind: LineKind;
  measured: number | null;
  waste_pct: number;
  quantity: number;
  unit: string;
  /** cost rate (before markup) and sell rate (after), dollars */
  cost_rate: number | null;
  rate: number | null;
  amount: number | null;
  amount_cents: number | null;
  source: string;
  flags: string[];
}

export interface EstimateSection {
  name: string;
  lines: EstimateLine[];
  subtotal: number;
  subtotal_cents: number;
}

export interface Estimate {
  sections: EstimateSection[];
  unpriced: EstimateLine[];
  subtotal: number;
  gst_pct: number;
  gst: number;
  total: number;
  deposit_pct: number;
  deposit: number;
  markup_pct: number;
  cost_subtotal: number;
  margin: number;
  checks: { lines_add_up: boolean; sections_add_up: boolean; total_adds_up: boolean };
  warnings: string[];
}

const UNIT_ALIASES: Record<string, string> = {
  'm': 'm', 'lm': 'm', 'lin m': 'm', 'metre': 'm', 'metres': 'm', 'meter': 'm', 'meters': 'm',
  'm2': 'm2', 'm²': 'm2', 'sqm': 'm2', 'sq m': 'm2', 'square metres': 'm2',
  'm3': 'm3', 'm³': 'm3', 'cum': 'm3', 'cubic metres': 'm3',
  'each': 'each', 'ea': 'each', 'no': 'each', 'no.': 'each', 'nr': 'each', 'item': 'item', 'items': 'item',
  'hr': 'hr', 'hrs': 'hr', 'hour': 'hr', 'hours': 'hr', 'lot': 'lot', 'ls': 'lot', 'l/s': 'lot',
  't': 't', 'tonne': 't', 'tonnes': 't', 'kg': 'kg', 'l': 'l', 'litre': 'l', 'litres': 'l',
};

/** m², sqm, m2 → m2 and so on; unknown units come back trimmed and lower-cased. */
export function normUnit(u: string | undefined): string {
  const k = (u ?? '').trim().toLowerCase();
  return UNIT_ALIASES[k] ?? k;
}

/** How a unit prints on a BOQ or quote. */
export function unitText(u: string): string {
  const n = normUnit(u);
  return n === 'm2' ? 'm²' : n === 'm3' ? 'm³' : n;
}

/** The unit a measured markup type gives. */
export function unitForType(t: MarkupType): string | null {
  if (t === 'length' || t === 'perimeter') return 'm';
  if (t === 'area') return 'm2';
  if (t === 'volume') return 'm3';
  if (t === 'count') return 'each';
  return null;
}

const cents = (dollars: number) => Math.round(dollars * 100);
const fromCents = (c: number) => c / 100;
const round2 = (n: number) => Math.round(n * 100) / 100;
const PIECE_UNITS = new Set(['each', 'item', 'lot']);

export interface MeasuredQuantity {
  label: string;
  quantity: number;
  unit: string;
  items: number;
  pages: number[];
  uncalibrated: number;
}

/** Group totals of the measured markups, in metres (m, m2, m3) or each. */
export function measuredQuantities(markups: Markup[], calFor: (m: Markup) => Calibration | undefined): MeasuredQuantity[] {
  const out: MeasuredQuantity[] = [];
  for (const g of groupsOf(markups)) {
    const unit = unitForType(g.type);
    if (!unit) continue;
    const t = groupTotal(g, calFor);
    out.push({
      label: g.label,
      quantity: t.total ?? 0,
      unit,
      items: g.items.length,
      pages: [...new Set(g.items.map((m) => m.page))].sort((a, b) => a - b),
      uncalibrated: t.uncalibrated,
    });
  }
  return out;
}

export interface TakeoffMapping {
  /** markup label exactly as drawn */
  label: string;
  code?: string;
  section?: string;
  description?: string;
  waste_pct?: number;
}

/** Lines from measured groups: each mapping names a markup label and the rate code it prices at. */
export function linesFromTakeoff(measured: MeasuredQuantity[], map: TakeoffMapping[], sheetName = 'takeoff'): { lines: LineInput[]; warnings: string[] } {
  const lines: LineInput[] = [];
  const warnings: string[] = [];
  for (const m of map) {
    const q = measured.find((x) => x.label === m.label);
    if (!q) {
      warnings.push(`nothing measured under "${m.label}"`);
      continue;
    }
    if (q.uncalibrated) warnings.push(`"${m.label}": ${q.uncalibrated} item(s) sit on a page with no scale, so the line is not priced until that page is scaled`);
    lines.push({
      section: m.section,
      code: m.code,
      description: m.description,
      quantity: q.quantity,
      unit: q.unit,
      waste_pct: m.waste_pct,
      kind: 'measured',
      source: `${sheetName} p${q.pages.join(',')}: ${q.items} markup(s) "${m.label}"`,
      ...(q.uncalibrated ? { blocked: `${q.uncalibrated} of ${q.items} markup(s) on a page with no scale` } : {}),
    });
  }
  return { lines, warnings };
}

export function computeEstimate(spec: EstimateSpec): Estimate {
  const rates = new Map((spec.rates ?? []).map((r) => [r.code.trim().toLowerCase(), r]));
  const markup = spec.markup_pct ?? 0;
  const gstPct = spec.gst_pct ?? 10;
  const depositPct = spec.deposit_pct ?? 0;
  const warnings: string[] = [];
  const sectionOrder: string[] = [];
  const bySection = new Map<string, EstimateLine[]>();
  const unpriced: EstimateLine[] = [];
  let costCents = 0;

  for (const [i, li] of spec.lines.entries()) {
    const flags: string[] = [];
    const card = li.code ? rates.get(li.code.trim().toLowerCase()) : undefined;
    if (li.code && !card && li.rate === undefined) flags.push(`code ${li.code} is not in the rate card`);
    const section = li.section ?? card?.trade ?? 'General';
    const description = li.description ?? card?.description ?? li.code ?? `Line ${i + 1}`;
    const unit = normUnit(li.unit ?? card?.unit ?? 'item');
    if (card && li.unit && normUnit(card.unit) !== unit) {
      flags.push(`unit mismatch: measured in ${unitText(unit)}, rate card prices ${card.code} per ${unitText(card.unit)}`);
    }
    const kind: LineKind = li.kind ?? (li.quantity !== undefined && li.source ? 'measured' : 'manual');
    const measured = li.quantity ?? null;
    const waste = li.waste_pct ?? card?.waste_pct ?? 0;
    let quantity = measured === null ? (kind === 'allowance' || kind === 'provisional' ? 1 : 0) : measured * (1 + waste / 100);
    quantity = PIECE_UNITS.has(unit) ? Math.ceil(quantity - 1e-9) : round2(quantity);
    if (measured === null && kind !== 'allowance' && kind !== 'provisional') flags.push('no quantity');
    const costRate = li.rate ?? card?.rate ?? null;
    const mismatch = flags.some((f) => f.startsWith('unit mismatch'));
    const rate = costRate === null ? null : round2(costRate * (1 + markup / 100));
    if (li.blocked) flags.push(`not measurable: ${li.blocked}`);
    const priced = rate !== null && !mismatch && !flags.includes('no quantity') && !li.blocked;
    const amountCents = priced ? cents(quantity * rate!) : null;
    if (priced) costCents += cents(quantity * costRate!);
    const line: EstimateLine = {
      no: '',
      section,
      code: li.code ?? card?.code ?? '',
      description,
      kind,
      measured: measured === null ? null : round2(measured),
      waste_pct: waste,
      quantity,
      unit,
      cost_rate: costRate,
      rate,
      amount: amountCents === null ? null : fromCents(amountCents),
      amount_cents: amountCents,
      source: li.source ?? (kind === 'allowance' ? 'allowance' : kind === 'provisional' ? 'provisional sum' : 'entered'),
      flags,
    };
    if (!priced) {
      if (rate === null) flags.push('no rate: not priced');
      unpriced.push(line);
      continue;
    }
    if (!bySection.has(section)) {
      bySection.set(section, []);
      sectionOrder.push(section);
    }
    bySection.get(section)!.push(line);
  }

  const sections: EstimateSection[] = sectionOrder.map((name, si) => {
    const lines = bySection.get(name)!;
    lines.forEach((l, li) => (l.no = `${si + 1}.${String(li + 1).padStart(2, '0')}`));
    const sc = lines.reduce((s, l) => s + (l.amount_cents ?? 0), 0);
    return { name, lines, subtotal_cents: sc, subtotal: fromCents(sc) };
  });
  unpriced.forEach((l, i) => (l.no = `U.${String(i + 1).padStart(2, '0')}`));

  const subCents = sections.reduce((s, x) => s + x.subtotal_cents, 0);
  const gstCents = Math.round((subCents * gstPct) / 100);
  const totalCents = subCents + gstCents;
  const depositCents = Math.round((totalCents * depositPct) / 100);
  const allLines = sections.flatMap((s) => s.lines);
  const linesCents = allLines.reduce((s, l) => s + (l.amount_cents ?? 0), 0);
  const recomputed = allLines.every((l) => l.amount_cents === cents(l.quantity * (l.rate ?? 0)));
  if (unpriced.length) warnings.push(`${unpriced.length} line(s) not priced: see unpriced`);
  if (!allLines.length) warnings.push('no priced lines');

  return {
    sections,
    unpriced,
    subtotal: fromCents(subCents),
    gst_pct: gstPct,
    gst: fromCents(gstCents),
    total: fromCents(totalCents),
    deposit_pct: depositPct,
    deposit: fromCents(depositCents),
    markup_pct: markup,
    cost_subtotal: fromCents(costCents),
    margin: fromCents(subCents - costCents),
    checks: {
      lines_add_up: recomputed,
      sections_add_up: linesCents === subCents,
      total_adds_up: subCents + gstCents === totalCents,
    },
    warnings,
  };
}

/** Parse a rate card CSV: header row with code, description, unit, rate (and optional trade, waste_pct). */
export function parseRatesCsv(text: string): RateItem[] {
  const rows = parseCsv(text.replace(/^\ufeff/, ''));
  if (!rows.length) return [];
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const col = (names: string[]) => head.findIndex((h) => names.includes(h));
  const ci = col(['code', 'item code', 'id']);
  const di = col(['description', 'item', 'name']);
  const ui = col(['unit', 'uom']);
  const ri = col(['rate', 'price', 'unit rate', 'rate ex gst', 'price ex gst']);
  const ti = col(['trade', 'section', 'category']);
  const wi = col(['waste_pct', 'waste', 'waste %']);
  if (ci < 0 || ri < 0) throw new Error('rate card needs at least a code and a rate column');
  const out: RateItem[] = [];
  for (const r of rows.slice(1)) {
    if (!r.some((c) => c.trim())) continue;
    const rate = Number(String(r[ri] ?? '').replace(/[$,\s]/g, ''));
    if (!Number.isFinite(rate)) throw new Error(`rate card: "${r[ri]}" is not a number (code ${r[ci]})`);
    const wRaw = wi >= 0 ? String(r[wi] ?? '').replace(/[%\s]/g, '') : '';
    const w = wRaw === '' ? NaN : Number(wRaw);
    out.push({
      code: String(r[ci]).trim(),
      description: di >= 0 ? String(r[di]).trim() : String(r[ci]).trim(),
      unit: ui >= 0 ? String(r[ui]).trim() : 'item',
      rate,
      ...(ti >= 0 && String(r[ti]).trim() ? { trade: String(r[ti]).trim() } : {}),
      ...(Number.isFinite(w) ? { waste_pct: w } : {}),
    });
  }
  return out;
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

/** Australian money: 1234.5 → "$1,234.50". */
export function money(n: number): string {
  const neg = n < 0;
  const [whole, frac] = Math.abs(n).toFixed(2).split('.');
  return `${neg ? '-' : ''}$${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${frac}`;
}
