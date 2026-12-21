import type { Page } from '@playwright/test';

/**
 * Finds the UI bugs of docs/UI_OVERFLOW_AUDIT.md on the page as it is drawn now:
 * - `trapped`: a position:fixed overlay inside an ancestor with transform, filter, backdrop-filter, perspective,
 *   contain or will-change. That ancestor becomes its containing block, so a "full screen" panel is sized and
 *   placed by the ancestor (the Ask Cue panel was 64 px tall inside the blurred app bar). Fix: components/tape/Portal.
 * - `clipped`: a control, menu, dialog, tooltip or chip cut by an overflow:hidden/clip ancestor that contains it.
 * - `offscreen`: a menu, dialog, tooltip or listbox partly outside the viewport.
 * - `text`: a button, link, tab or pill whose label is wider than the control (no ellipsis).
 * - `row`: a flex row that does not wrap and whose children run past its edge (the "All recorded" pills).
 * - `sideways`: the page scrolls sideways; lists the outermost elements past the right edge.
 * Elements (or an ancestor) marked `data-overflow-ok` are skipped: say why next to the attribute.
 */
export interface OverflowIssue { kind: 'trapped' | 'clipped' | 'offscreen' | 'text' | 'row' | 'sideways'; el: string; detail: string }

export async function findOverflow(page: Page): Promise<OverflowIssue[]> {
  return page.evaluate(() => {
    const out: Array<{ kind: 'trapped' | 'clipped' | 'offscreen' | 'text' | 'row' | 'sideways'; el: string; detail: string }> = [];
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    const T = 1.5;
    const OVERLAY = '[role=menu],[role=dialog],[role=alertdialog],[role=tooltip],[role=listbox],[role=tooltip],[data-popover]';
    const CONTROL = 'button,a[href],[role=button],[role=tab],[role=menuitem],[role=option],[role=radio],[role=switch],input:not([type=hidden]),select,textarea,label';
    const cache = new Map<Element, CSSStyleDeclaration>();
    const cs = (el: Element): CSSStyleDeclaration => { let v = cache.get(el); if (!v) { v = getComputedStyle(el); cache.set(el, v); } return v; };
    const name = (el: Element): string => {
      const h = el as HTMLElement;
      const id = h.getAttribute('data-testid') ?? h.getAttribute('aria-label') ?? h.getAttribute('role') ?? '';
      const text = (h.innerText ?? h.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
      return `${el.tagName.toLowerCase()}${id ? `[${id}]` : ''}${text ? ` "${text}"` : ''}`;
    };
    const shown = (el: Element): boolean => {
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return false;
      const s = cs(el);
      return s.visibility !== 'hidden' && Number(s.opacity) > 0.05;
    };
    const ok = (el: Element) => el.closest('[data-overflow-ok]') !== null;
    const traps = (s: CSSStyleDeclaration): string | null => {
      if (s.transform !== 'none') return `transform ${s.transform.slice(0, 30)}`;
      if (s.filter !== 'none') return `filter ${s.filter}`;
      const bf = s.backdropFilter || (s as unknown as Record<string, string>).webkitBackdropFilter;
      if (bf && bf !== 'none') return `backdrop-filter ${bf}`;
      if (s.perspective !== 'none') return 'perspective';
      if (/paint|layout|strict|content/.test(s.contain)) return `contain ${s.contain}`;
      if (/transform|filter|perspective/.test(s.willChange)) return `will-change ${s.willChange}`;
      if (s.containerType && s.containerType !== 'normal') return `container-type ${s.containerType}`;
      return null;
    };
    const clips = (s: CSSStyleDeclaration) => s.overflowX !== 'visible' || s.overflowY !== 'visible';
    const scrolls = (s: CSSStyleDeclaration) => /auto|scroll/.test(s.overflowX + s.overflowY);
    const all = Array.from(document.body.querySelectorAll('*'));

    // Fixed overlays trapped by an ancestor smaller than the screen.
    for (const el of all) {
      const s = cs(el);
      if (s.position !== 'fixed' || !shown(el) || ok(el)) continue;
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
        const why = traps(cs(a));
        if (!why) continue;
        const ar = a.getBoundingClientRect();
        if (ar.width < vw - 2 || ar.height < vh - 2) out.push({ kind: 'trapped', el: name(el), detail: `inside ${name(a)} (${why}; ${Math.round(ar.width)}x${Math.round(ar.height)})` });
        break;
      }
    }

    // The ancestor whose box clips `el`: for absolute and fixed elements only one that holds their containing block.
    const clipper = (el: Element): Element | null => {
      const pos = cs(el).position;
      let cb: Element | null = null;
      if (pos === 'absolute') cb = (el as HTMLElement).offsetParent;
      if (pos === 'fixed') {
        for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) if (traps(cs(a))) { cb = a; break; }
        if (!cb) return null;
      }
      for (let a = el.parentElement; a && a !== document.body && a !== document.documentElement; a = a.parentElement) {
        if (cb && !(a === cb || a.contains(cb))) continue;
        if (clips(cs(a))) return a;
      }
      return null;
    };

    for (const el of all) {
      if (ok(el) || !shown(el)) continue;
      const isOverlay = el.matches(OVERLAY);
      const isControl = el.matches(CONTROL);
      const s = cs(el);
      const r = el.getBoundingClientRect();
      if (isOverlay && (r.left < -T || r.right > vw + T || r.top < -T || (s.position === 'fixed' && r.bottom > vh + T))) {
        out.push({ kind: 'offscreen', el: name(el), detail: `rect ${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)} vs ${vw}x${vh}` });
      }
      if (isOverlay || isControl) {
        const a = clipper(el);
        if (a) {
          const as = cs(a);
          // Inside a scroller only overlays count: other content is meant to scroll into view.
          if (!scrolls(as) || isOverlay) {
            const ar = a.getBoundingClientRect();
            const bl = parseFloat(as.borderLeftWidth); const bt = parseFloat(as.borderTopWidth);
            const box = { l: ar.left + bl, t: ar.top + bt, r: ar.left + bl + (a as HTMLElement).clientWidth, b: ar.top + bt + (a as HTMLElement).clientHeight };
            const vis = Math.max(0, Math.min(r.right, box.r) - Math.max(r.left, box.l)) * Math.max(0, Math.min(r.bottom, box.b) - Math.max(r.top, box.t));
            // Partly cut, not wholly out of view (a hidden carousel slide or a closed drawer is not a bug).
            if (vis > 0 && vis < r.width * r.height * 0.97 && (r.left < box.l - T || r.right > box.r + T || r.top < box.t - T || r.bottom > box.b + T)) {
              out.push({ kind: 'clipped', el: name(el), detail: `cut by ${name(a)} (overflow ${as.overflowX}/${as.overflowY})` });
            }
          }
        }
      }
      const pill = isControl || (el.tagName === 'SPAN' && s.borderRadius.startsWith('9999') && s.display !== 'inline');
      if (pill && !/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && s.textOverflow !== 'ellipsis' && !scrolls(s)) {
        const h = el as HTMLElement;
        // A badge placed out of the control on purpose (a count on a bell) is not text overflow.
        const badge = () => Array.from(h.querySelectorAll('*')).some((d) => /absolute|fixed/.test(cs(d).position));
        if (h.scrollWidth > h.clientWidth + 2 && h.clientWidth > 0 && h.innerText.trim() && !badge()) out.push({ kind: 'text', el: name(el), detail: `content ${h.scrollWidth}px in ${h.clientWidth}px` });
      }
      if (/flex/.test(s.display) && s.flexWrap === 'nowrap' && s.flexDirection.startsWith('row') && !scrolls(s) && s.overflowX === 'visible') {
        const kids = Array.from(el.children).filter((k) => shown(k) && !/absolute|fixed/.test(cs(k).position));
        // A negative margin (a close button pulled to the corner, -mr-1) is meant to stick out by that much.
        const pull = (k: Element, side: 'Left' | 'Right') => Math.max(0, -parseFloat(cs(k)[`margin${side}`]) || 0);
        const over = kids.find((k) => { const kr = k.getBoundingClientRect(); return kr.right > r.right + T + pull(k, 'Right') || kr.left < r.left - T - pull(k, 'Left'); });
        if (over && kids.length > 1) out.push({ kind: 'row', el: name(el), detail: `child ${name(over)} runs past the row (${Math.round(over.getBoundingClientRect().right - r.right)}px)` });
      }
    }

    if (document.documentElement.scrollWidth > vw + 1) {
      const pastSet = new Set(all.filter((el) => el.getBoundingClientRect().right > vw + T && shown(el) && !ok(el)));
      const outer = Array.from(pastSet).filter((el) => { for (let a = el.parentElement; a; a = a.parentElement) if (pastSet.has(a)) return false; return true; });
      for (const el of outer.slice(0, 5)) out.push({ kind: 'sideways', el: name(el), detail: `right edge ${Math.round(el.getBoundingClientRect().right)} > ${vw}` });
      if (!outer.length) out.push({ kind: 'sideways', el: 'html', detail: `scrollWidth ${document.documentElement.scrollWidth} > ${vw}` });
    }
    // One line per element and kind.
    const seen = new Set<string>();
    return out.filter((i) => { const k = `${i.kind}|${i.el}`; if (seen.has(k)) return false; seen.add(k); return true; });
  });
}

// Hover, focus-ring and drop-shadow checks for rounded UI (docs/ROUNDED_UI_AUDIT.md).
export { findHoverIssues, findClippedShadows, findClippedFocus, type RoundedIssue } from './roundedState';
