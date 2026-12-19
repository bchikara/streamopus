// Latency and error math for the load kit. Pure: no I/O, so __checks__/stats.check.mjs can pin it.

/** @typedef {{ label: string, ok: boolean, status: number | string, ms: number }} Sample */

/**
 * @typedef {object} Summary
 * @property {string} label
 * @property {number} count
 * @property {number} errors
 * @property {number} errorRate     0..1
 * @property {number} rps           completed requests per second over the window
 * @property {number | null} min
 * @property {number | null} mean
 * @property {number | null} p50
 * @property {number | null} p95
 * @property {number | null} p99
 * @property {number | null} max
 * @property {Record<string, number>} statuses  count per status code or error name
 */

/**
 * @typedef {object} Target
 * @property {string} label          step label, or '*' for every step
 * @property {number} [p95Ms]
 * @property {number} [p99Ms]
 * @property {number} [maxErrorRate] 0..1
 * @property {number} [minRps]
 * @property {number} [minCount]
 * @property {string} [expectStatus] a status that must appear at least once (e.g. '429')
 */

/** @typedef {{ label: string, pass: boolean, reasons: string[] }} Verdict */

/**
 * Nearest-rank percentile of an ascending array: the smallest value with at
 * least p% of the values at or below it. Empty input gives null.
 * @param {number[]} sorted ascending
 * @param {number} p 0..100
 * @returns {number | null}
 */
export function percentile(sorted, p) {
  if (!sorted.length) return null;
  if (p <= 0) return sorted[0];
  if (p >= 100) return sorted[sorted.length - 1];
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1];
}

/** @param {number} n */
const round = (n) => Math.round(n * 10) / 10;

/**
 * One step's numbers. Latency covers every sample (a slow error is still slow).
 * @param {string} label
 * @param {Sample[]} samples
 * @param {number} windowSec how long the step ran, for the rate
 * @returns {Summary}
 */
export function summarize(label, samples, windowSec) {
  const ms = samples.map((s) => s.ms).sort((a, b) => a - b);
  const errors = samples.filter((s) => !s.ok).length;
  /** @type {Record<string, number>} */
  const statuses = {};
  for (const s of samples) statuses[String(s.status)] = (statuses[String(s.status)] ?? 0) + 1;
  const total = ms.reduce((a, b) => a + b, 0);
  const pick = (/** @type {number} */ p) => { const v = percentile(ms, p); return v === null ? null : round(v); };
  return {
    label,
    count: samples.length,
    errors,
    errorRate: samples.length ? errors / samples.length : 0,
    rps: windowSec > 0 ? round(samples.length / windowSec) : 0,
    min: ms.length ? round(ms[0]) : null,
    mean: ms.length ? round(total / ms.length) : null,
    p50: pick(50),
    p95: pick(95),
    p99: pick(99),
    max: ms.length ? round(ms[ms.length - 1]) : null,
    statuses,
  };
}

/**
 * Groups samples by label and summarizes each, in first-seen order.
 * @param {Sample[]} samples
 * @param {number} windowSec
 * @returns {Summary[]}
 */
export function summarizeAll(samples, windowSec) {
  /** @type {Map<string, Sample[]>} */
  const byLabel = new Map();
  for (const s of samples) {
    const list = byLabel.get(s.label);
    if (list) list.push(s); else byLabel.set(s.label, [s]);
  }
  return [...byLabel.entries()].map(([label, list]) => summarize(label, list, windowSec));
}

/**
 * Checks one summary against every target naming it (or '*').
 * @param {Summary} s
 * @param {Target[]} targets
 * @returns {Verdict | null} null when no target applies
 */
export function judge(s, targets) {
  const mine = targets.filter((t) => t.label === s.label || t.label === '*');
  if (!mine.length) return null;
  /** @type {string[]} */
  const reasons = [];
  for (const t of mine) {
    if (t.p95Ms !== undefined && (s.p95 === null || s.p95 > t.p95Ms)) reasons.push(`p95 ${s.p95 ?? '-'} ms > ${t.p95Ms} ms`);
    if (t.p99Ms !== undefined && (s.p99 === null || s.p99 > t.p99Ms)) reasons.push(`p99 ${s.p99 ?? '-'} ms > ${t.p99Ms} ms`);
    if (t.maxErrorRate !== undefined && s.errorRate > t.maxErrorRate) reasons.push(`errors ${pct(s.errorRate)} > ${pct(t.maxErrorRate)}`);
    if (t.minRps !== undefined && s.rps < t.minRps) reasons.push(`rate ${s.rps}/s < ${t.minRps}/s`);
    if (t.minCount !== undefined && s.count < t.minCount) reasons.push(`only ${s.count} samples (< ${t.minCount})`);
    if (t.expectStatus !== undefined && !s.statuses[t.expectStatus]) reasons.push(`never saw ${t.expectStatus}`);
  }
  return { label: s.label, pass: reasons.length === 0, reasons };
}

/** @param {number} rate 0..1 */
export function pct(rate) {
  return `${round(rate * 100)}%`;
}

/**
 * Bytes per second as megabytes per second, one decimal.
 * @param {number} bytes
 * @param {number} ms
 */
export function mbPerSec(bytes, ms) {
  return ms > 0 ? round(bytes / 1_000_000 / (ms / 1000)) : 0;
}
