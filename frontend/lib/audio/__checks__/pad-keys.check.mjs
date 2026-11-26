// Run: node --experimental-strip-types lib/audio/__checks__/pad-keys.check.mjs
// Soundboard hotkeys (lib/audio/padKeys.ts) and the saved board (lib/audio/boardPrefs.ts): parsing 1-9, 0 and
// letters; labels with the modifier; studio shortcuts (M V H K F L G S, Shift+K, Shift+L) and scene keys refused
// without a modifier and free with Alt; exact modifier matching; scene keys win at press time; one key per pad;
// stop all; music beds default to duck + loop; stored settings cleaned on read.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const K = await import('../padKeys.ts');
const B = await import('../boardPrefs.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const ev = (code, mods = {}) => ({ code, altKey: false, shiftKey: false, ctrlKey: false, metaKey: false, ...mods });

// Parsing.
t('digits and letters parse to codes', K.parsePadKey('1') === 'Digit1' && K.parsePadKey('0') === 'Digit0' && K.parsePadKey('a') === 'KeyA' && K.parsePadKey('Z') === 'KeyZ');
t('codes pass through', K.parsePadKey('Digit9') === 'Digit9' && K.parsePadKey('KeyQ') === 'KeyQ');
t('other keys are refused', ['F1', 'Space', 'Enter', '!', '10', '', 'Numpad1', 'ArrowUp', 'é'].every((k) => K.parsePadKey(k) === null));
t('labels show the modifier', K.keyLabel('Digit1', 'none') === '1' && K.keyLabel('KeyA', 'alt') === 'Alt+A' && K.keyLabel('Digit0', 'shift') === 'Shift+0');

// Conflicts.
const use = { sceneKeys: ['1', 'q'], pads: { Digit2: 'Applause' }, stopAll: 'Digit0' };
t('studio keys are refused without a modifier', ['KeyM', 'KeyV', 'KeyH', 'KeyK', 'KeyF', 'KeyL', 'KeyG', 'KeyS'].every((c) => K.keyConflict(c, 'none', use)));
t('the reason says what the key does', /mute your mic/.test(K.keyConflict('KeyM', 'none', use) ?? ''));
t('with Alt the studio keys are free', ['KeyM', 'KeyS', 'KeyK'].every((c) => K.keyConflict(c, 'alt', { ...use, pads: {}, stopAll: null }) === null));
t('Shift+K and Shift+L are taken, other Shift keys free', K.keyConflict('KeyK', 'shift', use) && K.keyConflict('KeyL', 'shift', use) && K.keyConflict('KeyM', 'shift', { ...use, stopAll: null }) === null);
t('scene keys are refused without a modifier (any case)', K.keyConflict('Digit1', 'none', use) && K.keyConflict('KeyQ', 'none', use) && K.keyConflict('Digit1', 'alt', { ...use, pads: {} }) === null);
t('another pad or stop all holding the key is reported', /Applause/.test(K.keyConflict('Digit2', 'none', use) ?? '') && /stops all/.test(K.keyConflict('Digit0', 'none', use) ?? ''));
t('a free key is free', K.keyConflict('Digit3', 'none', use) === null && K.keyConflict('KeyX', 'none', use) === null);
t('switching the board to no modifier lists keys that now clash', K.conflictsFor('none', { KeyM: '', Digit3: '' }, 'Digit0', []).length === 1 && K.conflictsFor('alt', { KeyM: '' }, 'Digit0', []).length === 0);

// Matching a key press.
t('exact modifier match', K.matchPadKey(ev('Digit1'), 'none') === 'Digit1' && K.matchPadKey(ev('Digit1', { altKey: true }), 'alt') === 'Digit1');
t('extra or missing modifiers do not match', K.matchPadKey(ev('Digit1', { shiftKey: true }), 'none') === null && K.matchPadKey(ev('Digit1'), 'alt') === null && K.matchPadKey(ev('Digit1', { altKey: true, shiftKey: true }), 'alt') === null);
t('Cmd and Ctrl never match (browser shortcuts)', K.matchPadKey(ev('Digit1', { metaKey: true }), 'none') === null && K.matchPadKey(ev('KeyA', { ctrlKey: true, altKey: true }), 'alt') === null);
t('Alt on a Mac still matches by code', K.matchPadKey({ ...ev('KeyA', { altKey: true }), key: 'å' }, 'alt') === 'KeyA');
const pads = ['Digit1', 'Digit2', 'KeyM'];
t('a pad key plays its pad', JSON.stringify(K.padKeyAction(ev('Digit2'), 'none', pads, 'Digit0', [])) === '{"type":"pad","code":"Digit2"}');
t('the stop-all key stops all', K.padKeyAction(ev('Digit0'), 'none', pads, 'Digit0', [])?.type === 'stopAll');
t('a scene key wins over a plain pad key', K.padKeyAction(ev('Digit1'), 'none', pads, 'Digit0', ['1']) === null);
t('with Alt the pad wins even on a scene key', K.padKeyAction(ev('Digit1', { altKey: true }), 'alt', pads, null, ['1'])?.type === 'pad');
t('a studio key saved earlier never fires a pad without a modifier', K.padKeyAction(ev('KeyM'), 'none', pads, null, []) === null);
t('unassigned keys do nothing', K.padKeyAction(ev('Digit5'), 'none', pads, 'Digit0', []) === null);

// The saved board.
t('music is a bed that ducks and loops; effects play once', JSON.stringify(B.padDefaults('music')) === '{"kind":"bed","duck":true,"loop":true,"key":null}' && JSON.stringify(B.padDefaults('effect')) === '{"kind":"effect","duck":false,"loop":false,"key":null}' && B.padDefaults().kind === 'effect');
t('default board: no modifier, 0 stops all', B.DEFAULT_BOARD.modifier === 'none' && B.DEFAULT_BOARD.stopAll === 'Digit0');
let board = B.setPad(B.DEFAULT_BOARD, 'p1', { ...B.padDefaults(), key: 'Digit1' });
board = B.setPad(board, 'p2', { ...B.padDefaults('music'), key: 'Digit1' });
t('a key given to a second pad moves off the first', board.pads.p1.key === null && board.pads.p2.key === 'Digit1');
board = B.setPad(board, 'p1', { ...board.pads.p1, key: 'Digit0' });
t('a pad taking the stop-all key clears stop all', board.stopAll === null && board.pads.p1.key === 'Digit0');
board = B.setStopAll(board, 'Digit1');
t('stop all taking a pad key clears the pad', board.stopAll === 'Digit1' && board.pads.p2.key === null);
t('padCodes maps code to pad', JSON.stringify(B.padCodes(board)) === '{"Digit0":"p1"}');
t('settings of a sound never touched come from its category', B.padPrefs(board, 'new', 'music').kind === 'bed');
const read = B.readBoardPrefs({ modifier: 'ctrl', stopAll: 'Digit5', pads: { a: { kind: 'bed', duck: true, loop: 'yes', key: '5' }, b: { kind: 'x', key: 'KeyQ' }, c: 'nope' } });
t('stored settings are cleaned: bad modifier, duplicate key, bad values', read.modifier === 'none' && read.pads.a.key === null && read.pads.a.loop === false && read.pads.b.kind === 'effect' && read.pads.b.key === 'KeyQ' && !('c' in read.pads));
t('nothing stored reads as the default; stop all can be turned off', B.readBoardPrefs(null) === B.DEFAULT_BOARD && B.readBoardPrefs({ stopAll: null }).stopAll === null);
t('round trips through JSON', JSON.stringify(B.readBoardPrefs(JSON.parse(JSON.stringify(board)))) === JSON.stringify(board));

if (fail) { console.log(`\n${fail} check(s) failed`); process.exit(1); }
console.log('\nall pad-key checks passed');
