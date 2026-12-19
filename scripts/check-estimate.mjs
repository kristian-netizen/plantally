#!/usr/bin/env node
// PlanTally: behavioural check for engine/estimate.ts. Lines add up to
// section subtotals and the total in cents, GST is 10% by default, markup
// lifts the rate, waste rounds pieces up, a line with no rate or the wrong
// unit is listed as not priced and left out of the totals, the CSV rate card
// parses (quotes, $ and commas), and measured groups map onto rate codes.

import { computeEstimate, parseRatesCsv, measuredQuantities, linesFromTakeoff, money } from '../src/engine/estimate.ts';
import { METERS_PER_PT } from '../src/engine/units.ts';

let failed = false;
const check = (label, cond, detail = '') => {
  if (!cond) { console.error(`FAIL: ${label} ${detail}`); failed = true; } else console.log(`ok: ${label}`);
};

const rates = parseRatesCsv('code,description,unit,rate,trade,waste_pct\nTILE,"Porcelain tile, supply + lay",m2,"$1,085.50",Tiling,10\nGPO,Double GPO,each,95,Electrical,\nLAB,Labour,hr,88,General,\n');
check('csv: three rates', rates.length === 3, JSON.stringify(rates));
check('csv: quoted comma and $1,085.50', rates[0].description === 'Porcelain tile, supply + lay' && rates[0].rate === 1085.5);
check('csv: waste parsed, blank waste absent', rates[0].waste_pct === 10 && rates[1].waste_pct === undefined);

const spec = {
  business: { name: 'Test Co' }, customer: { name: 'C' }, job: { name: 'J' },
  rates,
  lines: [
    { code: 'TILE', quantity: 10, unit: 'm2', source: 'A-101' },
    { code: 'GPO', quantity: 7, waste_pct: 10, source: 'E-01' },
    { code: 'LAB', quantity: 3.333 },
    { code: 'TILE', quantity: 5, unit: 'm', source: 'wrong unit' },
    { description: 'Mystery item', quantity: 2, unit: 'each' },
    { description: 'Site allowance', kind: 'allowance', rate: 500, unit: 'item' },
  ],
  markup_pct: 0,
  deposit_pct: 30,
};
const e = computeEstimate(spec);
const tile = e.sections.find((s) => s.name === 'Tiling').lines[0];
check('waste: 10 m2 + 10% = 11.00', tile.quantity === 11);
check('amount: 11 x 1085.50 = 11940.50', tile.amount === 11940.5, String(tile.amount));
const gpo = e.sections.find((s) => s.name === 'Electrical').lines[0];
check('pieces round up: 7 + 10% = 7.7 -> 8', gpo.quantity === 8);
check('quantity rounds to 2dp: 3.333 -> 3.33', e.sections.find((s) => s.name === 'General').lines.find((l) => l.code === 'LAB').quantity === 3.33);
check('unit mismatch not priced', e.unpriced.some((l) => l.flags.some((f) => f.startsWith('unit mismatch'))));
check('no rate not priced', e.unpriced.some((l) => l.description === 'Mystery item'));
check('allowance priced at 1 x rate', e.sections.flatMap((s) => s.lines).some((l) => l.kind === 'allowance' && l.amount === 500));
const sum = e.sections.flatMap((s) => s.lines).reduce((s, l) => s + l.amount_cents, 0);
check('lines add up to subtotal', Math.round(e.subtotal * 100) === sum);
check('gst 10% default', e.gst_pct === 10 && e.gst === Math.round(e.subtotal * 10) / 100);
check('total = subtotal + gst', Math.round(e.total * 100) === Math.round(e.subtotal * 100) + Math.round(e.gst * 100));
check('deposit 30% of total', e.deposit === Math.round(e.total * 30) / 100);
check('self checks pass', e.checks.lines_add_up && e.checks.sections_add_up && e.checks.total_adds_up);
check('item numbers per section', tile.no === '1.01');

const m = computeEstimate({ ...spec, markup_pct: 20, lines: [{ code: 'GPO', quantity: 1, source: 'x' }] });
const l = m.sections[0].lines[0];
check('markup lifts the rate: 95 + 20% = 114', l.rate === 114 && l.cost_rate === 95 && m.margin === 19);

const cal = new Map([[1, { metersPerPt: METERS_PER_PT * 100, source: '1:100' }]]);
const sq = (id) => ({ id, page: 1, type: 'area', label: 'Deck', points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }], createdAt: 1 });
const q = measuredQuantities([sq('a'), sq('b')], (mk) => cal.get(mk.page));
const side = 100 * METERS_PER_PT * 100;
check('measured: two 100pt squares at 1:100', Math.abs(q[0].quantity - 2 * side * side) < 1e-9 && q[0].unit === 'm2');
const t = linesFromTakeoff(q, [{ label: 'Deck', code: 'TILE' }, { label: 'Nothing', code: 'GPO' }], 'A-150');
check('takeoff map: one line + one warning', t.lines.length === 1 && t.warnings.length === 1);
const half = measuredQuantities([sq('a'), { ...sq('b'), page: 2 }], (mk) => cal.get(mk.page));
const hb = linesFromTakeoff(half, [{ label: 'Deck', code: 'TILE' }], 'A-150');
const he = computeEstimate({ ...spec, lines: hb.lines });
check('a group partly on an unscaled page is not priced', he.unpriced.length === 1 && he.subtotal === 0 && he.unpriced[0].flags.some((f) => f.startsWith('not measurable')), JSON.stringify(he.unpriced));
const none = linesFromTakeoff(measuredQuantities([{ ...sq('c'), page: 3 }], (mk) => cal.get(mk.page)), [{ label: 'Deck', code: 'TILE' }]);
check('a group with no scale at all is not priced at $0', computeEstimate({ ...spec, lines: none.lines }).sections.length === 0);
check('money format', money(1234567.5) === '$1,234,567.50' && money(0) === '$0.00');

if (failed) process.exit(1);
console.log('PASS: estimate engine adds up');
