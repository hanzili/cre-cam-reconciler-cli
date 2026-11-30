# cre-cam-reconciler-cli

A zero-dependency Node.js CLI & ESM library (`cre-cam`) for Commercial Real Estate property managers, lease administrators, and tenant-rep brokers to run **CAM Reconciliations** (with 95% occupancy gross-up on variable expenses only, controllable vs. non-controllable splits, cumulative/non-cumulative/compounding caps, base-year stops, and per-tenant true-ups), **Prorated Rent** across all 4 institutional day-count conventions, and **NNN vs. Full-Service Gross Effective Rent & NPV Comparisons**.

> **Prefer an interactive browser-local CRE desk with 2-page Executive Lease Abstracts, printable PDF/Excel exports, and zero server uploads?**
> Try **[LeaseAbstract (`https://camlease.hanzilla.co`)](https://camlease.hanzilla.co)** — 100% browser-local commercial real estate lease abstract, CAM reconciliation, NNN NPV comparator, and prorated rent studio.

## What It Models

- **CAM Reconciliation (`reconcile`):**
  - **95% Occupancy Gross-Up (Variable Expenses Only):** Automatically grosses up variable expenses (`actual / actualOcc * thresholdOcc`) when actual building occupancy falls below the lease threshold (default `95%`), while leaving fixed expenses (property taxes, insurance, fixed landscaping) untouched.
  - **Controllable vs. Non-Controllable Split & Caps:** Enforces `non_cumulative` (`prior × (1 + cap)`), `cumulative` (`prior × (1 + cap × years)`), or `compounding` (`prior × (1 + cap)^years`) ceilings strictly on controllable OpEx and reports exact tenant cap savings.
  - **Admin Fee & Tenant True-Up:** Applies management/admin fee %, computes pro-rata share (`tenantRSF / buildingRSF × months/12`), deducts Base Year / Full-Service Gross / Modified Gross expense stops, and outputs exact **Balance Due** or **Credit Owed** true-ups per tenant.
- **Prorated Rent (`prorate`):**
  - Calculates move-in or move-out proration (including commercial CAM/NNN, security deposit, and optional next-month due at signing) across all 4 methods:
    1. **Exact Days-in-Month** (leap-year aware: 28/29/30/31 days)
    2. **30-Day Banker's Month**
    3. **Annualized Daily (`× 12 ÷ 365`)**
    4. **Commercial Actual/360 (`× 12 ÷ 360`)**
- **Effective Rent & NNN NPV Comparator (`compare`):**
  - Compares NNN, Full-Service Gross, and Modified Gross proposals side by side with rent escalations, free-rent abatement, TI allowances at `t=0`, OpEx growth & caps, Base Year stops, **NPV Total Cost**, **Nominal Effective Rent ($/SF/yr)**, and **PV Effective Rent ($/SF/yr)**.

## Quick Usage

```bash
# 1. Run a full CAM reconciliation with 95% gross-up, 5% cumulative cap & tenant true-ups
node bin/cli.js reconcile samples/cam_reconciliation.json

# JSON output for pipelines / ERP integrations
node bin/cli.js reconcile samples/cam_reconciliation.json --format json

# 2. Prorate commercial rent + CAM for a mid-month move-in across all 4 methods
node bin/cli.js prorate --date 2026-03-16 --rent 6200 --cam 1550 --deposit 6200 --next-month

# 3. Compare NNN vs Full-Service Gross vs Modified Gross lease proposals by NPV
node bin/cli.js compare samples/nnn_vs_fsg_comparison.json
```

### Library Usage (ESM)

```js
import {
  reconcileCam,
  calculateProratedRent,
  compareLeaseOptions,
} from 'cre-cam-reconciler-cli';

const proration = calculateProratedRent({
  eventDate: '2026-03-16',
  eventType: 'move_in',
  monthlyBaseRent: 6200,
  monthlyCamNnn: 1550,
});
console.log(proration.methods);
```

## Running Tests

```bash
npm test
```

## License

MIT — see [LICENSE](LICENSE).
