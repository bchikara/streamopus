// Run: node --experimental-strip-types lib/mobile/__checks__/mobile-helpers.check.mjs
// Phone helpers: on-screen keyboard inset (lib/mobile/keyboardInset.ts), the
// screen wake lock wrapper (wakeLock.ts) and the camera flip / resume rules (camera.ts).
const K = await import('../keyboardInset.ts');
const W = await import('../wakeLock.ts');
const C = await import('../camera.ts');
let fail = 0;
const t = (name, ok) => { if (!ok) fail++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`); };

// Keyboard inset
t('no visual viewport: 0', K.keyboardInset(800, null) === 0);
t('no keyboard: 0', K.keyboardInset(844, { height: 844, offsetTop: 0 }) === 0);
t('iPhone keyboard (336 px): lifted by 336', K.keyboardInset(844, { height: 508, offsetTop: 0 }) === 336);
t('page scrolled under the keyboard: offset counted', K.keyboardInset(844, { height: 508, offsetTop: 40 }) === 296);
t('pinch zoom / toolbar settling under 80 px: 0', K.keyboardInset(844, { height: 790, offsetTop: 0 }) === 0);
t('fractional heights rounded', K.keyboardInset(740, { height: 400.4, offsetTop: 0 }) === 340);
t('NaN height: 0', K.keyboardInset(740, { height: Number.NaN, offsetTop: 0 }) === 0);

// Wake lock
function fakeDoc(state = 'visible') {
  const fns = new Set();
  return {
    visibilityState: state,
    addEventListener: (_t, fn) => fns.add(fn),
    removeEventListener: (_t, fn) => fns.delete(fn),
    set(s) { this.visibilityState = s; fns.forEach((f) => f()); },
    listeners: () => fns.size,
  };
}
function fakeNav({ refuse = false } = {}) {
  const calls = { requests: 0, releases: 0, sentinels: [] };
  return {
    calls,
    wakeLock: {
      request: async () => {
        calls.requests++;
        if (refuse) throw new Error('NotAllowedError');
        const s = { released: false, release: async () => { s.released = true; calls.releases++; } };
        calls.sentinels.push(s);
        return s;
      },
    },
  };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

{
  const lock = W.createScreenWakeLock({}, fakeDoc());
  t('unsupported browser: not supported', lock.supported === false);
  await lock.start();
  t('unsupported browser: start is a no-op', lock.held() === false);
}
{
  const nav = fakeNav(); const doc = fakeDoc();
  const lock = W.createScreenWakeLock(nav, doc);
  await lock.start();
  t('start: one request, held', nav.calls.requests === 1 && lock.held());
  await lock.start();
  t('start twice: still one request', nav.calls.requests === 1);
  nav.calls.sentinels[0].released = true; // the browser drops it when the tab is hidden
  doc.set('hidden'); await tick();
  t('hidden: not asked again while hidden', nav.calls.requests === 1);
  doc.set('visible'); await tick();
  t('visible again: asked again', nav.calls.requests === 2 && lock.held());
  doc.set('visible'); await tick();
  t('visible while held: no extra request', nav.calls.requests === 2);
  await lock.stop();
  t('stop: released and listener removed', nav.calls.releases === 1 && !lock.held() && doc.listeners() === 0);
  doc.set('visible'); await tick();
  t('after stop: never asked again', nav.calls.requests === 2);
}
{
  const nav = fakeNav(); const doc = fakeDoc('hidden');
  const lock = W.createScreenWakeLock(nav, doc);
  await lock.start();
  t('start while hidden: waits for the tab', nav.calls.requests === 0);
  doc.set('visible'); await tick();
  t('then asks once shown', nav.calls.requests === 1 && lock.held());
  await lock.stop();
}
{
  const errors = [];
  const nav = fakeNav({ refuse: true }); const doc = fakeDoc();
  const lock = W.createScreenWakeLock(nav, doc, (e) => errors.push(e));
  await lock.start();
  t('refused (battery saver): reported, not thrown, not held', errors.length === 1 && !lock.held());
  await lock.stop();
}
{
  const nav = fakeNav(); const doc = fakeDoc();
  const lock = W.createScreenWakeLock(nav, doc);
  const starting = lock.start();
  await lock.stop();
  await starting; await tick();
  t('stopped mid-request: the late lock is given straight back', nav.calls.releases === 1 && !lock.held());
}

// Camera facing and flip
t('iOS front', C.facingOf('Front Camera') === 'front');
t('iOS back', C.facingOf('Back Camera') === 'back');
t('Android front', C.facingOf('camera2 1, facing front') === 'front');
t('Android back', C.facingOf('camera2 0, facing back') === 'back');
t('Mac FaceTime camera: front (a laptop has nothing to flip to)', C.facingOf('FaceTime HD Camera (Built-in)') === 'front');
t('webcam: unknown', C.facingOf('Logitech BRIO') === null);
t('no label: unknown', C.facingOf('') === null && C.facingOf(undefined) === null);

const iphone = [
  { deviceId: 'f', label: 'Front Camera' },
  { deviceId: 'uw', label: 'Back Ultra Wide Camera' },
  { deviceId: 'b', label: 'Back Camera' },
  { deviceId: 'tele', label: 'Back Telephoto Camera' },
];
t('front -> plain back camera (not ultra wide)', C.flipTarget(iphone, 'f')?.deviceId === 'b');
t('back -> front', C.flipTarget(iphone, 'b')?.deviceId === 'f');
t('unknown current id: from the first camera', C.flipTarget(iphone, 'gone')?.deviceId === 'b');
t('laptop with one camera: nothing to flip', C.flipTarget([{ deviceId: 'a', label: 'FaceTime HD Camera' }], 'a') === null);
t('two webcams: nothing to flip', C.flipTarget([{ deviceId: 'a', label: 'Logitech' }, { deviceId: 'b', label: 'Elgato' }], 'a') === null);
t('no cameras: nothing to flip', C.flipTarget([], null) === null);
t('only back cameras: nothing to flip', C.flipTarget([{ deviceId: 'b', label: 'Back Camera' }, { deviceId: 'uw', label: 'Back Ultra Wide Camera' }], 'b') === null);

// Camera resume
const track = (readyState, muted, enabled = true) => ({ readyState, muted, enabled });
t('camera off: never ask', !C.cameraNeedsResume(track('ended', true), false));
t('live picture: fine', !C.cameraNeedsResume(track('live', false), true));
t('ended after the tab was hidden: ask', C.cameraNeedsResume(track('ended', false), true));
t('muted by the system: ask', C.cameraNeedsResume(track('live', true), true));
t('turned off by the person (disabled): do not ask', !C.cameraNeedsResume(track('live', true, false), true));
t('no track while the camera should be on: ask', C.cameraNeedsResume(null, true));

console.log(fail ? `\n${fail} FAILED` : '\nALL PASS');
process.exit(fail ? 1 : 0);
