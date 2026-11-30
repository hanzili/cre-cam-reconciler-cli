import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  calculateProratedRent,
  compareLeaseOptions,
  formatCamMarkdown,
  formatComparisonMarkdown,
  formatProrationMarkdown,
  reconcileCam,
} from '../src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CLI = path.join(ROOT, 'bin/cli.js');
const CAM_SAMPLE = path.join(ROOT, 'samples/cam_reconciliation.json');
const COMPARE_SAMPLE = path.join(ROOT, 'samples/nnn_vs_fsg_comparison.json');

test('reconcileCam applies 95% gross-up strictly to Variable expenses when actual < 95%', () => {
  const input = JSON.parse(fs.readFileSync(CAM_SAMPLE, 'utf8'));
  const res = reconcileCam(input);

  assert.equal(res.grossUpTriggered, true);
  // Janitorial (Variable, Controllable): 160,000 / 0.80 * 0.95 = 190,000 (+30,000)
  const janitorial = res.items.find((i) => i.name.includes('Janitorial'));
  assert.equal(janitorial.grossUpApplied, true);
  assert.equal(janitorial.grossedUpAmount, 190000);
  assert.equal(janitorial.grossUpAdjustment, 30000);

  // Utilities (Variable, Non-Controllable): 120,000 / 0.80 * 0.95 = 142,500 (+22,500)
  const util = res.items.find((i) => i.name.includes('Electricity'));
  assert.equal(util.grossUpApplied, true);
  assert.equal(util.grossedUpAmount, 142500);
  assert.equal(util.grossUpAdjustment, 22500);

  // Fixed expenses must NEVER be grossed up
  const taxes = res.items.find((i) => i.name.includes('Taxes'));
  assert.equal(taxes.grossUpApplied, false);
  assert.equal(taxes.grossedUpAmount, 380000);
  assert.equal(taxes.grossUpAdjustment, 0);

  assert.equal(res.grossUpTotalAdjustment, 52500);
  assert.equal(res.grossedUpControllable, 330000); // 190k + 140k
  assert.equal(res.grossedUpNonControllable, 522500); // 142.5k + 380k
});

test('reconcileCam skips gross-up when occupancy >= threshold or grossUpEnabled is false', () => {
  const base = JSON.parse(fs.readFileSync(CAM_SAMPLE, 'utf8'));
  const resHighOcc = reconcileCam({ ...base, actualOccupancyPct: 96 });
  assert.equal(resHighOcc.grossUpTriggered, false);
  assert.equal(resHighOcc.grossUpTotalAdjustment, 0);
  assert.equal(resHighOcc.grossedUpTotal, resHighOcc.actualTotal);

  const resDisabled = reconcileCam({ ...base, grossUpEnabled: false });
  assert.equal(resDisabled.grossUpTriggered, false);
  assert.equal(resDisabled.grossUpTotalAdjustment, 0);
});

test('reconcileCam enforces non_cumulative, cumulative, and compounding controllable caps', () => {
  const base = JSON.parse(fs.readFileSync(CAM_SAMPLE, 'utf8'));
  // Prior controllable = 150k + 110k = 260k; grossed-up controllable = 330k; 5% over 2 years
  const nonCum = reconcileCam({ ...base, capType: 'non_cumulative', controllableCapPct: 5, yearsSinceBase: 2 });
  assert.equal(nonCum.controllableCapCeiling, 273000); // 260k * 1.05
  assert.equal(nonCum.cappedControllable, 273000);
  assert.equal(nonCum.capSavings, 57000);

  const cum = reconcileCam({ ...base, capType: 'cumulative', controllableCapPct: 5, yearsSinceBase: 2 });
  assert.equal(cum.controllableCapCeiling, 286000); // 260k * (1 + 0.05*2)
  assert.equal(cum.cappedControllable, 286000);
  assert.equal(cum.capSavings, 44000);

  const comp = reconcileCam({ ...base, capType: 'compounding', controllableCapPct: 5, yearsSinceBase: 2 });
  assert.equal(comp.controllableCapCeiling, 286650); // 260k * 1.05^2
  assert.equal(comp.cappedControllable, 286650);
  assert.equal(comp.capSavings, 43350);
});

test('reconcileCam applies admin fee, base-year stop deduction, and tenant Balance Due vs Credit Owed', () => {
  const input = JSON.parse(fs.readFileSync(CAM_SAMPLE, 'utf8'));
  const res = reconcileCam(input);

  // Subtotal allowable = 286,000 + 522,500 = 808,500
  // Admin 10% = 80,850 => Allowable pool = 889,350 ($8.89/SF)
  assert.equal(res.subtotalAllowable, 808500);
  assert.equal(res.adminFeeAmount, 80850);
  assert.equal(res.allowableCamPool, 889350);
  assert.equal(res.allowableCamPsf, 8.89);

  // Apex Logistics: 25% of 889,350 = 222,337.50 vs 17,500*12 = 210,000 => Balance Due +12,337.50
  const apex = res.tenants[0];
  assert.equal(apex.proRataSharePct, 25);
  assert.equal(apex.netRecoverableCam, 222337.5);
  assert.equal(apex.trueUpDelta, 12337.5);
  assert.equal(apex.status, 'Balance Due');

  // Harbor Legal (Base Year $8.00/SF stop on 15,000 SF = $120,000 deduction)
  // Gross share = 15% * 889,350 = 133,402.50 -> Net = 13,402.50 vs 16,800 paid => Credit Owed -3,397.50
  const harbor = res.tenants[1];
  assert.equal(harbor.baseYearDeduction, 120000);
  assert.equal(harbor.netRecoverableCam, 13402.5);
  assert.equal(harbor.trueUpDelta, -3397.5);
  assert.equal(harbor.status, 'Credit Owed');

  // Northstar (6 months occupied, 10% share): 889,350 * 0.10 * 0.5 = 44,467.50 vs 49,200 paid => Credit Owed -4,732.50
  const northstar = res.tenants[2];
  assert.equal(northstar.occupancyFraction, 0.5);
  assert.equal(northstar.netRecoverableCam, 44467.5);
  assert.equal(northstar.trueUpDelta, -4732.5);
  assert.equal(northstar.status, 'Credit Owed');
});

test('calculateProratedRent handles 31-day month move-in across all 4 methods with CAM & deposit', () => {
  const res = calculateProratedRent({
    eventDate: '2026-03-16', // March has 31 days -> 16 billable days exact (16..31), 15 billable banker-30 (16..30)
    eventType: 'move_in',
    monthlyBaseRent: 6200,
    monthlyCamNnn: 1550,
    securityDeposit: 6200,
    includeNextFullMonth: true,
  });

  assert.equal(res.daysInMonth, 31);
  assert.equal(res.exactBillableDays, 16);
  assert.equal(res.banker30BillableDays, 15);

  const exact = res.methods.find((m) => m.method === 'exact_days');
  assert.equal(exact.proratedBaseRent, 3200); // 6200 / 31 * 16
  assert.equal(exact.proratedCamNnn, 800); // 1550 / 31 * 16
  assert.equal(exact.totalProratedRent, 4000);
  // Signing = 4000 + 6200 deposit + 7750 next month = 17950
  assert.equal(exact.totalDueAtSigning, 17950);

  const banker = res.methods.find((m) => m.method === 'banker_30');
  assert.equal(banker.proratedBaseRent, 3100); // 6200 / 30 * 15
  assert.equal(banker.proratedCamNnn, 775); // 1550 / 30 * 15

  const ann365 = res.methods.find((m) => m.method === 'annualized_365');
  assert.equal(ann365.proratedBaseRent, Math.round(((6200 * 12) / 365) * 16 * 100) / 100);

  const act360 = res.methods.find((m) => m.method === 'actual_360');
  assert.equal(act360.proratedBaseRent, Math.round(((6200 * 12) / 360) * 16 * 100) / 100);
});

test('calculateProratedRent handles leap-year February (29 days) and move-out direction', () => {
  const leap = calculateProratedRent({
    eventDate: '2028-02-15',
    eventType: 'move_out',
    monthlyBaseRent: 2900,
  });
  assert.equal(leap.daysInMonth, 29);
  assert.equal(leap.exactBillableDays, 15);
  const exact = leap.methods.find((m) => m.method === 'exact_days');
  assert.equal(exact.proratedBaseRent, 1500); // 2900 / 29 * 15
  assert.equal(exact.totalDueAtSigning, 1500);
});

test('calculateProratedRent rejects invalid calendar dates', () => {
  assert.throws(
    () => calculateProratedRent({ eventDate: '2026-02-30', monthlyBaseRent: 3000 }),
    /does not exist/
  );
  assert.throws(
    () => calculateProratedRent({ eventDate: '03/15/2026', monthlyBaseRent: 3000 }),
    /Invalid ISO date/
  );
});

test('compareLeaseOptions ranks NNN vs Full-Service Gross by NPV and computes PV effective rent', () => {
  const input = JSON.parse(fs.readFileSync(COMPARE_SAMPLE, 'utf8'));
  const res = compareLeaseOptions(input);

  assert.equal(res.options.length, 3);
  const nnn = res.options.find((o) => o.id === 'nnn_tower');
  const fsg = res.options.find((o) => o.id === 'fsg_plaza');
  assert.ok(nnn.totalOpExPassThrough > fsg.totalOpExPassThrough, 'NNN passes through full OpEx while FSG only passes over stop');
  assert.equal(fsg.years[0].opExPassThrough, 0, 'FSG Year 1 OpEx above Base Year stop is $0');
  assert.ok(res.npvSpreadVsHighest > 0);
  const minNpv = Math.min(...res.options.map((o) => o.npvTotalCost));
  const winner = res.options.find((o) => o.id === res.lowestNpvOptionId);
  assert.equal(winner.npvTotalCost, minNpv);
});

test('Markdown formatters produce clean structured tables', () => {
  const camRes = reconcileCam(JSON.parse(fs.readFileSync(CAM_SAMPLE, 'utf8')));
  const camMd = formatCamMarkdown(camRes);
  assert.ok(camMd.includes('Midtown Commerce Plaza'));
  assert.ok(camMd.includes('Balance Due'));
  assert.ok(camMd.includes('Credit Owed'));

  const proRes = calculateProratedRent({ eventDate: '2026-04-10', monthlyBaseRent: 4500 });
  const proMd = formatProrationMarkdown(proRes);
  assert.ok(proMd.includes('Exact Days-in-Month'));
  assert.ok(proMd.includes('Commercial Actual/360'));

  const cmpRes = compareLeaseOptions(JSON.parse(fs.readFileSync(COMPARE_SAMPLE, 'utf8')));
  const cmpMd = formatComparisonMarkdown(cmpRes);
  assert.ok(cmpMd.includes('Lowest-NPV Option'));
});

test('CLI reconcile, prorate, and compare commands run cleanly in JSON and Markdown modes', () => {
  const recJson = JSON.parse(
    execFileSync(process.execPath, [CLI, 'reconcile', CAM_SAMPLE, '--format', 'json'], {
      encoding: 'utf8',
    })
  );
  assert.equal(recJson.allowableCamPool, 889350);

  const proJson = JSON.parse(
    execFileSync(
      process.execPath,
      [CLI, 'prorate', '--date', '2026-03-16', '--rent', '6200', '--cam', '1550', '--format', 'json'],
      { encoding: 'utf8' }
    )
  );
  assert.equal(proJson.methods[0].totalProratedRent, 4000);

  const cmpMd = execFileSync(
    process.execPath,
    [CLI, 'compare', COMPARE_SAMPLE, '--format', 'md'],
    { encoding: 'utf8' }
  );
  assert.ok(cmpMd.includes('Commercial Lease NPV'));
});
