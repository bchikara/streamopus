// Live state for one scene (Cue's runtime shim). Fed only by Cue over the
// bridge (cue-boot.js); a theme subscribes and never knows where values come from.
//   store.on('nowPlaying', fn)   called now, then on every change
//   store.onEvent('moment', fn)  one-shot events

export function createStore(initial) {
  const state = { ...initial };
  const keyListeners = new Map();
  const eventListeners = new Map();
  const list = (map, k) => map.get(k) ?? map.set(k, new Set()).get(k);
  const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
  const call = (fn, v) => { try { fn(v); } catch (e) { reportError(e); } };
  let reportError = () => {};
  return {
    get: (k) => state[k],
    set(patch) {
      for (const [k, v] of Object.entries(patch)) {
        if (JSON.stringify(state[k]) === JSON.stringify(v)) continue;
        state[k] = isObj(v) && isObj(state[k]) ? { ...state[k], ...v } : v;
        list(keyListeners, k).forEach((fn) => call(fn, state[k]));
      }
    },
    on(k, fn) {
      list(keyListeners, k).add(fn);
      call(fn, state[k]);
      return () => list(keyListeners, k).delete(fn);
    },
    emit: (name, payload) => list(eventListeners, name).forEach((fn) => call(fn, payload)),
    onEvent(name, fn) {
      list(eventListeners, name).add(fn);
      return () => list(eventListeners, name).delete(fn);
    },
    onError(fn) { reportError = fn; },
  };
}
