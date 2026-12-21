import type { Page } from '@playwright/test';
import type { OverflowIssue } from './overflow';

/**
 * Hover, focus and shadow bugs on rounded UI (docs/ROUNDED_UI_AUDIT.md; owner, 2026-12-20: "wherever there is a
 * rounded border thing there are issues, either with the chip or the hover state"). Measured on the page as drawn:
 * - `spill`: a fill (hover, selected) with square corners painted into the corner of a rounded, bordered parent
 *   that does not clip it: the square shows past the parent's curve (a list row's hover in a LIST_CARD).
 * - `hover-shift`: hovering a control changes its layout size, or moves a neighbour (a border that thickens on
 *   hover). Transforms (a press, a lift) do not count: they move nothing else.
 * - `shadow`: a hard drop shadow cut by an overflow ancestor (a lime button at the bottom of a scrolling panel).
 * - `focus-clipped`: the keyboard focus ring drawn outside a control and cut by an overflow ancestor.
 * Elements (or an ancestor) marked `data-overflow-ok` are skipped.
 */

export type RoundedIssue = Omit<OverflowIssue, 'kind'> & { kind: 'spill' | 'hover-shift' | 'shadow' | 'focus-clipped' };

const MARK = 'data-rounded-probe';

/** Marks up to `max` visible rounded controls and pills in the viewport; returns how many. */
async function markCandidates(page: Page, max: number): Promise<number> {
  return page.evaluate(({ max: limit, mark }) => {
    document.querySelectorAll(`[${mark}]`).forEach((e) => e.removeAttribute(mark));
    const SEL = 'button,a[href],[role=button],[role=tab],[role=radio],[role=option],[role=menuitem],[role=switch],label,li,summary';
    const vw = document.documentElement.clientWidth; const vh = window.innerHeight;
    let n = 0;
    for (const el of Array.from(document.body.querySelectorAll(SEL))) {
      if (n >= limit) break;
      if (el.closest('[data-overflow-ok]') || (el as HTMLButtonElement).disabled) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 8 || r.height < 8 || r.bottom < 0 || r.top > vh || r.right < 0 || r.left > vw) continue;
      const s = getComputedStyle(el);
      if (s.visibility === 'hidden' || Number(s.opacity) < 0.05) continue;
      // Rounded itself, or inside a rounded box within three levels (a row in a card, a choice in a pill track).
      let rounded = parseFloat(s.borderTopLeftRadius) >= 6;
      for (let a = el.parentElement, i = 0; !rounded && a && i < 3; a = a.parentElement, i += 1) rounded = parseFloat(getComputedStyle(a).borderTopLeftRadius) >= 6;
      if (!rounded) continue;
      el.setAttribute(mark, String(n));
      n += 1;
    }
    return n;
  }, { max, mark: MARK });
}

/** Layout boxes (offset*, which ignore transforms) of the element and its siblings, to compare after a hover. */
async function boxes(page: Page, i: number): Promise<number[][]> {
  return page.evaluate(({ i: at, mark }) => {
    const el = document.querySelector<HTMLElement>(`[${mark}="${at}"]`);
    if (!el) return [];
    const kids = el.parentElement ? Array.from(el.parentElement.children) as HTMLElement[] : [el];
    return kids.map((k) => [k.offsetLeft, k.offsetTop, k.offsetWidth, k.offsetHeight]);
  }, { i, mark: MARK });
}

/** Square fills painted into a rounded parent's corner, in and around the element `i` (or the whole page when -1). */
async function spills(page: Page, i: number): Promise<Array<{ el: string; detail: string }>> {
  return page.evaluate(({ i: at, mark }) => {
    const out: Array<{ el: string; detail: string }> = [];
    const name = (e: Element) => {
      const id = e.getAttribute('data-testid') ?? e.getAttribute('aria-label') ?? e.getAttribute('role') ?? '';
      const text = ((e as HTMLElement).innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
      return `${e.tagName.toLowerCase()}${id ? `[${id}]` : ''}${text ? ` "${text}"` : ''}`;
    };
    const filled = (s: CSSStyleDeclaration) => {
      const m = s.backgroundColor.match(/[\d.]+/g);
      return (m !== null && m.length >= 3 && (m.length < 4 || Number(m[3]) > 0.05)) || s.backgroundImage !== 'none';
    };
    const root = at < 0 ? document.body : document.querySelector(`[${mark}="${at}"]`);
    if (!root) return out;
    const nodes: Element[] = [root, ...Array.from(root.querySelectorAll('*')).slice(0, at < 0 ? 5000 : 40)];
    for (let a = root.parentElement, k = 0; a && k < 3; a = a.parentElement, k += 1) nodes.push(a);
    for (const n of nodes) {
      if (n.closest('[data-overflow-ok]')) continue;
      const s = getComputedStyle(n);
      if (!filled(s)) continue;
      const r = n.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) continue;
      // The nearest rounded, outlined or filled box around it that does not clip.
      for (let p = n.parentElement; p && p !== document.body; p = p.parentElement) {
        const ps = getComputedStyle(p);
        if (ps.overflowX !== 'visible' || ps.overflowY !== 'visible') break;
        const outlined = parseFloat(ps.borderTopWidth) > 0 || filled(ps) || /\d+px \d+px/.test(ps.boxShadow);
        if (!outlined) continue;
        // A fill the same colour as the parent's shows nothing past the curve.
        if (ps.backgroundColor === s.backgroundColor && s.backgroundImage === 'none' && parseFloat(ps.borderTopWidth) === 0) break;
        const pr = p.getBoundingClientRect();
        const bl = parseFloat(ps.borderLeftWidth); const bt = parseFloat(ps.borderTopWidth);
        const br = parseFloat(ps.borderRightWidth); const bb = parseFloat(ps.borderBottomWidth);
        const box = { l: pr.left + bl, t: pr.top + bt, r: pr.right - br, b: pr.bottom - bb };
        const corners: Array<[string, string, boolean]> = [
          ['TopLeft', 'top left', r.left <= box.l + 1 && r.top <= box.t + 1],
          ['TopRight', 'top right', r.right >= box.r - 1 && r.top <= box.t + 1],
          ['BottomLeft', 'bottom left', r.left <= box.l + 1 && r.bottom >= box.b - 1],
          ['BottomRight', 'bottom right', r.right >= box.r - 1 && r.bottom >= box.b - 1],
        ];
        for (const [key, label, touches] of corners) {
          const outer = parseFloat(ps[`border${key}Radius` as 'borderTopLeftRadius']);
          const inner = outer - Math.max(bl, bt);
          const own = parseFloat(s[`border${key}Radius` as 'borderTopLeftRadius']);
          if (touches && inner > 3 && own < inner - 2) {
            out.push({ el: name(n), detail: `square ${label} corner (${Math.round(own)}px) inside ${name(p)} rounded ${Math.round(outer)}px` });
            break;
          }
        }
        break;
      }
    }
    return out;
  }, { i, mark: MARK });
}

/**
 * Hovers each rounded control in view (up to `max`) and reports fills that spill past a rounded parent and
 * hovers that move layout. Moves the mouse; leaves it in the corner.
 */
export async function findHoverIssues(page: Page, max = 60): Promise<RoundedIssue[]> {
  const out: RoundedIssue[] = [];
  const n = await markCandidates(page, max);
  for (let i = 0; i < n; i += 1) {
    const loc = page.locator(`[${MARK}="${i}"]`);
    const box = await loc.boundingBox().catch(() => null);
    if (!box) continue;
    await page.mouse.move(1, 1);
    const before = await boxes(page, i);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(220);
    const after = await boxes(page, i);
    const moved = before.length === after.length && before.some((b, k) => b.some((v, j) => Math.abs(v - after[k][j]) > 0.5));
    const label = await loc.evaluate((e) => `${e.tagName.toLowerCase()} "${(e as HTMLElement).innerText.replace(/\s+/g, ' ').trim().slice(0, 40)}"`).catch(() => `#${i}`);
    if (moved) out.push({ kind: 'hover-shift', el: label, detail: 'hover changes the layout size or moves a neighbour' });
    for (const s of await spills(page, i)) out.push({ kind: 'spill', el: s.el, detail: `on hover of ${label}: ${s.detail}` });
  }
  await page.mouse.move(1, 1);
  // Fills already showing (a selected row, a picked choice) spill without a hover.
  for (const s of await spills(page, -1)) out.push({ kind: 'spill', el: s.el, detail: s.detail });
  return dedupe(out);
}

/** Hard drop shadows (box-shadow with a y offset) cut by an overflow ancestor. */
export async function findClippedShadows(page: Page): Promise<RoundedIssue[]> {
  const found = await page.evaluate(() => {
    const out: Array<{ el: string; detail: string }> = [];
    for (const el of Array.from(document.body.querySelectorAll('*'))) {
      const s = getComputedStyle(el);
      if (s.boxShadow === 'none' || el.closest('[data-overflow-ok]')) continue;
      const m = s.boxShadow.match(/(-?[\d.]+)px (-?[\d.]+)px (-?[\d.]+)px(?: (-?[\d.]+)px)?/);
      if (!m || s.boxShadow.includes('inset')) continue;
      const [x, y, blur, spread = '0'] = m.slice(1).map((v) => v ?? '0');
      const dy = Number(y) + Number(blur) + Number(spread); const dx = Math.abs(Number(x)) + Number(blur) + Number(spread);
      if (dy < 2 && dx < 2) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 8 || r.height < 8 || s.visibility === 'hidden') continue;
      for (let a = el.parentElement; a && a !== document.body && a !== document.documentElement; a = a.parentElement) {
        const as = getComputedStyle(a);
        if (as.overflowX === 'visible' && as.overflowY === 'visible') continue;
        const ar = a.getBoundingClientRect();
        const bottom = ar.top + parseFloat(as.borderTopWidth) + (a as HTMLElement).clientHeight;
        const right = ar.left + parseFloat(as.borderLeftWidth) + (a as HTMLElement).clientWidth;
        // Cut only when the element itself is in view there (scrolled-away content is not a bug).
        const inView = r.bottom <= bottom + 0.5 && r.top >= ar.top && r.right <= right + 0.5;
        if (inView && (r.bottom + dy > bottom + 0.5 || r.right + dx > right + 0.5)) {
          const text = ((el as HTMLElement).innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
          out.push({ el: `${el.tagName.toLowerCase()}${text ? ` "${text}"` : ''}`, detail: `shadow cut by ${a.tagName.toLowerCase()}.${String((a as HTMLElement).className).split(' ').slice(0, 3).join('.')}` });
        }
        break;
      }
    }
    return out;
  });
  return dedupe(found.map((f) => ({ kind: 'shadow' as const, ...f })));
}

/** Tabs through up to `max` stops and reports focus rings drawn outside a control and cut by an overflow ancestor. */
export async function findClippedFocus(page: Page, max = 40): Promise<RoundedIssue[]> {
  const out: RoundedIssue[] = [];
  await page.mouse.click(1, 1).catch(() => undefined);
  for (let i = 0; i < max; i += 1) {
    await page.keyboard.press('Tab');
    const hit = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body || el.closest('[data-overflow-ok]')) return null;
      const s = getComputedStyle(el);
      const reach = s.outlineStyle === 'none' ? 0 : parseFloat(s.outlineWidth) + parseFloat(s.outlineOffset);
      if (reach <= 0.5) return null;
      const r = el.getBoundingClientRect();
      for (let a = el.parentElement; a && a !== document.body && a !== document.documentElement; a = a.parentElement) {
        const as = getComputedStyle(a);
        if (as.overflowX === 'visible' && as.overflowY === 'visible') continue;
        const ar = a.getBoundingClientRect();
        const l = ar.left + parseFloat(as.borderLeftWidth); const t = ar.top + parseFloat(as.borderTopWidth);
        const rr = l + (a as HTMLElement).clientWidth; const b = t + (a as HTMLElement).clientHeight;
        // Only when the control itself is fully in view: a ring cut on a half-scrolled row is not the bug.
        if (r.left < l || r.top < t || r.right > rr || r.bottom > b) return null;
        if (r.left - reach < l - 0.5 || r.top - reach < t - 0.5 || r.right + reach > rr + 0.5 || r.bottom + reach > b + 0.5) {
          const text = ((el as HTMLElement).innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
          return { el: `${el.tagName.toLowerCase()}${el.getAttribute('aria-label') ? `[${el.getAttribute('aria-label')}]` : ''}${text ? ` "${text}"` : ''}`, detail: `ring ${reach}px outside, cut by ${a.tagName.toLowerCase()} (overflow ${as.overflowX}/${as.overflowY}); use the inset ring (FOCUS_INSET, SEG_FOCUS)` };
        }
        return null;
      }
      return null;
    });
    if (hit) out.push({ kind: 'focus-clipped', ...hit });
  }
  return dedupe(out);
}

function dedupe(list: RoundedIssue[]): RoundedIssue[] {
  const seen = new Set<string>();
  return list.filter((i) => { const k = `${i.kind}|${i.el}`; if (seen.has(k)) return false; seen.add(k); return true; });
}
