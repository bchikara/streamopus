// Run (from frontend/): node lib/audio/__checks__/studio-perf.check.mjs
// Static guards for the studio's performance fixes (docs/STUDIO_PERFORMANCE.md):
//
// 1. One AudioContext per page. `new AudioContext(` (or webkitAudioContext)
//    anywhere in the app outside lib/audio/sharedAudioContext.ts fails, unless
//    the line or the line above says `audio-context-ok: <why>` (a context that
//    needs its own sample rate or output device).
// 2. No timer that outlives its component. In the studio (components/studio,
//    components/stage, app/studio, hooks, lib/stage), every setInterval or
//    requestAnimationFrame inside a useEffect needs the effect to return a
//    cleanup: an inline function that clears or cancels, or a function value.
//    One outside any effect fails unless marked `timer-ok: <why>` on its line
//    or the line above (a class that clears it in stop(), a click handler that
//    clears it itself).
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const AUDIO_ROOTS = ['app', 'components', 'contexts', 'hooks', 'lib'];
const SHARED = 'lib/audio/sharedAudioContext.ts';
const TIMER_ROOTS = ['components/studio', 'components/stage', 'app/studio', 'hooks', 'lib/stage'];
const TIMERS = new Set(['setInterval', 'window.setInterval', 'requestAnimationFrame', 'window.requestAnimationFrame']);
const EFFECTS = new Set(['useEffect', 'useLayoutEffect', 'React.useEffect', 'React.useLayoutEffect']);
const CLEANS = /clearInterval|cancelAnimationFrame|clearTimeout|\.stop\(|\.close\(|\boff\(|\bstop\w*\(|\brelease\(/;

function files(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === '__checks__' || e.name === 'node_modules' ? [] : files(p);
    return /\.(ts|tsx)$/.test(e.name) && !/\.(test|spec)\.tsx?$/.test(e.name) ? [p] : [];
  });
}

const marked = (lines, i, tag) => lines[i].includes(tag) || (i > 0 && lines[i - 1].includes(tag));

function audioContextProblems(file, text) {
  if (file === SHARED) return [];
  const lines = text.split('\n');
  return lines.flatMap((line, i) => {
    if (!/new\s+(\(?\s*window\.)?\(?\s*(AudioContext|webkitAudioContext)\b|new\s+\(window\.AudioContext/.test(line)) return [];
    if (marked(lines, i, 'audio-context-ok:')) return [];
    return [`${file}:${i + 1}: new AudioContext outside ${SHARED}; use holdAudioContext() or watchLevel(), or mark it audio-context-ok: <why>`];
  });
}

const isFn = (n) => ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n);

/** The useEffect callback this node sits in, or null. */
function enclosingEffect(node) {
  for (let n = node.parent; n; n = n.parent) {
    if (isFn(n) && n.parent && ts.isCallExpression(n.parent) && n.parent.arguments[0] === n && EFFECTS.has(n.parent.expression.getText())) return n;
  }
  return null;
}

/** Return statements of `fn` itself (not of functions nested in it). */
function ownReturns(fn) {
  const out = [];
  const walk = (n) => {
    if (n !== fn && isFn(n)) return;
    if (ts.isReturnStatement(n)) out.push(n);
    ts.forEachChild(n, walk);
  };
  if (fn.body && !ts.isBlock(fn.body)) return [{ expression: fn.body }];
  walk(fn);
  return out;
}

function cleansUp(effect) {
  return ownReturns(effect).some(({ expression: e }) => {
    if (!e) return false;
    if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) return CLEANS.test(e.getText());
    // `return stop;`, `return watchLevel(...)`, `return () => ...` built elsewhere: a cleanup function value.
    return ts.isIdentifier(e) || ts.isCallExpression(e) || ts.isPropertyAccessExpression(e);
  });
}

function timerProblems(file, text) {
  const src = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const lines = text.split('\n');
  const out = [];
  const visit = (n) => {
    if (ts.isCallExpression(n) && TIMERS.has(n.expression.getText())) {
      const line = src.getLineAndCharacterOfPosition(n.getStart()).line;
      const effect = enclosingEffect(n);
      if (effect) {
        if (!cleansUp(effect)) out.push(`${file}:${line + 1}: ${n.expression.getText()} in a useEffect that returns no cleanup`);
      } else if (!marked(lines, line, 'timer-ok:')) {
        out.push(`${file}:${line + 1}: ${n.expression.getText()} outside a useEffect; clear it in a cleanup or mark it timer-ok: <why>`);
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(src);
  return out;
}

const problems = [
  ...AUDIO_ROOTS.flatMap(files).flatMap((f) => audioContextProblems(f, fs.readFileSync(f, 'utf8'))),
  ...TIMER_ROOTS.flatMap(files).flatMap((f) => timerProblems(f, fs.readFileSync(f, 'utf8'))),
];

if (problems.length) {
  console.error(`studio-perf: ${problems.length} problem(s)`);
  problems.forEach((p) => console.error(`  ${p}`));
  process.exit(1);
}
console.log('studio-perf: one AudioContext per page; every studio timer is cleaned up');
