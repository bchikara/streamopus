// Run: node --experimental-strip-types lib/stage/__checks__/where-edits-go.check.mjs
// The studio scene editor's one line: where a saved edit shows (lib/stage/whereEditsGo.ts). No "Send to air": every save is on stage at once.
import { whereEditsGo } from '../whereEditsGo.ts';
let fail = 0;
const t = (name, got, want) => { if (got !== want) { fail++; console.log('FAIL', name, 'got', got); } else console.log('ok  ', name); };
const base = { sceneId: 'a', sceneName: 'Game night', onStageId: 'a', onStageName: 'Game night', nextId: null, onAir: false };
const w = (over) => whereEditsGo({ ...base, ...over });

t('scene on stage, nothing going out', w({}).text, 'On stage now. Changes show on stage right away.');
t('scene on stage while live', w({ onAir: true }).text, 'On air now. Changes go out right away.');
t('on-stage scene is where "stage"', w({}).where, 'stage');
t('Studio Mode next scene', w({ sceneId: 'b', sceneName: 'Chat', nextId: 'b' }).text, 'Lined up next. Changes show in the preview right away.');
t('another scene', w({ sceneId: 'c', sceneName: 'Outro' }).text, 'Game night is on stage. Changes to Outro show when you switch to it.');
t('another scene, nothing on stage', w({ sceneId: 'c', sceneName: 'Outro', onStageId: null, onStageName: null }).text, 'Changes to Outro show when you switch to it.');
t('never mentions Send to air', [w({}), w({ onAir: true }), w({ sceneId: 'b', nextId: 'b' }), w({ sceneId: 'c' })].some((x) => /send to air|publish/i.test(x.text)), false);

if (fail) { console.log(`${fail} failed`); process.exit(1); }
