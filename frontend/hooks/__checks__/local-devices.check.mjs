// Run: node hooks/__checks__/local-devices.check.mjs (bundles the hook module with esbuild)
import { execSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const out = path.join(root, 'node_modules', '.cue-check', 'local-devices.mjs');
execSync(`npx --no-install esbuild hooks/useLocalDevices.ts --bundle --platform=node --format=esm --outfile="${out}" --log-level=error --external:react --external:socket.io-client`, { cwd: root });
const { switchDevice } = await import(out);

let pass = 0;
let fail = 0;
const ok = (name, cond, got) => { if (cond) { pass++; console.log('  PASS', name); } else { fail++; console.log('  FAIL', name, '—', JSON.stringify(got)); } };

function harness(fails) {
  const flags = [];
  let notice = { device: 'camera', reason: 'lost' };
  const manager = {
    toggleCamera: async () => { if (fails) throw new DOMException('Permission denied', 'NotAllowedError'); },
    toggleMicrophone: async () => { if (fails) throw new Error('mic busy'); },
  };
  const announce = (device, on) => flags.push(`${device}:${on}`);
  const setNotice = (update) => { notice = update(notice); };
  return { manager, flags, announce, setNotice, notice: () => notice };
}

{
  const h = harness(false);
  const r = await switchDevice(h.manager, 'camera', true, h.announce, h.setNotice);
  ok('turning the camera back on works and clears its notice', r === true && h.flags.join() === 'camera:true' && h.notice() === null, { flags: h.flags, notice: h.notice() });
}
{
  const h = harness(true);
  const r = await switchDevice(h.manager, 'camera', true, h.announce, h.setNotice);
  ok('a blocked camera rolls the flag back to off', r === false && h.flags.join() === 'camera:true,camera:false', h.flags);
  ok('and shows the "blocked" notice', h.notice()?.device === 'camera' && h.notice()?.reason === 'blocked', h.notice());
}
{
  const h = harness(false);
  await switchDevice(h.manager, 'microphone', true, h.announce, h.setNotice);
  ok('turning the mic on leaves a camera notice alone', h.notice()?.device === 'camera', h.notice());
}
{
  const h = harness(true);
  await switchDevice(h.manager, 'microphone', false, h.announce, h.setNotice);
  ok('a failed turn-off does not raise a notice or flip the flag back', h.flags.join() === 'microphone:false' && h.notice()?.reason === 'lost', { flags: h.flags, notice: h.notice() });
}

{
  // A mic in use by another app is "busy" (close it, try again), not a permission problem.
  const h = harness(true);
  await switchDevice(h.manager, 'microphone', true, h.announce, h.setNotice);
  ok('a mic that will not start shows the "busy" notice', h.notice()?.device === 'microphone' && h.notice()?.reason === 'busy', h.notice());
}
{
  const out2 = path.join(root, 'node_modules', '.cue-check', 'join-errors.mjs');
  execSync(`npx --no-install esbuild lib/streaming/joinErrors.ts --bundle --platform=node --format=esm --outfile="${out2}" --log-level=error`, { cwd: root });
  const { deviceFailureOf } = await import(out2);
  ok('NotReadableError reads as busy, NotAllowedError as blocked',
    deviceFailureOf(new DOMException('Could not start video source', 'NotReadableError')) === 'busy' && deviceFailureOf(new DOMException('denied', 'NotAllowedError')) === 'blocked');
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
