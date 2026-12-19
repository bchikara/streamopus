// Run: node --experimental-strip-types lib/studio/__checks__/recording-mode-notice.check.mjs
// Who is told "Audio only is on/off" (hooks/useRecordingModeSync.ts), with the store as the hook drives it.
// The race that hid the notice: a guest's entry read answers after the host's write and before the event.
import { isModeNews, recordingModeStore as store } from '../recordingModeStore.ts';
let fail = 0;
const t = (name, got, want) => { if (got !== want) { fail++; console.log('FAIL', name, 'got', got); } else console.log('ok  ', name); };

/** What the hook does with one `recording-mode` event; true when the person is told. */
function onMode(e) {
  const own = store.takeMine(e.audioOnly);
  const knownBefore = store.get().known;
  store.set(e.audioOnly);
  return isModeNews(e, own, knownBefore);
}

store.reset(); store.set(false);
t('a guest who knew it was off is told it is on', onMode({ audioOnly: true, changed: true }), true);

store.reset(); store.set(true); // the entry read answered with the host's new value first
t('a guest whose entry read already saw the new value is still told', onMode({ audioOnly: true, changed: true }), true);

store.reset();
t('on, before the entry read answered: told', onMode({ audioOnly: true, changed: true }), true);
store.reset();
t('off, before anything was known: not news', onMode({ audioOnly: false, changed: true }), false);

store.reset(); store.set(false); store.flip(true);
t('the host who flipped it is not told', onMode({ audioOnly: true, changed: true }), false);
t('the next flip by someone else tells the host', onMode({ audioOnly: false, changed: true }), true);

store.reset(); store.set(true);
t('a switch to the mode it already had tells nobody', onMode({ audioOnly: true, changed: false }), false);
store.reset(); store.set(false);
t('an older server without `changed`: told', onMode({ audioOnly: true }), true);

console.log(fail ? `\n${fail} FAILED` : '\nALL PASS');
process.exit(fail ? 1 : 0);
