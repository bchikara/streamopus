/**
 * Title templates in a saved edit (utils/sceneSchema.ts widget kind `title`):
 * their settings survive the server's cleaning, other widgets are cleaned
 * exactly as before (so old edits keep their fingerprint), and the export
 * draws a title once, not every tenth of a second.
 * Run: npx tsx src/utils/__checks__/title-schema.check.ts
 */
import { docHashOf } from '../docHash';
import { sanitizeEditDoc } from '../editSchema';
import { sanitizeLayer } from '../sceneSchema';
import { motionOf } from '../../services/export/planOverlays';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

const base = { id: 'l1', name: 'Lower third', x: 6, y: 75, w: 42, h: 17, rotation: 0, crop: { t: 0, r: 0, b: 0, l: 0 }, opacity: 1, radius: 0, visible: true, locked: false };
const title = sanitizeLayer({ ...base, type: 'widget', props: { kind: 'title', look: 'lower', style: 'pill', font: '@heading', logo: false, person: '65a1b2c3d4e5f60718293a4b', title: 'Ana Ruiz', subtitle: 'Founder', color: '@text', accent: '@accent', background: '@background:e6', size: 1.2 } });
check(title?.props.kind === 'title' && title.props.look === 'lower' && title.props.style === 'pill' && title.props.font === '@heading', 'title settings kept', title?.props);
check(title?.props.person === '65a1b2c3d4e5f60718293a4b' && title.props.title === 'Ana Ruiz' && title.props.background === '@background:e6' && title.props.size === 1.2, 'words, person and brand tokens kept', title?.props);
const odd = sanitizeLayer({ ...base, type: 'widget', props: { kind: 'title', look: 'disco', style: 'neon', font: 'Comic Sans', person: '<script>' } });
check(odd?.props.look === 'lower' && odd.props.style === 'brand' && odd.props.font === '' && odd.props.person === '', 'unknown values fall back', odd?.props);
const old = sanitizeLayer({ ...base, type: 'widget', props: { kind: 'lowerThird', title: 'Name', look: 'end', font: '@heading' } });
check(old !== null && !('look' in old.props) && !('font' in old.props) && !('style' in old.props), 'other widgets get no title settings', old?.props);
check(title !== null && motionOf(title, []) === 'static', 'export draws a title once');

// An old edit with a widget overlay keeps its fingerprint.
const doc = { format: 'landscape', clips: [{ id: 'c1', start: 0, end: 30 }], layouts: [{ id: 'g', at: 0, kind: 'grid' }], overlays: [{ id: 'o1', start: 1, end: 6, layer: { ...base, type: 'widget', props: { kind: 'goal', title: 'Goal' } } }] };
const once = sanitizeEditDoc(doc, 30);
const twice = once.ok ? sanitizeEditDoc(once.doc, 30) : once;
check(once.ok && twice.ok && docHashOf(once.doc) === docHashOf(twice.doc), 'cleaning a widget edit is stable');
const withTitle = sanitizeEditDoc({ ...doc, overlays: [{ id: 'o2', start: 0, end: 4, enter: { kind: 'fade', sec: 0.6 }, layer: { ...base, type: 'widget', props: { kind: 'title', look: 'opening', title: 'Episode 4' } } }] }, 30);
check(withTitle.ok && withTitle.doc.overlays[0].layer.props.look === 'opening' && withTitle.doc.overlays[0].enter?.kind === 'fade', 'a title overlay saves with its motion');

process.stdout.write(`${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
