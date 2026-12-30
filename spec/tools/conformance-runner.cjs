#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { runConformance, markdownReport } = require('./lib/runner.cjs');

function usage() {
  return [
    'usage: conformance-runner.cjs --adapter <path> [--suite <suite.json>] [--pack <pack.ccpack>]',
    '         [--mode pr|release|all] [--stages l0,l1,l2,bench,size]',
    '         [--disable-capabilities <id,id>]',
    '         [--out <report.json>] [--markdown <report.md>] [--timeout <ms>]',
    '',
    'Adapter protocol v1: <adapter> capabilities | eval | render | bench',
    'Exit codes: 0 = conformance passed, 1 = conformance failed, 2 = usage/I/O error.',
  ].join('\n');
}

function parseArgs(argv) {
  const opts = { mode: 'all', disableCapabilities: [], timeoutMs: 60000 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`${a} requires a value`);
      return argv[++i];
    };
    if (a === '--adapter') opts.adapter = next();
    else if (a === '--suite') opts.suite = next();
    else if (a === '--pack') opts.pack = next();
    else if (a === '--mode') opts.mode = next();
    else if (a === '--stages') opts.stages = next().split(',').map(s => s.trim()).filter(Boolean);
    else if (a === '--disable-capabilities') opts.disableCapabilities = next().split(',').map(s => s.trim()).filter(Boolean);
    else if (a === '--out') opts.out = next();
    else if (a === '--markdown') opts.markdown = next();
    else if (a === '--timeout') opts.timeoutMs = Number(next());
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
  if (!opts.adapter) {
    console.error(`ERROR usage: --adapter is required\n${usage()}`);
    return 2;
  }
  if (!['pr', 'release', 'all'].includes(opts.mode)) {
    console.error(`ERROR usage: invalid mode ${opts.mode}`);
    return 2;
  }
  if (!Number.isFinite(opts.timeoutMs) || opts.timeoutMs <= 0) {
    console.error('ERROR usage: --timeout must be a positive number of milliseconds');
    return 2;
  }
  if (opts.stages) {
    const valid = new Set(['l0', 'l1', 'l2', 'bench', 'size']);
    const bad = opts.stages.find(s => !valid.has(s));
    if (bad || !opts.stages.length) {
      console.error(`ERROR usage: invalid --stages value${bad ? `: ${bad}` : ''}`);
      return 2;
    }
  }
  let report;
  try {
    report = runConformance({
      adapterPath: opts.adapter,
      suitePath: opts.suite || null,
      packPath: opts.pack || null,
      mode: opts.mode,
      stages: opts.stages || null,
      disableCapabilities: opts.disableCapabilities,
      timeoutMs: opts.timeoutMs,
    });
  } catch (e) {
    console.error(`ERROR: ${e.stack || e.message || e}`);
    return 2;
  }
  const json = JSON.stringify(report, null, 2);
  if (opts.out) {
    const p = path.resolve(opts.out);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, json + '\n');
  }
  const md = markdownReport(report);
  if (opts.markdown) {
    const p = path.resolve(opts.markdown);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, md);
  }
  if (!opts.out) console.log(json);
  else console.error(`report written: ${path.resolve(opts.out)}${opts.markdown ? `, ${path.resolve(opts.markdown)}` : ''}`);
  if (!opts.out && opts.markdown) console.error(`markdown written: ${path.resolve(opts.markdown)}`);
  return report.ok ? 0 : 1;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { main };
