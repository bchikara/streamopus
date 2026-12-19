// The code and 3D sources (utils/liveSources.ts, utils/liveSourceProps.ts,
// utils/modelFiles.ts; tracker live-presentation-misc): what the studio may
// send, how a change lands on the stored entry, the spin anchored in server
// time, the live state written into the on-air scene, the saved look kept by
// the scene schema, and which 3D files are stored.
//
//   run (from backend/):  npx tsx src/utils/__checks__/live-sources.check.ts

import {
  applyLivePatch, cleanCode, cleanLines, keepEntries, linesOf, normalizeLiveSources, parseLivePatch, startOf, withLiveSources, yawAt,
  LIVE_LIMITS, SPIN_DEG_PER_S, type LiveSource, type ModelLive,
} from '../liveSources';
import { sanitizeScenes, type Layer, type Scene } from '../sceneSchema';
import { checkModel } from '../modelFiles';

let failed = 0;
const t = (name: string, ok: boolean, detail?: unknown): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${!ok && detail !== undefined ? ` ${JSON.stringify(detail)}` : ''}\n`);
};

// Code as typed.
t('windows line ends folded, control characters dropped, tabs kept', cleanCode('a\r\nb\u0007\tc') === 'a\nb\tc');
t('code capped in characters', cleanCode('x'.repeat(LIVE_LIMITS.codeChars + 50)).length === LIVE_LIMITS.codeChars);
t('code capped in lines', cleanCode('a\n'.repeat(LIVE_LIMITS.codeLines + 20)).split('\n').length === LIVE_LIMITS.codeLines);
t('line spec read with spaces', cleanLines(' 3-5, 9 ') === '3-5,9');
t('a bad line spec reads as none', cleanLines('3-a') === '' && cleanLines('<b>') === '');
t('lines named, ranges either way round', JSON.stringify(linesOf('5-3,9,4')) === JSON.stringify([3, 4, 5, 9]));

// What the studio may send.
const ok = parseLivePatch({ kind: 'code', text: 'let a = 1', lang: 'python', theme: 'light', size: 99, lines: '2' });
t('a code change is read, size clamped', ok.ok && ok.patch.kind === 'code' && ok.patch.size === LIVE_LIMITS.sizeMax && ok.patch.lang === 'python');
t('an unknown language is refused', !parseLivePatch({ kind: 'code', lang: 'cobol' }).ok);
t('a malformed line spec is refused', !parseLivePatch({ kind: 'code', lines: 'one to three' }).ok);
t('an empty line spec clears the highlight', (() => { const r = parseLivePatch({ kind: 'code', lines: '' }); return r.ok && r.patch.kind === 'code' && r.patch.lines === ''; })());
const m = parseLivePatch({ kind: 'model', yaw: -90, pitch: 200, zoom: 0.01, spin: true });
t('a 3D view is read: yaw folded, pitch and zoom clamped', m.ok && m.patch.kind === 'model' && m.patch.yaw === 270 && m.patch.pitch === LIVE_LIMITS.pitchMax && m.patch.zoom === LIVE_LIMITS.zoomMin);
t('a view that is not numbers is refused', !parseLivePatch({ kind: 'model', yaw: 'left' }).ok);
t('an unknown source is refused', !parseLivePatch({ kind: 'video' }).ok && !parseLivePatch(null).ok);

// Saved look, through the scene schema.
const L = (id: string, props: Record<string, unknown>): Record<string, unknown> => ({ id, type: 'widget', name: id, x: 0, y: 0, w: 50, h: 50, props });
const MODEL = '/api/setups/assets/m-12345678-1234-4123-8123-123456789abc.glb';
const scenes = sanitizeScenes([{ id: 's1', name: 'Demo', layers: [
  L('code1', { kind: 'code', code: 'print(1)\r\n', lang: 'python', theme: 'light', size: 2, lines: '1' }),
  L('model1', { kind: 'model', src: MODEL, spin: true, yaw: 400, pitch: 10, zoom: 1.5 }),
  L('model2', { kind: 'model', src: 'https://evil.example/x.glb' }),
  L('clock1', { kind: 'clock' }),
] }]);
const scene = (scenes as Scene[])[0];
const layer = (id: string): Layer => scene.layers.find((l) => l.id === id) as Layer;
t('the code source keeps its code, language, theme and lines', layer('code1').props.code === 'print(1)\n' && layer('code1').props.lang === 'python' && layer('code1').props.theme === 'light' && layer('code1').props.lines === '1');
t('the 3D source keeps its own model file and view', layer('model1').props.src === MODEL && layer('model1').props.yaw === 40 && layer('model1').props.spin === true);
t('a 3D file from another site is dropped', layer('model2').props.src === '');
t('other widgets are cleaned as before (no code or model fields)', !('code' in layer('clock1').props) && !('src' in layer('clock1').props));
t('code starts from its scene', startOf(layer('code1'))?.kind === 'code');
t('a clock is not a live source', startOf(layer('clock1')) === null);

// A change on the stored entry.
const NOW = 1_000_000_000;
const codeStart = startOf(layer('code1')) as LiveSource;
const typed = applyLivePatch(codeStart, { kind: 'code', text: 'print(2)' }, NOW, codeStart);
t('typing keeps the language and theme', typed?.kind === 'code' && typed.text === 'print(2)' && typed.lang === 'python' && typed.theme === 'light' && typed.at === NOW);
t('a change of the other kind is refused', applyLivePatch(codeStart, { kind: 'model', yaw: 1 }, NOW, codeStart) === null);

const modelStart = startOf(layer('model1')) as ModelLive;
const spun = applyLivePatch({ ...modelStart, spin: false }, { kind: 'model', spin: true }, NOW, modelStart) as ModelLive;
t('auto-rotate on: anchored now at the current angle', spun.spin && spun.spinAt === NOW && spun.yaw === 40);
t('every renderer turns in step from the anchor', Math.abs(yawAt(spun, NOW + 2000) - (40 + 2 * SPIN_DEG_PER_S)) < 1e-9);
const stopped = applyLivePatch(spun, { kind: 'model', spin: false }, NOW + 2000, modelStart) as ModelLive;
t('auto-rotate off keeps the angle it reached (no jump)', !stopped.spin && Math.abs(stopped.yaw - (40 + 2 * SPIN_DEG_PER_S)) < 1e-9);
const turned = applyLivePatch(spun, { kind: 'model', yaw: 120, pitch: -20 }, NOW + 5000, modelStart) as ModelLive;
t('a turn while spinning carries on from where the presenter let go', turned.spin && turned.yaw === 120 && turned.pitch === -20 && turned.spinAt === NOW + 5000);
const zoomed = applyLivePatch(stopped, { kind: 'model', zoom: 2 }, NOW + 6000, modelStart) as ModelLive;
t('a zoom leaves the angle alone', zoomed.zoom === 2 && zoomed.yaw === stopped.yaw);
const reset = applyLivePatch(turned, { kind: 'model', reset: true }, NOW + 7000, modelStart) as ModelLive;
t('reset goes back to the scene’s view and keeps the spin switch', reset.yaw === modelStart.yaw && reset.pitch === modelStart.pitch && reset.zoom === modelStart.zoom && reset.spin);

// Stored entries and the on-air scene.
const stored = normalizeLiveSources({ code1: typed, model1: turned, 'bad id!': typed, other: { kind: 'video' } });
t('only well-formed entries are read back', Object.keys(stored).join() === 'code1,model1');
const many = Array.from({ length: LIVE_LIMITS.entries + 5 }).reduce<Record<string, LiveSource>>((acc, _x, i) => keepEntries(acc, `l${i}`, codeStart), {});
t('entries are capped, the newest kept', Object.keys(many).length === LIVE_LIMITS.entries && `l${LIVE_LIMITS.entries + 4}` in many);
const onAir = withLiveSources({ ...scene, nested: [{ id: 'n', name: 'Inner', layers: [layer('code1')] }] }, stored);
const liveCode = onAir.layers.find((l) => l.id === 'code1') as Layer;
t('the on-air scene shows the code typed live', liveCode.props.code === 'print(2)' && liveCode.props.liveAt === NOW);
t('a scene inside it shows it too', onAir.nested?.[0].layers[0].props.code === 'print(2)');
t('the 3D source shows the live view', onAir.layers.find((l) => l.id === 'model1')?.props.yaw === 120);
t('the saved scene is not touched', layer('code1').props.code === 'print(1)\n');
t('an entry of the wrong kind leaves its layer alone', withLiveSources(scene, { clock1: typed }).layers.find((l) => l.id === 'clock1')?.props.code === undefined);

// Which 3D files are stored.
function glb(json: Record<string, unknown>, total?: number): Buffer {
  let text = JSON.stringify(json);
  while (text.length % 4) text += ' ';
  const body = Buffer.from(text, 'utf8');
  const b = Buffer.alloc(20 + body.length);
  b.write('glTF', 0, 'latin1');
  b.writeUInt32LE(2, 4);
  b.writeUInt32LE(total ?? b.length, 8);
  b.writeUInt32LE(body.length, 12);
  b.writeUInt32LE(0x4e4f534a, 16);
  body.copy(b, 20);
  return b;
}
const asset = { version: '2.0' };
t('a .glb is stored as .glb', (() => { const r = checkModel(glb({ asset })); return r.ok && r.ext === 'glb'; })());
t('a .glb whose length lies is refused', !checkModel(glb({ asset }, 9999)).ok);
t('a self-contained .gltf is stored as .gltf', (() => { const r = checkModel(Buffer.from(JSON.stringify({ asset, buffers: [{ uri: 'data:application/octet-stream;base64,AAAA', byteLength: 3 }] }))); return r.ok && r.ext === 'gltf'; })());
const outside = checkModel(Buffer.from(JSON.stringify({ asset, buffers: [{ uri: 'scene.bin', byteLength: 3 }] })));
t('a .gltf pointing at a .bin is refused with what to do', !outside.ok && /one \.glb/.test(outside.message));
const draco = checkModel(glb({ asset, extensionsRequired: ['KHR_draco_mesh_compression'] }));
t('Draco compression is refused in plain words', !draco.ok && /Draco/.test(draco.message));
t('glTF 1.0 is refused', !checkModel(glb({ asset: { version: '1.0' } })).ok);
t('a picture is not a model', !checkModel(Buffer.from('\x89PNG\r\n\x1a\n0000000000', 'latin1')).ok);
const big = checkModel(Buffer.alloc(25 * 1024 * 1024 + 1));
t('over 25 MB is refused as too big', !big.ok && big.status === 413);

process.stdout.write(failed ? `\n${failed} failed\n` : '\nall passed\n');
process.exit(failed ? 1 : 0);
