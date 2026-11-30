#!/usr/bin/env node
import fs from 'node:fs';
import {
  calculateProratedRent,
  compareLeaseOptions,
  formatCamMarkdown,
  formatComparisonMarkdown,
  formatProrationMarkdown,
  reconcileCam,
} from '../src/index.js';

const VERSION = '1.0.0';

function printHelp() {
  console.log(`cre-cam v${VERSION} — Commercial Real Estate CAM Reconciliation, Prorated Rent & NNN NPV CLI

Usage:
  cre-cam reconcile <cam.json> [--format md|json]
  cre-cam prorate --date YYYY-MM-DD --rent <amount> [options]
  cre-cam compare <leases.json> [--format md|json]

Prorate Options:
  --date <YYYY-MM-DD>     Move-in or move-out date (required)
  --rent <number>         Monthly base rent (required)
  --cam <number>          Monthly CAM / NNN charge (default: 0)
  --type <move_in|move_out> Proration direction (default: move_in)
  --deposit <number>      Security deposit added to due-at-signing (default: 0)
  --next-month            Include next full month in due-at-signing total

Global Options:
  --format <md|json>      Output format: md (Markdown) or json (default: md)
  -v, --version           Print version
  -h, --help              Show this help message

Interactive Browser GUI (Lease Abstract Studio, CAM Reconciliation & NNN NPV Comparator):
  https://camlease.hanzilla.co
`);
}

function readJsonFile(filePath) {
  if (!filePath) throw new Error('Missing input JSON file path.');
  const raw = fs.readFileSync(filePath, 'utf8');
  return JSON.parse(raw);
}

function parseFlags(args) {
  const flags = { format: 'md' };
  const positionals = [];
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    const next = () => {
      if (i + 1 >= args.length) throw new Error(`Missing value for ${a}`);
      i += 1;
      return args[i];
    };
    if (a === '-h' || a === '--help') flags.help = true;
    else if (a === '-v' || a === '--version') flags.version = true;
    else if (a === '--format') flags.format = next().toLowerCase();
    else if (a === '--date') flags.date = next();
    else if (a === '--rent') flags.rent = Number(next());
    else if (a === '--cam') flags.cam = Number(next());
    else if (a === '--type') flags.type = next();
    else if (a === '--deposit') flags.deposit = Number(next());
    else if (a === '--next-month') flags.nextMonth = true;
    else if (a.startsWith('-')) throw new Error(`Unknown option: ${a}`);
    else positionals.push(a);
  }
  if (!['md', 'markdown', 'json'].includes(flags.format)) {
    throw new Error('--format must be "md" or "json".');
  }
  return { flags, positionals };
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.length === 0 || argv.includes('-h') || argv.includes('--help')) {
    printHelp();
    process.exit(0);
  }
  if (argv.includes('-v') || argv.includes('--version')) {
    console.log(VERSION);
    process.exit(0);
  }

  const cmd = argv[0];
  const { flags, positionals } = parseFlags(argv.slice(1));

  if (cmd === 'reconcile') {
    const input = readJsonFile(positionals[0]);
    const result = reconcileCam(input);
    console.log(
      flags.format === 'json'
        ? JSON.stringify(result, null, 2)
        : formatCamMarkdown(result)
    );
    return;
  }

  if (cmd === 'prorate') {
    if (!flags.date || !Number.isFinite(flags.rent)) {
      throw new Error('prorate requires --date YYYY-MM-DD and --rent <number>.');
    }
    const result = calculateProratedRent({
      eventDate: flags.date,
      eventType: flags.type || 'move_in',
      monthlyBaseRent: flags.rent,
      monthlyCamNnn: flags.cam || 0,
      securityDeposit: flags.deposit || 0,
      includeNextFullMonth: Boolean(flags.nextMonth),
    });
    console.log(
      flags.format === 'json'
        ? JSON.stringify(result, null, 2)
        : formatProrationMarkdown(result)
    );
    return;
  }

  if (cmd === 'compare') {
    const input = readJsonFile(positionals[0]);
    const result = compareLeaseOptions(input);
    console.log(
      flags.format === 'json'
        ? JSON.stringify(result, null, 2)
        : formatComparisonMarkdown(result)
    );
    return;
  }

  throw new Error(`Unknown command "${cmd}". Run "cre-cam --help" for usage.`);
}

try {
  main();
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exit(1);
}
