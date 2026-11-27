// Report writing and the one place the kit prints to the terminal.
import fs from 'node:fs';
import path from 'node:path';
import { judge, pct } from './stats.mjs';

/** @typedef {import('./stats.mjs').Summary} Summary */
/** @typedef {import('./stats.mjs').Target} Target */
/** @typedef {import('./stats.mjs').Verdict} Verdict */

/**
 * @typedef {object} Report
 * @property {string} script
 * @property {string} target
 * @property {string} startedAt     ISO
 * @property {number} durationSec
 * @property {Record<string, string | number | boolean>} settings
 * @property {Summary[]} steps
 * @property {Target[]} targets
 * @property {Verdict[]} verdicts
 * @property {string[]} notes
 * @property {Record<string, unknown>} [extra]
 */

/** Prints one line to stdout. The kit's only output channel (the repo forbids console in app code). */
export function print(/** @type {string} */ line = '') {
  process.stdout.write(`${line}\n`);
}

/** Prints to stderr, for refusals and failures. */
export function printErr(/** @type {string} */ line) {
  process.stderr.write(`${line}\n`);
}

/**
 * @param {Summary[]} steps
 * @param {Target[]} targets
 * @returns {Verdict[]}
 */
export function verdictsFor(steps, targets) {
  /** @type {Verdict[]} */
  const out = [];
  for (const s of steps) { const v = judge(s, targets); if (v) out.push(v); }
  for (const t of targets) {
    if (t.label !== '*' && !steps.some((s) => s.label === t.label)) out.push({ label: t.label, pass: false, reasons: ['step never ran'] });
  }
  return out;
}

/** @param {number | null} v */
const cell = (v) => (v === null ? '-' : String(v));

/**
 * @param {Report} r
 * @returns {string}
 */
export function toMarkdown(r) {
  const lines = [
    `# Load report: ${r.script}`,
    '',
    `- Target: ${r.target}`,
    `- Started: ${r.startedAt}, ran ${r.durationSec} s`,
    `- Settings: ${Object.entries(r.settings).map(([k, v]) => `${k}=${v}`).join(', ') || 'defaults'}`,
    '',
    '| Step | Count | Rate/s | Errors | p50 ms | p95 ms | p99 ms | Max ms | Statuses |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---|',
    ...r.steps.map((s) => `| ${s.label} | ${s.count} | ${s.rps} | ${pct(s.errorRate)} | ${cell(s.p50)} | ${cell(s.p95)} | ${cell(s.p99)} | ${cell(s.max)} | ${Object.entries(s.statuses).map(([k, n]) => `${k}:${n}`).join(' ')} |`),
  ];
  if (r.verdicts.length) {
    lines.push('', '## Targets (starting assumptions, see docs/LOAD_AND_COST.md)', '');
    for (const v of r.verdicts) lines.push(`- ${v.pass ? 'PASS' : 'FAIL'} ${v.label}${v.reasons.length ? `: ${v.reasons.join('; ')}` : ''}`);
  }
  if (r.notes.length) lines.push('', '## Notes', '', ...r.notes.map((n) => `- ${n}`));
  if (r.extra && Object.keys(r.extra).length) lines.push('', '## Extra', '', '```json', JSON.stringify(r.extra, null, 2), '```');
  return `${lines.join('\n')}\n`;
}

/**
 * Writes <dir>/<script>-<time>.json and .md and prints the markdown.
 * @param {Report} r
 * @param {string} dir
 * @returns {{ json: string, md: string }}
 */
export function writeReport(r, dir) {
  fs.mkdirSync(dir, { recursive: true });
  const stamp = r.startedAt.replace(/[:.]/g, '-');
  const base = path.join(dir, `${r.script}-${stamp}`);
  const md = toMarkdown(r);
  fs.writeFileSync(`${base}.json`, `${JSON.stringify(r, null, 2)}\n`);
  fs.writeFileSync(`${base}.md`, md);
  print(md);
  print(`Report: ${base}.json and ${base}.md`);
  return { json: `${base}.json`, md: `${base}.md` };
}

/** True when every verdict passed (no verdicts counts as passed). */
export function allPassed(/** @type {Verdict[]} */ verdicts) {
  return verdicts.every((v) => v.pass);
}
