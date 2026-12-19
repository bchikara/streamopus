'use client';

import { memo, useLayoutEffect, useMemo, useRef } from 'react';
import type { Layer } from '@/lib/stage/scene';
import { CODE_THEME, highlight } from '@/lib/stage/codeHighlight';
import { LANG_LABEL, codeOf, firstLine, linesOf } from '@/lib/stage/liveSources';

/**
 * The code source on stage (tracker live-presentation-misc). Pattern from
 * Carbon / ray.so code cards and VS Code's presentation mode: one calm panel,
 * line numbers, the language named in a corner, and "pointing" by lifting the
 * chosen lines (lime bar and tint) while the rest step back, the way a
 * presenter's cursor would. The first pointed line is scrolled into view the
 * same way on every renderer (sizes are in container units), so the studio
 * and the stream show the same lines. Text only, never HTML.
 */

const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", "DejaVu Sans Mono", monospace';

export const CodeView = memo(function CodeView({ layer, edit }: { layer: Layer; edit: boolean }) {
  const c = codeOf(layer.props);
  const theme = CODE_THEME[c.theme];
  // A final line break draws no extra numbered empty line (editors show one; a card on a stream should not).
  const lines = useMemo(() => { const all = highlight(c.code, c.lang); return all.length > 1 && !all[all.length - 1].length ? all.slice(0, -1) : all; }, [c.code, c.lang]);
  const pointed = useMemo(() => new Set(linesOf(c.lines, lines.length)), [c.lines, lines.length]);
  const box = useRef<HTMLDivElement>(null);
  const first = firstLine(c.lines);
  // Bring the first pointed line in, two lines below the top: deterministic, so every renderer scrolls alike.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const row = first ? el.querySelector<HTMLElement>(`[data-line="${first}"]`) : null;
    el.scrollTop = row ? Math.max(0, row.offsetTop - row.offsetHeight * 2) : 0;
  }, [first, c.code, c.size]);
  const empty = !c.code.trim();
  const gutter = String(lines.length).length;
  return (
    <div data-code-view data-lang={c.lang} data-theme={c.theme} className="relative flex h-full w-full flex-col overflow-hidden" style={{ background: theme.bg, borderRadius: '0.8cqw', fontFamily: MONO }}>
      <div ref={box} className="min-h-0 flex-1 overflow-hidden" style={{ padding: `${c.size * 0.8}cqw 0`, fontSize: `${c.size}cqw`, lineHeight: 1.5, tabSize: 2 }}>
        {empty ? (
          <p style={{ color: theme.gutter, padding: `0 ${c.size}cqw` }}>{edit ? 'Type or paste code in Properties, or live from the studio.' : ''}</p>
        ) : lines.map((tokens, i) => {
          const n = i + 1;
          const on = pointed.has(n);
          return (
            <div key={n} data-line={n} data-hl={on ? '' : undefined} className="flex whitespace-pre" style={{ background: on ? theme.hlBg : undefined, boxShadow: on ? `inset 0.35cqw 0 0 ${theme.hlBar}` : undefined, opacity: pointed.size && !on ? 0.45 : 1, transition: 'opacity 0.25s, background 0.25s' }}>
              {c.numbers && <span aria-hidden="true" className="shrink-0 select-none text-right" style={{ color: theme.gutter, width: `${gutter + 1.5}ch`, paddingRight: '1.2ch' }}>{n}</span>}
              <code style={{ paddingLeft: c.numbers ? 0 : `${c.size}cqw`, paddingRight: `${c.size}cqw` }}>
                {tokens.length ? tokens.map((t, j) => <span key={j} style={{ color: theme[t.k] }}>{t.v}</span>) : ' '}
              </code>
            </div>
          );
        })}
      </div>
      {c.lang !== 'plain' && <span className="pointer-events-none absolute right-0 top-0" style={{ color: theme.gutter, fontSize: `${c.size * 0.6}cqw`, padding: `${c.size * 0.4}cqw ${c.size * 0.7}cqw`, fontFamily: 'inherit' }}>{LANG_LABEL[c.lang]}</span>}
    </div>
  );
});
