import fs from 'node:fs';
import { expect, type Page } from '@playwright/test';

/**
 * axe-core in the page, without a new dependency: axe-core is already in the
 * workspace (eslint-plugin-jsx-a11y depends on it), so its browser build is
 * injected with addScriptTag. `@axe-core/playwright` is a thin wrapper over
 * the same call; switch to it if the owner adds it.
 *
 * Rules: WCAG 2.0, 2.1 and 2.2 A and AA. Serious and critical findings fail,
 * except the allow-listed ones below (each with its reason). Every finding,
 * whatever its impact, is appended to $A11Y_REPORT (JSON lines) when set, so a
 * run can be summed up per surface.
 */

const AXE_PATH = require.resolve('axe-core/axe.min.js');
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** Parts of the page that are not the app: the dev server's own issues badge (absent in production). */
const EXCLUDE = ['nextjs-portal'];

/**
 * Allowed serious or critical findings: `rule` on nodes whose axe selector or
 * HTML contains `target`, with the reason. Keep this short; each one is also a
 * known gap in docs/ACCESSIBILITY.md.
 */
export const ALLOW: Array<{ rule: string; target: string; reason: string }> = [
  {
    rule: 'target-size',
    target: 'data-clip-fade',
    reason: 'Editor fade handles on a clip (9 px). WCAG 2.5.8 "equivalent" exception: the same fades are set in the clip\'s Sound card, "Fade in (s)" and "Fade out (s)" fields, which meet 24 px.',
  },
  {
    rule: 'target-size',
    target: 'data-edge=',
    reason: 'Editor trim edges (9 px wide, full clip height) sit exactly on a cut between two clips; wider ones would overlap the neighbour\'s. Known gap: a 24 px hit area that does not take the neighbour\'s edge is to be designed with the editor work. Keyboard: the edge is a slider (arrow keys trim by a frame).',
  },
  {
    rule: 'nested-interactive',
    target: 'data-testid="edit-',
    reason: 'Editor timeline clip (and gap) is a selectable button that holds its own trim and fade sliders. Known gap: moving the handles out of the button changes the timeline\'s DOM that every editor spec drives; all of them stay reachable by Tab.',
  },
];

export interface AxeNode { target: string[]; html: string; failureSummary?: string }
export interface AxeViolation { id: string; impact: 'minor' | 'moderate' | 'serious' | 'critical' | null; help: string; nodes: AxeNode[] }

function allowed(v: AxeViolation, n: AxeNode): boolean {
  const target = `${n.target.join(' ')} ${n.html}`;
  return ALLOW.some((a) => a.rule === v.id && target.includes(a.target));
}

/** Runs axe on the page as it is now and returns every violation. */
export async function axe(page: Page): Promise<AxeViolation[]> {
  const loaded = await page.evaluate(() => typeof (window as unknown as { axe?: unknown }).axe !== 'undefined');
  if (!loaded) await page.addScriptTag({ path: AXE_PATH });
  return page.evaluate(async ({ tags, exclude }) => {
    const w = window as unknown as { axe: { run: (ctx: unknown, opts: unknown) => Promise<{ violations: unknown[] }> } };
    const ctx = { exclude: exclude.map((s) => [s]) };
    const r = await w.axe.run(ctx, { runOnly: { type: 'tag', values: tags }, resultTypes: ['violations'] });
    return r.violations as never;
  }, { tags: TAGS, exclude: EXCLUDE });
}

/** Serious and critical findings that are not allow-listed, one line each. */
export function blocking(found: AxeViolation[]): string[] {
  const out: string[] = [];
  for (const v of found) {
    if (v.impact !== 'serious' && v.impact !== 'critical') continue;
    for (const n of v.nodes) if (!allowed(v, n)) out.push(`${v.impact} ${v.id}: ${n.target.join(' ')} (${v.help})`);
  }
  return out;
}

function record(surface: string, found: AxeViolation[]): void {
  const file = process.env.A11Y_REPORT;
  if (!file) return;
  const counts: Record<string, number> = {};
  for (const v of found) counts[v.impact ?? 'none'] = (counts[v.impact ?? 'none'] ?? 0) + v.nodes.length;
  const rules = found.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, sample: v.nodes.slice(0, 4).map((n) => `${n.target.join(' ')} :: ${n.html.slice(0, 160)} :: ${(n.failureSummary ?? '').slice(0, 220)}`) }));
  fs.appendFileSync(file, `${JSON.stringify({ surface, counts, blocking: blocking(found).length, rules })}\n`);
}

/** Scans `surface` and fails (softly, so every surface still runs) on serious or critical findings. */
export async function expectAccessible(page: Page, surface: string): Promise<void> {
  // Let entrance animations and late paints settle so contrast is read on the final colours.
  await page.waitForTimeout(600);
  const found = await axe(page);
  record(surface, found);
  expect.soft(blocking(found), `${surface}: serious or critical axe findings`).toEqual([]);
}
