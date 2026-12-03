// The deploy runbook (docs/DEPLOY.md) cannot drift from the code.
//
//   run (from scripts/):  node deploy/__checks__/deploy-env.check.mjs
//
// Fails when backend/src/config/env.ts has a variable docs/DEPLOY.md lacks, when the generated
// env block is stale (fix: node scripts/deploy/env-doc.mjs --write), when the production env
// template (deploy/settings/backend.env.example) names a variable env.ts does not read, or when the
// frontend reads a NEXT_PUBLIC_ variable the doc does not list.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DOC_FILE, currentBlock, readEnvVars, renderTable } from '../env-doc.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
let n = 0;
let fail = 0;
const t = (name, ok, extra) => {
  n++;
  if (!ok) fail++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra !== undefined && !ok ? `  ${JSON.stringify(extra)}` : ''}\n`);
};

const doc = fs.readFileSync(DOC_FILE, 'utf8');
const rows = readEnvVars();
t('env.ts has variables', rows.length > 100, rows.length);

const missing = rows.filter((r) => !doc.includes(`\`${r.name}\``)).map((r) => r.name);
t('every env.ts variable is in docs/DEPLOY.md', missing.length === 0, missing);

const block = currentBlock(doc);
t('docs/DEPLOY.md has the generated env block', block !== null);
t('generated env block is current (node scripts/deploy/env-doc.mjs --write)', block === renderTable(rows));

const known = new Set(rows.map((r) => r.name));
const template = path.join(root, 'deploy/settings/backend.env.example');
const templateVars = fs.readFileSync(template, 'utf8').split('\n').map((l) => /^#?\s*([A-Z][A-Z0-9_]+)=/.exec(l)?.[1]).filter(Boolean);
const unknown = templateVars.filter((v) => !known.has(v) && v !== 'TMPDIR');
t('deploy/settings/backend.env.example names only variables env.ts reads', unknown.length === 0, unknown);
const requiredVars = rows.filter((r) => r.prod === '**required**').map((r) => r.name);
const notInTemplate = requiredVars.filter((v) => !templateVars.includes(v));
t('every variable required in production is in the template', notInTemplate.length === 0, notInTemplate);

// Frontend build-time variables (inlined by next build).
const SKIP = new Set(['node_modules', '.next', '__checks__']);
const publicVars = new Set();
function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(tsx?|m?js)$/.test(e.name)) for (const m of fs.readFileSync(p, 'utf8').matchAll(/process\.env\.(NEXT_PUBLIC_[A-Z0-9_]+)/g)) publicVars.add(m[1]);
  }
}
for (const d of ['app', 'components', 'lib', 'hooks', 'contexts']) walk(path.join(root, 'frontend', d));
for (const f of ['middleware.ts', 'instrumentation-client.ts', 'next.config.js']) {
  const p = path.join(root, 'frontend', f);
  if (fs.existsSync(p)) for (const m of fs.readFileSync(p, 'utf8').matchAll(/process\.env\.(NEXT_PUBLIC_[A-Z0-9_]+)/g)) publicVars.add(m[1]);
}
const undocumented = [...publicVars].filter((v) => !doc.includes(`\`${v}\``));
t('every NEXT_PUBLIC_ variable the frontend reads is in docs/DEPLOY.md', publicVars.size > 0 && undocumented.length === 0, undocumented);

process.stdout.write(`\n${n - fail} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
