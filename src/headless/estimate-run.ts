// PlanTally: one estimate run = spec (+ measured markups) -> estimate.json,
// boq.xlsx, boq.pdf, quote.pdf. Shared by the CLI "estimate" command and the
// MCP "estimate" tool. Added in the PlanTally fork of pdf2takeoff (Apache-2.0).

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { homedir } from 'node:os';

/** ~/x → the home folder; relative paths resolve against base. */
export function expandPath(p: string, base: string): string {
  const h = p === '~' || p.startsWith('~/') ? join(homedir(), p.slice(1)) : p;
  return isAbsolute(h) ? h : resolve(base, h);
}
import { computeEstimate, linesFromTakeoff, measuredQuantities, parseRatesCsv, type EstimateSpec, type RateItem, type TakeoffMapping } from '../engine/estimate.ts';
import type { Calibration, Markup } from '../engine/types.ts';
import { boqPdf, boqXlsx, quotePdf } from './estimate-out.ts';

export interface EstimateRunSpec extends Omit<EstimateSpec, 'lines'> {
  lines?: EstimateSpec['lines'];
  /** a CSV rate card (code, description, unit, rate, trade, waste_pct), merged under inline rates */
  rates_file?: string;
  takeoff?: { pdf?: string; scale?: string; scales?: Record<string, string>; map: TakeoffMapping[] };
}

export interface EstimateRunResult {
  out_dir: string;
  files: { estimate: string; boq_xlsx: string; boq_pdf: string; quote_pdf: string };
  subtotal: number;
  gst: number;
  total: number;
  deposit: number;
  sections: { name: string; subtotal: number; lines: number }[];
  unpriced: { description: string; why: string }[];
  checks: Record<string, boolean>;
  warnings: string[];
}

export async function runEstimate(
  spec: EstimateRunSpec,
  outDir: string,
  measured?: { markups: Markup[]; calFor: (m: Markup) => Calibration | undefined; sheet: string },
  baseDir = process.cwd(),
): Promise<EstimateRunResult> {
  const abs = (p: string) => expandPath(p, baseDir);
  outDir = abs(outDir);
  if (!spec.business?.name) throw new Error('spec.business.name is required (the business the quote comes from)');
  if (!spec.customer?.name) throw new Error('spec.customer.name is required');
  if (!spec.job?.name) throw new Error('spec.job.name is required');
  const rates: RateItem[] = [];
  if (spec.rates_file) rates.push(...parseRatesCsv(readFileSync(abs(spec.rates_file), 'utf8')));
  for (const r of spec.rates ?? []) {
    const i = rates.findIndex((x) => x.code.toLowerCase() === r.code.toLowerCase());
    if (i >= 0) rates[i] = r;
    else rates.push(r);
  }
  const warnings: string[] = [];
  const lines = [...(spec.lines ?? [])];
  if (spec.takeoff?.map?.length) {
    if (!measured) throw new Error('takeoff.map given but no measured markups (pass takeoff.pdf with a scale, or an open document)');
    const q = measuredQuantities(measured.markups, measured.calFor);
    const t = linesFromTakeoff(q, spec.takeoff.map, measured.sheet);
    lines.unshift(...t.lines);
    warnings.push(...t.warnings);
  }
  const full: EstimateSpec = { ...spec, rates, lines };
  const e = computeEstimate(full);
  warnings.push(...e.warnings);
  if (!e.checks.lines_add_up || !e.checks.sections_add_up || !e.checks.total_adds_up) throw new Error('estimate failed its own sum checks: ' + JSON.stringify(e.checks));
  mkdirSync(outDir, { recursive: true });
  const files = {
    estimate: join(outDir, 'estimate.json'),
    boq_xlsx: join(outDir, 'boq.xlsx'),
    boq_pdf: join(outDir, 'boq.pdf'),
    quote_pdf: join(outDir, 'quote.pdf'),
  };
  writeFileSync(files.estimate, JSON.stringify({ spec: full, estimate: e }, null, 2) + '\n');
  writeFileSync(files.boq_xlsx, await boqXlsx(full, e));
  writeFileSync(files.boq_pdf, await boqPdf(full, e));
  writeFileSync(files.quote_pdf, await quotePdf(full, e));
  return {
    out_dir: outDir,
    files,
    subtotal: e.subtotal,
    gst: e.gst,
    total: e.total,
    deposit: e.deposit,
    sections: e.sections.map((s) => ({ name: s.name, subtotal: s.subtotal, lines: s.lines.length })),
    unpriced: e.unpriced.map((l) => ({ description: l.description, why: l.flags.join('; ') })),
    checks: e.checks,
    warnings,
  };
}

/** Read a spec file (YAML or JSON). */
export async function loadEstimateSpec(path: string): Promise<EstimateRunSpec> {
  const raw = readFileSync(path, 'utf8');
  if (path.endsWith('.json')) return JSON.parse(raw) as EstimateRunSpec;
  const yaml = await import('js-yaml');
  return yaml.load(raw) as EstimateRunSpec;
}

export const specDir = (p: string) => dirname(resolve(p));
