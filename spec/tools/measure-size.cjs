#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { measureSize, markdownSize } = require('./lib/size.cjs');

function usage() {
  return [
    'usage: measure-size.cjs [--pack <file.ccpack>] [--zip <release.zip>]',
    '         [--engine-binary <file>] [--engine-source <path>]...',
    '         [--capability-binary <file>] [--capability-source <path>]...',
    '         [--out <size.json>] [--markdown <size.md>]',
    '',
    'Exit codes: 0 = within configured budget (or nothing to fail), 1 = budget exceeded, 2 = usage/I/O error.',
  ].join('\n');
}

function parseArgs(argv) {
  const opts = { engineSource: [], capabilitySource: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`${a} requires a value`);
      return argv[++i];
    };
    if (a === '--pack') opts.pack = next();
    else if (a === '--zip') opts.zip = next();
    else if (a === '--engine-binary') opts.engineBinary = next();
    else if (a === '--engine-source') opts.engineSource.push(next());
    else if (a === '--capability-binary') opts.capabilityBinary = next();
    else if (a === '--capability-source') opts.capabilitySource.push(next());
    else if (a === '--out') opts.out = next();
    else if (a === '--markdown') opts.markdown = next();
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`unexpected argument: ${a}`);
  }
  return opts;
}

function main(argv) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (e) {
    console.error(`ERROR usage: ${e.message}`);
    console.error(usage());
    return 2;
  }
  if (opts.help) {
    console.log(usage());
    return 0;
  }
  if (!opts.pack && !opts.zip && !opts.engineBinary && !opts.engineSource.length && !opts.capabilityBinary && !opts.capabilitySource.length) {
    console.error(`ERROR usage: at least one measurement input is required\n${usage()}`);
    return 2;
  }
  for (const p of [opts.pack, opts.zip, opts.engineBinary, opts.capabilityBinary, ...opts.engineSource, ...opts.capabilitySource].filter(Boolean)) {
    if (!fs.existsSync(p)) {
      console.error(`ERROR: input does not exist: ${path.resolve(p)}`);
      return 2;
    }
  }
  let report;
  try {
    report = measureSize({
      packPath: opts.pack,
      zipPath: opts.zip,
      engineBinaryPath: opts.engineBinary,
      engineSourcePaths: opts.engineSource,
      capabilityBinaryPath: opts.capabilityBinary,
      capabilitySourcePaths: opts.capabilitySource,
    });
  } catch (e) {
    console.error(`ERROR: ${e.message}`);
    return 2;
  }
  const json = JSON.stringify(report, null, 2);
  if (opts.out) {
    const p = path.resolve(opts.out);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, json + '\n');
  }
  const md = markdownSize(report);
  if (opts.markdown) {
    const p = path.resolve(opts.markdown);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, md);
  }
  if (!opts.out) console.log(json);
  else console.error(`size report written: ${path.resolve(opts.out)}${opts.markdown ? `, ${path.resolve(opts.markdown)}` : ''}`);
  for (const c of report.checks) {
    if (!c.pass) console.error(`BUDGET FAIL ${c.id}: ${c.actual} > ${c.limit}`);
  }
  return report.ok ? 0 : 1;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { main };
