/**
 * cre-cam-reconciler-cli — Pure zero-dependency Commercial Real Estate CAM Reconciliation,
 * Prorated Rent (4 methods), and Effective Rent / NNN vs Gross NPV Comparator.
 */

export function round2(n) {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

export function formatCurrency(value, decimals = 2) {
  if (!Number.isFinite(value)) return '$0.00';
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  return `${sign}$${abs.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

export function formatPct(value, decimals = 2) {
  if (!Number.isFinite(value)) return '0.00%';
  return `${value.toFixed(decimals)}%`;
}

function parseIsoDateUtc(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || '').trim());
  if (!m) {
    throw new Error(`Invalid ISO date "${dateStr}". Expected YYYY-MM-DD.`);
  }
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const d = new Date(Date.UTC(year, month - 1, day));
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day
  ) {
    throw new Error(`Calendar date "${dateStr}" does not exist.`);
  }
  return d;
}

/**
 * Commercial Real Estate CAM Reconciliation with:
 * - Occupancy gross-up (default 95%) applied ONLY to Variable expenses when actualOcc < thresholdOcc
 * - Controllable vs. Non-Controllable split
 * - Controllable CAM cap: "non_cumulative", "cumulative", or "compounding"
 * - Admin/management fee percentage on allowable subtotal
 * - Per-tenant pro-rata true-up bill/credit with Base Year / Full-Service Gross / Modified Gross stop deductions
 */
export function reconcileCam(input) {
  if (!input || typeof input !== 'object') {
    throw new Error('reconcileCam requires an input object.');
  }

  const buildingTotalRsf = Number(input.buildingTotalRsf);
  if (!Number.isFinite(buildingTotalRsf) || buildingTotalRsf <= 0) {
    throw new Error('buildingTotalRsf must be a positive number.');
  }

  const actualOccupancyPct = Math.max(
    1,
    Math.min(100, Number(input.actualOccupancyPct ?? 100))
  );
  const grossUpEnabled = input.grossUpEnabled !== false;
  const grossUpThresholdPct = Math.max(
    1,
    Math.min(100, Number(input.grossUpThresholdPct ?? 95))
  );
  const shouldGrossUp = grossUpEnabled && actualOccupancyPct < grossUpThresholdPct;

  const capType = input.capType || 'non_cumulative';
  if (!['non_cumulative', 'cumulative', 'compounding'].includes(capType)) {
    throw new Error(
      `Invalid capType "${capType}". Expected "non_cumulative", "cumulative", or "compounding".`
    );
  }
  const controllableCapPct = Math.max(0, Number(input.controllableCapPct ?? 0));
  const yearsSinceBase = Math.max(1, Math.round(Number(input.yearsSinceBase ?? 1)));
  const adminFeePct = Math.max(0, Math.min(25, Number(input.adminFeePct ?? 0)));

  const rawExpenses = Array.isArray(input.expenses) ? input.expenses : [];
  const rawTenants = Array.isArray(input.tenants) ? input.tenants : [];

  let actualTotal = 0;
  let actualControllable = 0;
  let actualNonControllable = 0;
  let grossUpTotalAdjustment = 0;
  let grossedUpControllable = 0;
  let grossedUpNonControllable = 0;
  let priorYearControllableTotal = 0;

  const items = rawExpenses.map((item, idx) => {
    const actual = Math.max(0, Number(item.actualAmount) || 0);
    const prior = Math.max(0, Number(item.priorYearAmount) || 0);
    const category =
      item.category === 'Non-Controllable' ? 'Non-Controllable' : 'Controllable';
    const behavior = item.behavior === 'Variable' ? 'Variable' : 'Fixed';
    const grossUpApplied = shouldGrossUp && behavior === 'Variable';
    const grossedUpAmount = grossUpApplied
      ? (actual / (actualOccupancyPct / 100)) * (grossUpThresholdPct / 100)
      : actual;
    const grossUpAdjustment = grossedUpAmount - actual;

    actualTotal += actual;
    grossUpTotalAdjustment += grossUpAdjustment;

    if (category === 'Controllable') {
      actualControllable += actual;
      grossedUpControllable += grossedUpAmount;
      priorYearControllableTotal += prior;
    } else {
      actualNonControllable += actual;
      grossedUpNonControllable += grossedUpAmount;
    }

    return {
      id: item.id || `exp_${idx + 1}`,
      name: item.name || `Expense ${idx + 1}`,
      category,
      behavior,
      actualAmount: round2(actual),
      priorYearAmount: round2(prior),
      grossUpApplied,
      grossUpAdjustment: round2(grossUpAdjustment),
      grossedUpAmount: round2(grossedUpAmount),
      psfGrossedUp: round2(grossedUpAmount / buildingTotalRsf),
    };
  });

  const grossedUpTotal = grossedUpControllable + grossedUpNonControllable;
  const capRate = controllableCapPct / 100;

  let controllableCapCeiling = grossedUpControllable;
  let capApplied = false;
  if (capRate > 0 && priorYearControllableTotal > 0) {
    if (capType === 'non_cumulative') {
      controllableCapCeiling = priorYearControllableTotal * (1 + capRate);
    } else if (capType === 'compounding') {
      controllableCapCeiling =
        priorYearControllableTotal * Math.pow(1 + capRate, yearsSinceBase);
    } else {
      controllableCapCeiling =
        priorYearControllableTotal * (1 + capRate * yearsSinceBase);
    }
    capApplied = true;
  }

  const cappedControllable = capApplied
    ? Math.min(grossedUpControllable, controllableCapCeiling)
    : grossedUpControllable;
  const capSavings = Math.max(0, grossedUpControllable - cappedControllable);

  const subtotalAllowable = cappedControllable + grossedUpNonControllable;
  const adminFeeAmount = subtotalAllowable * (adminFeePct / 100);
  const allowableCamPool = subtotalAllowable + adminFeeAmount;
  const allowableCamPsf = allowableCamPool / buildingTotalRsf;

  let totalTenantRecoverable = 0;
  let totalEstimatedCollected = 0;

  const tenants = rawTenants.map((t, idx) => {
    const rsf = Math.max(0, Number(t.rsf) || 0);
    const monthsOccupied = Math.max(0, Math.min(12, Number(t.monthsOccupied ?? 12)));
    const leaseType = t.leaseType || 'NNN';
    const proRataSharePct = (rsf / buildingTotalRsf) * 100;
    const occupancyFraction = monthsOccupied / 12;
    const grossShareAmount =
      allowableCamPool * (proRataSharePct / 100) * occupancyFraction;

    const usesStop =
      leaseType === 'Base Year' ||
      leaseType === 'Full-Service Gross' ||
      leaseType === 'Modified Gross';
    const baseYearStopPsf = Math.max(0, Number(t.baseYearStopPsf) || 0);
    const baseYearDeduction = usesStop
      ? baseYearStopPsf * rsf * occupancyFraction
      : 0;

    const netRecoverableCam = Math.max(0, grossShareAmount - baseYearDeduction);
    const monthlyEstimatedCamPaid = Math.max(0, Number(t.monthlyEstimatedCamPaid) || 0);
    const totalEstimatedPaid = monthlyEstimatedCamPaid * monthsOccupied;
    const trueUpDelta = netRecoverableCam - totalEstimatedPaid;
    const status =
      Math.abs(trueUpDelta) < 0.01
        ? 'Settled'
        : trueUpDelta > 0
          ? 'Balance Due'
          : 'Credit Owed';

    totalTenantRecoverable += netRecoverableCam;
    totalEstimatedCollected += totalEstimatedPaid;

    return {
      id: t.id || `tenant_${idx + 1}`,
      name: t.name || `Tenant ${idx + 1}`,
      suite: t.suite || '',
      leaseType,
      rsf,
      monthsOccupied,
      baseYearStopPsf,
      monthlyEstimatedCamPaid,
      proRataSharePct: Number(proRataSharePct.toFixed(4)),
      occupancyFraction: Number(occupancyFraction.toFixed(6)),
      grossShareAmount: round2(grossShareAmount),
      baseYearDeduction: round2(baseYearDeduction),
      netRecoverableCam: round2(netRecoverableCam),
      recoverablePsf:
        rsf > 0 && occupancyFraction > 0
          ? round2(netRecoverableCam / (rsf * occupancyFraction))
          : 0,
      totalEstimatedPaid: round2(totalEstimatedPaid),
      trueUpDelta: round2(trueUpDelta),
      status,
    };
  });

  return {
    propertyName: input.propertyName || 'Commercial Property',
    reconciliationYear: input.reconciliationYear || new Date().getUTCFullYear(),
    buildingTotalRsf,
    actualOccupancyPct,
    grossUpEnabled,
    grossUpThresholdPct,
    grossUpTriggered: shouldGrossUp,
    capType,
    controllableCapPct,
    yearsSinceBase,
    adminFeePct,
    items,
    actualTotal: round2(actualTotal),
    actualControllable: round2(actualControllable),
    actualNonControllable: round2(actualNonControllable),
    grossUpTotalAdjustment: round2(grossUpTotalAdjustment),
    grossedUpControllable: round2(grossedUpControllable),
    grossedUpNonControllable: round2(grossedUpNonControllable),
    grossedUpTotal: round2(grossedUpTotal),
    priorYearControllableTotal: round2(priorYearControllableTotal),
    controllableCapCeiling: round2(controllableCapCeiling),
    cappedControllable: round2(cappedControllable),
    capSavings: round2(capSavings),
    subtotalAllowable: round2(subtotalAllowable),
    adminFeeAmount: round2(adminFeeAmount),
    allowableCamPool: round2(allowableCamPool),
    allowableCamPsf: round2(allowableCamPsf),
    tenants,
    totalTenantRecoverable: round2(totalTenantRecoverable),
    totalEstimatedCollected: round2(totalEstimatedCollected),
    netPortfolioTrueUp: round2(totalTenantRecoverable - totalEstimatedCollected),
  };
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/**
 * Prorated Rent Calculator across all 4 institutional day-count conventions:
 * 1. exact_days: Monthly Rent / actual calendar days in month * exact billable days
 * 2. banker_30: Monthly Rent / 30 * 30-day banker billable days
 * 3. annualized_365: (Monthly Rent * 12 / 365) * exact billable days
 * 4. actual_360: (Monthly Rent * 12 / 360) * exact billable days
 */
export function calculateProratedRent(input) {
  if (!input || typeof input !== 'object') {
    throw new Error('calculateProratedRent requires an input object.');
  }

  const date = parseIsoDateUtc(input.eventDate);
  const year = date.getUTCFullYear();
  const monthIndex = date.getUTCMonth();
  const dayOfMonth = date.getUTCDate();
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const monthName = MONTH_NAMES[monthIndex];

  const eventType = input.eventType === 'move_out' ? 'move_out' : 'move_in';
  const monthlyBaseRent = Math.max(0, Number(input.monthlyBaseRent) || 0);
  const monthlyCamNnn = Math.max(0, Number(input.monthlyCamNnn) || 0);
  const securityDeposit = Math.max(0, Number(input.securityDeposit) || 0);
  const includeNextFullMonth = Boolean(input.includeNextFullMonth);

  const exactBillableDays =
    eventType === 'move_in' ? daysInMonth - dayOfMonth + 1 : dayOfMonth;
  const banker30BillableDays =
    eventType === 'move_in'
      ? Math.max(1, 30 - Math.min(dayOfMonth, 30) + 1)
      : Math.min(dayOfMonth, 30);

  const nextMonthAdd =
    includeNextFullMonth && eventType === 'move_in'
      ? monthlyBaseRent + monthlyCamNnn
      : 0;

  const methodDefs = [
    {
      method: 'exact_days',
      label: `Exact Days-in-Month (${daysInMonth}-Day ${monthName})`,
      formulaText: `Monthly Rent / ${daysInMonth} days * ${exactBillableDays} billable days`,
      billableDays: exactBillableDays,
      dailyBaseRate: monthlyBaseRent / daysInMonth,
      dailyCamRate: monthlyCamNnn / daysInMonth,
    },
    {
      method: 'banker_30',
      label: "30-Day Banker's Month",
      formulaText: `Monthly Rent / 30 days * ${banker30BillableDays} billable days`,
      billableDays: banker30BillableDays,
      dailyBaseRate: monthlyBaseRent / 30,
      dailyCamRate: monthlyCamNnn / 30,
    },
    {
      method: 'annualized_365',
      label: 'Annualized Daily (x12 / 365)',
      formulaText: `(Monthly Rent * 12 / 365) * ${exactBillableDays} billable days`,
      billableDays: exactBillableDays,
      dailyBaseRate: (monthlyBaseRent * 12) / 365,
      dailyCamRate: (monthlyCamNnn * 12) / 365,
    },
    {
      method: 'actual_360',
      label: 'Commercial Actual/360',
      formulaText: `(Monthly Rent * 12 / 360) * ${exactBillableDays} billable days`,
      billableDays: exactBillableDays,
      dailyBaseRate: (monthlyBaseRent * 12) / 360,
      dailyCamRate: (monthlyCamNnn * 12) / 360,
    },
  ];

  const methods = methodDefs.map((d) => {
    const proratedBaseRent = d.dailyBaseRate * d.billableDays;
    const proratedCamNnn = d.dailyCamRate * d.billableDays;
    const totalProratedRent = proratedBaseRent + proratedCamNnn;
    const totalDueAtSigning =
      eventType === 'move_in'
        ? totalProratedRent + securityDeposit + nextMonthAdd
        : totalProratedRent;

    return {
      method: d.method,
      label: d.label,
      formulaText: d.formulaText,
      daysInMonth,
      billableDays: d.billableDays,
      dailyBaseRate: Number(d.dailyBaseRate.toFixed(4)),
      dailyCamRate: Number(d.dailyCamRate.toFixed(4)),
      proratedBaseRent: round2(proratedBaseRent),
      proratedCamNnn: round2(proratedCamNnn),
      totalProratedRent: round2(totalProratedRent),
      totalDueAtSigning: round2(totalDueAtSigning),
    };
  });

  return {
    eventDate: input.eventDate,
    eventType,
    year,
    monthName,
    dayOfMonth,
    daysInMonth,
    exactBillableDays,
    banker30BillableDays,
    monthlyBaseRent: round2(monthlyBaseRent),
    monthlyCamNnn: round2(monthlyCamNnn),
    securityDeposit: round2(securityDeposit),
    includeNextFullMonth,
    methods,
  };
}

/**
 * Effective Rent & NNN vs. Full-Service Gross / Base-Year NPV Lease Comparator.
 */
export function compareLeaseOptions(input) {
  if (!input || typeof input !== 'object') {
    throw new Error('compareLeaseOptions requires an input object.');
  }

  const rsf = Number(input.rsf);
  if (!Number.isFinite(rsf) || rsf <= 0) {
    throw new Error('rsf must be a positive number.');
  }
  const termYears = Math.max(1, Math.min(30, Math.round(Number(input.termYears ?? 5))));
  const discountRatePct = Math.max(0, Number(input.discountRatePct ?? 7));
  const opExGrowthPct = Math.max(0, Number(input.opExGrowthPct ?? 3.5));

  const discountRate = discountRatePct / 100;
  const opExGrowth = opExGrowthPct / 100;
  const annuityFactor =
    discountRate > 1e-6
      ? (1 - Math.pow(1 + discountRate, -termYears)) / discountRate
      : termYears;

  const rawOptions = Array.isArray(input.options) ? input.options : [];
  if (rawOptions.length === 0) {
    throw new Error('options array must contain at least one lease proposal.');
  }

  const results = rawOptions.map((opt, idx) => {
    const leaseType = opt.leaseType || 'NNN';
    const baseRentPsf = Math.max(0, Number(opt.baseRentPsf) || 0);
    const annualEscalationPct = Math.max(0, Number(opt.annualEscalationPct) || 0);
    const freeRentMonths = Math.max(
      0,
      Math.min(termYears * 12, Number(opt.freeRentMonths) || 0)
    );
    const tiAllowancePsf = Math.max(0, Number(opt.tiAllowancePsf) || 0);
    const initialOpExPsf = Math.max(0, Number(opt.initialOpExPsf) || 0);
    const opExCapPct = Math.max(0, Number(opt.opExCapPct) || 0);
    const baseYearStopPsf = Math.max(0, Number(opt.baseYearStopPsf) || 0);

    let remainingFree = freeRentMonths;
    let totalBaseRent = 0;
    let totalOpExPassThrough = 0;
    let totalFreeRentValue = 0;
    const totalTiCredit = tiAllowancePsf * rsf;
    let npvTotalCost = -totalTiCredit;

    const years = [];

    for (let yr = 1; yr <= termYears; yr += 1) {
      const basePsf = baseRentPsf * Math.pow(1 + annualEscalationPct / 100, yr - 1);
      const baseRent = basePsf * rsf;

      const freeThisYear = Math.min(12, remainingFree);
      remainingFree -= freeThisYear;
      const freeRentCredit = (baseRent / 12) * freeThisYear;

      const effectiveGrowth =
        opExCapPct > 0 ? Math.min(opExGrowth, opExCapPct / 100) : opExGrowth;
      const projectedOpExPsf =
        initialOpExPsf * Math.pow(1 + effectiveGrowth, yr - 1);

      let opExPassThroughPsf = 0;
      if (leaseType === 'NNN') {
        opExPassThroughPsf = projectedOpExPsf;
      } else {
        const stop = baseYearStopPsf > 0 ? baseYearStopPsf : initialOpExPsf;
        opExPassThroughPsf = Math.max(0, projectedOpExPsf - stop);
      }

      const opExPassThrough = opExPassThroughPsf * rsf;
      const netCashFlow = baseRent - freeRentCredit + opExPassThrough;
      const pvCashFlow = netCashFlow / Math.pow(1 + discountRate, yr);

      totalBaseRent += baseRent;
      totalOpExPassThrough += opExPassThrough;
      totalFreeRentValue += freeRentCredit;
      npvTotalCost += pvCashFlow;

      years.push({
        year: yr,
        baseRentPsf: round2(basePsf),
        baseRent: round2(baseRent),
        freeRentCredit: round2(freeRentCredit),
        opExPassThrough: round2(opExPassThrough),
        netCashFlow: round2(netCashFlow),
        pvCashFlow: round2(pvCashFlow),
        totalPsf: round2(netCashFlow / rsf),
      });
    }

    const totalNominalCost =
      totalBaseRent - totalFreeRentValue + totalOpExPassThrough - totalTiCredit;
    const effectiveRentPsfYr = totalNominalCost / (rsf * termYears);
    const pvEffectiveRentPsfYr = npvTotalCost / (rsf * annuityFactor);
    const year1MonthlyTotal =
      ((years[0]?.baseRent || 0) + (years[0]?.opExPassThrough || 0)) / 12;

    return {
      id: opt.id || `opt_${idx + 1}`,
      name: opt.name || `Option ${idx + 1}`,
      leaseType,
      totalBaseRent: round2(totalBaseRent),
      totalOpExPassThrough: round2(totalOpExPassThrough),
      totalFreeRentValue: round2(totalFreeRentValue),
      totalTiCredit: round2(totalTiCredit),
      totalNominalCost: round2(totalNominalCost),
      npvTotalCost: round2(npvTotalCost),
      effectiveRentPsfYr: round2(effectiveRentPsfYr),
      pvEffectiveRentPsfYr: round2(pvEffectiveRentPsfYr),
      year1MonthlyTotal: round2(year1MonthlyTotal),
      years,
    };
  });

  const sortedByNpv = [...results].sort((a, b) => a.npvTotalCost - b.npvTotalCost);
  const lowestNpvOption = sortedByNpv[0];
  const highestNpvOption = sortedByNpv[sortedByNpv.length - 1];

  return {
    rsf,
    termYears,
    discountRatePct,
    opExGrowthPct,
    lowestNpvOptionId: lowestNpvOption.id,
    lowestNpvOptionName: lowestNpvOption.name,
    npvSpreadVsHighest: round2(highestNpvOption.npvTotalCost - lowestNpvOption.npvTotalCost),
    options: results,
  };
}

export function formatCamMarkdown(res) {
  const lines = [
    `# CAM Reconciliation — ${res.propertyName} (${res.reconciliationYear})`,
    '',
    `- **Building RSF:** ${res.buildingTotalRsf.toLocaleString('en-US')} SF | **Actual Occupancy:** ${formatPct(res.actualOccupancyPct, 1)} | **Gross-Up Threshold:** ${formatPct(res.grossUpThresholdPct, 1)} (${res.grossUpTriggered ? 'Applied to Variable Expenses' : 'Not Triggered'})`,
    `- **Actual OpEx:** ${formatCurrency(res.actualTotal)} | **Gross-Up Adjustment:** +${formatCurrency(res.grossUpTotalAdjustment)} | **Grossed-Up Pool:** ${formatCurrency(res.grossedUpTotal)}`,
    `- **Controllable Cap (${res.capType}, ${formatPct(res.controllableCapPct, 1)} × ${res.yearsSinceBase} yr):** Ceiling ${formatCurrency(res.controllableCapCeiling)} | **Cap Savings:** ${formatCurrency(res.capSavings)}`,
    `- **Admin Fee (${formatPct(res.adminFeePct, 1)}):** ${formatCurrency(res.adminFeeAmount)} | **Allowable CAM Pool:** **${formatCurrency(res.allowableCamPool)}** (${formatCurrency(res.allowableCamPsf)}/SF)`,
    '',
    '## Expense Breakdown',
    '',
    '| Expense | Category | Behavior | Actual | Gross-Up Adj | Grossed-Up | $/SF |',
    '| :--- | :--- | :--- | ---: | ---: | ---: | ---: |',
  ];

  for (const item of res.items) {
    lines.push(
      `| ${item.name} | ${item.category} | ${item.behavior} | ${formatCurrency(item.actualAmount)} | ${formatCurrency(item.grossUpAdjustment)} | ${formatCurrency(item.grossedUpAmount)} | ${formatCurrency(item.psfGrossedUp)} |`
    );
  }

  lines.push(
    '',
    '## Tenant Pro-Rata True-Up',
    '',
    '| Tenant | Lease Type | RSF | Share | Gross Share | Base-Year Stop | Net Recoverable | Est. Paid | True-Up | Status |',
    '| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |'
  );

  for (const t of res.tenants) {
    lines.push(
      `| ${t.name} | ${t.leaseType} | ${t.rsf.toLocaleString('en-US')} | ${formatPct(t.proRataSharePct)} | ${formatCurrency(t.grossShareAmount)} | ${formatCurrency(t.baseYearDeduction)} | ${formatCurrency(t.netRecoverableCam)} | ${formatCurrency(t.totalEstimatedPaid)} | ${formatCurrency(t.trueUpDelta)} | ${t.status} |`
    );
  }

  lines.push(
    '',
    `**Portfolio Totals:** Recoverable ${formatCurrency(res.totalTenantRecoverable)} | Collected ${formatCurrency(res.totalEstimatedCollected)} | **Net True-Up:** **${formatCurrency(res.netPortfolioTrueUp)}**`
  );

  return lines.join('\n');
}

export function formatProrationMarkdown(res) {
  const lines = [
    `# Prorated Rent Calculation — ${res.eventDate} (${res.eventType === 'move_in' ? 'Move-In' : 'Move-Out'})`,
    '',
    `- **Month:** ${res.monthName} ${res.year} (${res.daysInMonth} calendar days) | **Monthly Base Rent:** ${formatCurrency(res.monthlyBaseRent)} | **Monthly CAM/NNN:** ${formatCurrency(res.monthlyCamNnn)}`,
    `- **Security Deposit:** ${formatCurrency(res.securityDeposit)} | **Include Next Full Month:** ${res.includeNextFullMonth ? 'Yes' : 'No'}`,
    '',
    '| Method | Billable Days | Daily Base | Prorated Base | Prorated CAM | Total Prorated | Due at Signing |',
    '| :--- | ---: | ---: | ---: | ---: | ---: | ---: |',
  ];

  for (const m of res.methods) {
    lines.push(
      `| ${m.label} | ${m.billableDays} | ${formatCurrency(m.dailyBaseRate, 2)} | ${formatCurrency(m.proratedBaseRent)} | ${formatCurrency(m.proratedCamNnn)} | **${formatCurrency(m.totalProratedRent)}** | ${formatCurrency(m.totalDueAtSigning)} |`
    );
  }

  return lines.join('\n');
}

export function formatComparisonMarkdown(res) {
  const lines = [
    `# Commercial Lease NPV & Effective Rent Comparison (${res.rsf.toLocaleString('en-US')} RSF · ${res.termYears} Years)`,
    '',
    `- **Discount Rate:** ${formatPct(res.discountRatePct, 2)} | **OpEx Growth:** ${formatPct(res.opExGrowthPct, 2)}/yr`,
    `- **Lowest-NPV Option:** **${res.lowestNpvOptionName}** (saves **${formatCurrency(res.npvSpreadVsHighest)}** NPV vs. highest-cost option)`,
    '',
    '| Option | Lease Type | Nominal Cost | NPV Total Cost | Nominal Eff. Rent/SF | PV Eff. Rent/SF | Yr 1 Monthly |',
    '| :--- | :--- | ---: | ---: | ---: | ---: | ---: |',
  ];

  for (const o of res.options) {
    const marker = o.id === res.lowestNpvOptionId ? ' ★' : '';
    lines.push(
      `| ${o.name}${marker} | ${o.leaseType} | ${formatCurrency(o.totalNominalCost)} | **${formatCurrency(o.npvTotalCost)}** | ${formatCurrency(o.effectiveRentPsfYr)}/SF | **${formatCurrency(o.pvEffectiveRentPsfYr)}/SF** | ${formatCurrency(o.year1MonthlyTotal)} |`
    );
  }

  return lines.join('\n');
}
