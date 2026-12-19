// Run: node --experimental-strip-types lib/stage/__checks__/live-sources.check.mjs
// The code and 3D sources on every renderer (lib/stage/liveSources.ts, codeHighlight.ts,
// modelRenderer.ts; tracker live-presentation-misc): the highlighter's tokens, pointed lines,
// the turntable computed from server time like the backend's, the camera's glide, the show
// clock offset given to 3D sources, and the lists kept in step with the backend's.
import { registerHooks } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const L = await import('../liveSources.ts');
const { highlight, CODE_THEME, HIGHLIGHT_LIMITS } = await import('../codeHighlight.ts');
const { glide, orbit, fitDistance } = await import('../modelRenderer.ts');
const { applyShow } = await import('../show.ts');
const { newLayer } = await import('../scene.ts');
let fail = 0;
const t = (n, ok, x = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + n + (x ? '  ' + x : '')); };
const kinds = (line) => line.map((tk) => `${tk.k}:${tk.v.trim()}`).filter((s) => !s.endsWith(':'));

// Highlighting.
const js = highlight('const n = 42; // answer\nfoo("hi")', 'javascript');
t('two lines', js.length === 2);
t('keyword, number and comment', kinds(js[0]).includes('keyword:const') && kinds(js[0]).includes('number:42') && kinds(js[0]).includes('comment:// answer'));
t('a call and a string', kinds(js[1]).includes('fn:foo') && kinds(js[1]).includes('string:"hi"'));
const py = highlight('def f(x):\n    """doc\n    more"""\n    return None', 'python');
t('python: a docstring across lines stays a string', py[1].some((tk) => tk.k === 'string') && py[2].some((tk) => tk.k === 'string'));
t('python: keywords and literals', kinds(py[0]).includes('keyword:def') && kinds(py[3]).includes('literal:None'));
t('sql keywords in any case', kinds(highlight('Select * FROM t', 'sql')[0]).filter((k) => k.startsWith('keyword')).length === 2);
const html = highlight('<a href="/x">Hi</a>', 'html')[0];
t('html: tag, attribute and value', kinds(html).includes('tag:a') && kinds(html).includes('attr:href') && kinds(html).includes('string:"/x"'));
const json = highlight('{"a": 1, "b": true}', 'json')[0];
t('json: keys, numbers, literals', kinds(json).includes('property:"a"') && kinds(json).includes('number:1') && kinds(json).includes('literal:true'));
t('yaml: a key', kinds(highlight('name: cue\n# note', 'yaml')[0]).includes('property:name'));
t('markdown: a heading', kinds(highlight('# Title', 'markdown')[0]).includes('keyword:# Title'));
const markup = '<img src=x onerror=alert(1)>';
t('typed markup is text, every character kept', highlight(markup, 'plain')[0].map((tk) => tk.v).join('') === markup);
t('no character lost in a long sample', highlight('a = [1, 2]\n\tb = "x\\"y"\n', 'python').map((l) => l.map((tk) => tk.v).join('')).join('\n') === 'a = [1, 2]\n\tb = "x\\"y"\n');
t('every token kind has a colour in both themes', ['dark', 'light'].every((th) => ['plain', 'comment', 'string', 'number', 'keyword', 'literal', 'type', 'fn', 'tag', 'attr', 'property', 'punct'].every((k) => typeof CODE_THEME[th][k] === 'string')));

// No input can make a renderer slow (security review 2026-12-19: the old YAML key rule backtracked
// for seconds on a long line with no colon). Every language, adversarial lines up to the limit, alone
// and filling the code cap, each highlight well under a frame budget.
const W = HIGHLIGHT_LIMITS.lineChars;
const ATTACKS = {
  spaces: ' '.repeat(W), dashes: '-'.repeat(W), words: 'a'.repeat(W), 'space-dash': '- '.repeat(W / 2), 'words and spaces': 'ab '.repeat(Math.floor(W / 3)),
  'unclosed quotes': '"a'.repeat(W / 2), 'quotes alternating': `"'`.repeat(W / 2), stars: '*'.repeat(W), brackets: '['.repeat(W), 'dollar braces': '${'.repeat(W / 2),
  'comment opens': '<!--'.repeat(W / 4), 'key-ish': `${'k'.repeat(W - 2)} x`, backslashes: '\\'.repeat(W), digits: `${'1'.repeat(W - 1)}x`, 'dot digits': '.1'.repeat(W / 2),
  colonless: ` ${'a-b.c/d '.repeat(Math.floor(W / 9))}`, 'indent then nothing': `\n${' '.repeat(W - 1)}`, 'tag opens': '<a '.repeat(Math.floor(W / 3)),
};
let slowest = { ms: 0, what: '' };
for (const lang of L.CODE_LANGS) {
  const cases = [...Object.entries(ATTACKS), ['newlines', '\n'.repeat(390)]];
  for (const [name, line] of cases) {
    const many = Array.from({ length: Math.floor(HIGHLIGHT_LIMITS.codeChars / (W + 1)) }, () => line).join('\n').slice(0, HIGHLIGHT_LIMITS.codeChars);
    for (const input of [line, many]) {
      const t0 = performance.now();
      highlight(input, lang);
      const ms = performance.now() - t0;
      if (ms > slowest.ms) slowest = { ms, what: `${lang} / ${name} (${input.length} chars)` };
    }
  }
}
t('every language stays fast on adversarial input (under 50 ms each)', slowest.ms < 50, `slowest ${slowest.ms.toFixed(1)} ms: ${slowest.what}`);
const yaml = highlight('a: 1\n  b-c: 2\n- name: x', 'yaml');
t('yaml keys still found, indented and in a list', kinds(yaml[0]).includes('property:a') && kinds(yaml[1]).includes('property:b-c') && kinds(yaml[2]).includes('property:name'));
const css = highlight('a { color: red; margin: -1.5px }', 'css')[0];
t('css properties and numbers still found', kinds(css).includes('property:color') && kinds(css).includes('number:-1.5px'));
const long = `x = 1\n${'y'.repeat(W + 1)}`;
t('a line past the limit draws the code as plain text', highlight(long, 'python').flat().every((tk) => tk.k === 'plain') && highlight(long, 'python').map((l) => l.map((tk) => tk.v).join('')).join('\n') === long);
t('code past the cap draws as plain text', highlight('a = 1\n'.repeat(HIGHLIGHT_LIMITS.codeChars), 'python').flat().every((tk) => tk.k === 'plain'));

// Pointing at lines.
t('lines named, ranges either way round', JSON.stringify(L.linesOf('5-3,9')) === '[3,4,5,9]');
t('a typed spec is cleaned', L.cleanLines(' 2 - 4 , 7') === '2-4,7' && L.cleanLines('two') === '');
const text = 'a\nb\nc\nd';
t('one line selected', L.selectionLines(text, 2, 3) === '2');
t('a selection across lines', L.selectionLines(text, 2, 7) === '2-4');
t('a selection ending at a line break stops on that line', L.selectionLines(text, 0, 4) === '1-2');
t('first pointed line', L.firstLine('7-9,2') === 2 && L.firstLine('') === 0);

// The turntable and the camera.
const T = 1_000_000_000;
t('turntable at server time, same rule as the backend', Math.abs(L.yawAt({ yaw: 350, spin: true, spinAt: T }, T + 1000) - ((350 + L.SPIN_DEG_PER_S) % 360)) < 1e-9);
t('no spin: the stored angle', L.yawAt({ yaw: 10, spin: false, spinAt: T }, T + 5000) === 10);
t('the short way round', L.turnTo(350, 10) === 20 && L.turnTo(10, 350) === -20);
const cur = { yaw: 350, pitch: 0, zoom: 1 };
let done = false;
for (let i = 0; i < 200 && !done; i++) done = glide(cur, { yaw: 20, pitch: 30, zoom: 2 }, 16);
t('the camera glides to the target and arrives', done && cur.yaw === 20 && cur.pitch === 30 && cur.zoom === 2);
const half = { yaw: 0, pitch: 0, zoom: 1 };
glide(half, { yaw: 90, pitch: 0, zoom: 1 }, 100);
t('one step goes part of the way, never past it', half.yaw > 0 && half.yaw < 90);
const [x, y, z] = orbit({ yaw: 90, pitch: 0, zoom: 1 }, 10);
t('yaw 90 looks from the right', Math.abs(x - 10) < 1e-9 && Math.abs(y) < 1e-9 && Math.abs(z) < 1e-9);
t('a narrow box moves the camera back', fitDistance(1, 0.5) > fitDistance(1, 16 / 9));

// The show clock reaches 3D sources (their turntable uses server time), not code.
const widget = (id, props) => ({ ...newLayer('widget'), id, props: { ...newLayer('widget').props, ...props } });
const scene = { id: 's', name: 'S', layers: [widget('m', { kind: 'model', src: '', spin: true, spinAt: T }), widget('c', { kind: 'code', code: 'x' })] };
const show = { rev: 1, clean: false, countdown: { phase: 'idle', durationMs: 300000, endsAt: null, remainingMs: 300000 }, goal: { on: false, label: '', current: 0, target: 1 }, ticker: { on: false, text: '' }, lowerThird: null, lastMoment: '' };
const out = applyShow(scene, show, { now: T, offset: -7000, moment: null });
t('the 3D source gets the studio’s clock offset', out.layers.find((l) => l.id === 'm')?.props.clockOffset === -7000);
t('the code source is left alone', out.layers.find((l) => l.id === 'c')?.props.clockOffset === undefined);
t('controls list the visible code and 3D sources', L.liveSourceLayers({ ...scene, layers: [...scene.layers, { ...widget('h', { kind: 'code' }), visible: false }] }).map((l) => l.id).join() === 'm,c');
t('defaults when props are missing', L.codeOf({}).lang === 'plain' && L.codeOf({}).numbers && L.modelOf({}).zoom === 1);

// In step with the backend.
const here = path.dirname(fileURLToPath(import.meta.url));
const backend = fs.readFileSync(path.resolve(here, '../../../../backend/src/utils/liveSources.ts'), 'utf8');
const langs = /export const CODE_LANGS = \[([^\]]+)\]/.exec(backend)?.[1].match(/'([a-z]+)'/g)?.map((s) => s.slice(1, -1));
t('the same languages as the backend', JSON.stringify(langs) === JSON.stringify([...L.CODE_LANGS]));
t('the same spin speed as the backend', new RegExp(`SPIN_DEG_PER_S = ${L.SPIN_DEG_PER_S};`).test(backend));
t('every language has a label', L.CODE_LANGS.every((l) => typeof L.LANG_LABEL[l] === 'string'));

console.log(fail ? `\n${fail} failed` : '\nall passed');
process.exit(fail ? 1 : 0);
