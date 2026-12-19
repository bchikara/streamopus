// Run: node --experimental-strip-types lib/stage/__checks__/placeholder-handle.check.mjs
// The packs' stand-in handle is never streamed and the Go live checks find it (studio roles audit #10).
import { blankHandle, isPlaceholderHandle, scenesHavePlaceholder } from '../placeholderHandle.ts';
let fail = 0;
const t = (name, got, want) => { if (got !== want) { fail++; console.log('FAIL', name, 'got', got); } else console.log('ok  ', name); };

const layer = (type, props, visible = true) => ({ id: Math.random().toString(36).slice(2), type, name: 'x', x: 0, y: 0, w: 10, h: 10, visible, props });
const bar = (text, visible) => layer('widget', { kind: 'art', art: 'neonVice.bar', title: 'Live', text }, visible);
const scene = (layers, nested) => ({ id: 's', name: 'S', layers, ...(nested ? { nested } : {}) });

t('the stand-in', isPlaceholderHandle('@yourchannel'), true);
t('the stand-in with spaces and capitals', isPlaceholderHandle('  @YourChannel '), true);
t('a real handle', isPlaceholderHandle('@vipul'), false);
t('empty bar text is blank', blankHandle(''), true);
t('missing bar text is blank', blankHandle(undefined), true);
t('a real handle is not blank', blankHandle('@vipul'), false);
t('a pack bar holding the stand-in is found', scenesHavePlaceholder([scene([bar('@yourchannel')])]), true);
t('a pack bar with a real handle is fine', scenesHavePlaceholder([scene([bar('@vipul')])]), false);
t('an emptied bar is not the placeholder (left off on purpose)', scenesHavePlaceholder([scene([bar('')])]), false);
t('a hidden layer does not count', scenesHavePlaceholder([scene([bar('@yourchannel', false)])]), false);
t('a plain text layer holding it is found', scenesHavePlaceholder([scene([layer('text', { text: '@yourchannel' })])]), true);
t('inside a nested scene too', scenesHavePlaceholder([scene([], [scene([bar('@yourchannel')])])]), true);
t('other art pieces are not handles', scenesHavePlaceholder([scene([layer('widget', { kind: 'art', art: 'neonVice.sign', text: '@yourchannel' })])]), false);

if (fail) { console.log(`${fail} failed`); process.exit(1); }
