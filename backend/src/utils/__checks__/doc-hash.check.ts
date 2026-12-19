/**
 * The edit document's fingerprint (utils/docHash.ts).
 * Run: npx tsx src/utils/__checks__/doc-hash.check.ts
 */
import { docHashOf } from '../docHash';
import { defaultEditDoc, sanitizeEditDoc } from '../editSchema';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

const made = defaultEditDoc(30);
if (!made.ok) throw new Error('no default document');
const doc = made.doc;
const again = sanitizeEditDoc(JSON.parse(JSON.stringify(doc)), 30);
check(again.ok && docHashOf(again.doc) === docHashOf(doc), 'the same document, sanitized again, has the same fingerprint');
check(docHashOf({ b: 1, a: [{ y: 2, x: 1 }] }) === docHashOf({ a: [{ x: 1, y: 2 }], b: 1 }), 'key order does not matter');
check(docHashOf({ a: 1, b: undefined }) === docHashOf({ a: 1 }), 'a missing value and an undefined one are the same');
check(docHashOf({ a: [1, 2] }) !== docHashOf({ a: [2, 1] }), 'list order matters');
const cut = sanitizeEditDoc({ ...doc, clips: [{ id: 'a', start: 0, end: 10 }, { id: 'b', start: 12, end: 30 }] }, 30);
check(cut.ok && docHashOf(cut.doc) !== docHashOf(doc), 'a cut changes the fingerprint');
check(/^[0-9a-f]{32}$/.test(docHashOf(doc)), 'thirty-two hex characters', docHashOf(doc));

process.stdout.write(`${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
