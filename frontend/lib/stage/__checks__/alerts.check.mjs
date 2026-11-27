// Run: node --experimental-strip-types lib/stage/__checks__/alerts.check.mjs
// Stream alerts drawn by the Alerts layer (lib/stage/alerts.ts) and the studio's alert line reader
// (lib/studio/alertLine.ts readLine): data messages read safely, templates filled,
// a kind turned off stays empty, hidden layers untouched, the saved scene never changed, clean feed hides it.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const { applyAlert, alertTemplate, formatAlert, readAlertMessage, ALERT_LAYER_DEFAULTS } = await import('../alerts.ts');
const { newLayer } = await import('../scene.ts');
const { isOverlay } = await import('../show.ts');
let fail = 0;
const t = (n, ok, x = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + n + (x ? '  ' + x : '')); };
const enc = (o) => new TextEncoder().encode(JSON.stringify(o));

const al = { ...newLayer('alerts'), id: 'al' };
t('new Alerts layer has every default, read aloud off', al.props.readAloud === false && al.props.followText === '{name} just followed' && al.props.tipMs === 7000 && Object.keys(ALERT_LAYER_DEFAULTS).length === 29);
t('Alerts layer is an overlay (clean feed hides it)', isOverlay(al));

const msg = readAlertMessage(enc({ kind: 'alert', id: 'a1', event: { kind: 'tip', name: 'Ada', amount: 5, currency: 'USD', message: 'Great show', source: 'test' }, ms: 7000, speech: '/api/sessions/s1/alerts/speech/' + 'a'.repeat(32) }), 1000);
t('alert message read', msg && 'play' in msg && msg.play.until === 8000 && msg.play.event.amount === 5 && msg.play.speech !== null);
const foreign = readAlertMessage(enc({ kind: 'alert', id: 'a2', event: { kind: 'follow', name: 'Ada' }, ms: 999999, speech: 'https://evil.example/x.mp3' }), 0);
t('foreign speech link and long time refused', foreign && 'play' in foreign && foreign.play.speech === null && foreign.play.until === 20000);
t('stop message read', JSON.stringify(readAlertMessage(enc({ kind: 'alert-stop', id: 'a1' }), 0)) === '{"stop":"a1"}');
t('junk ignored', readAlertMessage(enc({ kind: 'alert', id: 'x', event: { kind: 'hug', name: 'A' } }), 0) === null && readAlertMessage(new Uint8Array([1, 2]), 0) === null);

const scene = { id: 's', name: 'Live', layers: [{ ...newLayer('text'), id: 'tx' }, al, { ...al, id: 'hidden', visible: false }] };
const frozen = JSON.stringify(scene);
const out = applyAlert(scene, msg.play);
const drawn = out.layers.find((l) => l.id === 'al');
t('template filled with amount', drawn.props.liveText === 'Ada tipped $5.00' && drawn.props.liveMessage === 'Great show' && drawn.props.liveColor === '#FFD23F' && drawn.props.live === 'a1');
t('hidden layer untouched', out.layers.find((l) => l.id === 'hidden').props.live === undefined);
t('saved scene unchanged', JSON.stringify(scene) === frozen);
t('no cue, same scene', applyAlert(scene, null) === scene);
const offScene = { ...scene, layers: [{ ...al, props: { ...al.props, tipOn: false } }] };
t('kind turned off stays empty', applyAlert(offScene, msg.play) === offScene);
const cmd = { ...msg.play, event: { kind: 'command', name: 'Bo', message: '!hype', source: 'test' } };
const cmdOut = applyAlert(scene, cmd).layers.find((l) => l.id === 'al');
t('message in the pattern is not repeated below', cmdOut.props.liveText === 'Bo used !hype' && cmdOut.props.liveMessage === '');
t('template defaults for missing props', alertTemplate({}, 'raid').ms === 8000 && alertTemplate({ raidMs: 1 }, 'raid').ms === 2000);
t('format without amount', formatAlert('{name} raided with {amount}', { name: 'Ada' }) === 'Ada raided with');

const { readLine } = await import('../../studio/alertLine.ts');
const line = readLine({ paused: true, playing: { id: 'p', ms: 5000, startedAt: 1, event: { id: 'p', kind: 'follow', name: 'Ada', source: 'test', at: 1 } }, waiting: [{ id: 'w', kind: 'raid', name: 'C', amount: 3, source: 'test', at: 2 }, { junk: true }], recent: 'x' });
t('studio line read and junk dropped', line.paused && line.playing.event.name === 'Ada' && line.waiting.length === 1 && line.recent.length === 0);
t('studio line rejects non-objects', readLine(null) === null);

console.log(fail ? `\n${fail} FAILED` : '\nALL PASS');
process.exit(fail ? 1 : 0);
