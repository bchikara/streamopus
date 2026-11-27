// Run (from frontend/): node lib/text/__checks__/html-sinks.check.mjs
// Security review 2026-11-25: every write of HTML into the page goes through
// cleanRich (lib/text/cleanRich.ts) or clears the element. A saved script was
// put into the editor with innerHTML as stored; this keeps that from coming back.
// Also: no dangerouslySetInnerHTML anywhere in the app's own code.
import fs from 'node:fs';
import path from 'node:path';

const ROOTS = ['app', 'components', 'hooks', 'lib', 'contexts'];
const SKIP = /(^|\/)(__checks__|node_modules|\.next)(\/|$)/;

function files(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (SKIP.test(p)) return [];
    if (e.isDirectory()) return files(p);
    return /\.(tsx?|jsx?|mjs)$/.test(e.name) ? [p] : [];
  });
}

let failed = 0;
const t = (name, ok) => { if (!ok) failed++; process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}\n`); };

const bad = [];
let sinks = 0;
for (const f of ROOTS.flatMap(files)) {
  const lines = fs.readFileSync(f, 'utf8').split('\n');
  lines.forEach((line, i) => {
    if (/dangerouslySetInnerHTML/.test(line)) bad.push(`${f}:${i + 1} dangerouslySetInnerHTML`);
    const m = line.match(/\.(innerHTML|outerHTML)\s*=(?!=)\s*(.*)$/);
    if (!m) return;
    sinks++;
    const rhs = m[2].trim();
    if (/^(''|""|``);?$/.test(rhs) || /^cleanRich\(/.test(rhs)) return;
    bad.push(`${f}:${i + 1} ${line.trim()}`);
  });
}

t(`every HTML write is cleaned or a clear (${sinks} found)`, bad.length === 0);
for (const b of bad) process.stdout.write(`      ${b}\n`);
t('the script editor loads the saved script through cleanRich',
  /innerHTML = cleanRich\(data\.sessionScript\)/.test(fs.readFileSync('hooks/useScriptTeleprompter.ts', 'utf8')));

process.stdout.write(failed ? `\n${failed} FAILED\n` : '\nALL PASS\n');
process.exit(failed ? 1 : 0);
