// Run (from frontend/): node lib/a11y/__checks__/native-inputs.check.mjs
// Every checkbox and radio button in the app uses the shared tape style (components/tape/ui.ts CHECKBOX and
// RADIO; app/globals.css .tape-check and .tape-radio), never the browser's own (blue on macOS Chrome and Safari).
// A visually hidden one (sr-only) under a drawn control is allowed. The owner asked for this to never come back.
import fs from 'node:fs';
import path from 'node:path';

const ROOTS = ['app', 'components', 'contexts'];
const SKIP = [/__checks__/];

function files(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return files(p);
    return p.endsWith('.tsx') ? [p] : [];
  });
}

/** Every native checkbox or radio in a file's source that is not on the shared style: [line, kind]. */
export function offenders(src) {
  const out = [];
  for (const m of src.matchAll(/<input\b/g)) {
    const end = src.indexOf('/>', m.index);
    const tag = src.slice(m.index, end < 0 ? undefined : end);
    const kind = /type=(?:"|'|\{['"])(checkbox|radio)\b/.exec(tag)?.[1];
    if (!kind) continue;
    const cls = /className=(\{`[^`]*`\}|"[^"]*"|'[^']*'|\{[^}]*\})/.exec(tag)?.[1] ?? '';
    const ok = kind === 'checkbox' ? /\bCHECKBOX\b|\btape-check\b/.test(cls) : /\bRADIO\b|\btape-radio\b/.test(cls);
    if (!ok && !/\bsr-only\b/.test(cls)) out.push([src.slice(0, m.index).split('\n').length, kind]);
  }
  return out;
}

let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };

// The scanner itself.
t('a bare checkbox is caught', offenders('<input type="checkbox" checked={a} />').length === 1);
t('a checkbox with the browser accent is caught', offenders('<input type="checkbox" className="h-4 w-4 accent-black" />').length === 1);
t('a radio on CHECKBOX is caught', offenders('<input type="radio" className={CHECKBOX} />').length === 1);
t('CHECKBOX, RADIO, with margins, and sr-only pass', offenders('<input type="checkbox" className={CHECKBOX} /><input type="radio" className={`${RADIO} mt-1`} /><input\n type="checkbox"\n className="sr-only" />').length === 0);
t('other inputs are ignored', offenders('<input type="range" className="accent-black" /><input type="text" />').length === 0);

const bad = [];
for (const root of ROOTS) {
  for (const f of files(root)) {
    if (SKIP.some((r) => r.test(f))) continue;
    for (const [line, kind] of offenders(fs.readFileSync(f, 'utf8'))) bad.push(`${f}:${line} ${kind}`);
  }
}
t('every checkbox and radio in the app uses CHECKBOX or RADIO (components/tape/ui.ts)', bad.length === 0, bad.join('\n     '));
console.log(fail ? `${fail} FAILED` : 'ALL PASS');
process.exit(fail ? 1 : 0);
