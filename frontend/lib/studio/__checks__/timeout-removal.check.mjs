// Run: node --experimental-strip-types lib/studio/__checks__/timeout-removal.check.mjs
// A timed-out old socket of the same person never sends their current tab home (host-leaves-on-join bug).
const { isOwnRemoval } = await import('../timeoutRemoval.ts');

let pass = 0;
let fail = 0;
const ok = (name, cond) => { if (cond) { pass++; console.log('  PASS', name); } else { fail++; console.log('  FAIL', name); } };

ok('this socket removed: leave', isOwnRemoval({ userId: 'u', socketId: 's1' }, 'u', 's1'));
ok('an older socket of mine removed: stay', !isOwnRemoval({ userId: 'u', socketId: 'old' }, 'u', 's1'));
ok('someone else removed: stay', !isOwnRemoval({ userId: 'x', socketId: 's1' }, 'u', 's1'));
ok('no socket id (older server): by user, as before', isOwnRemoval({ userId: 'u' }, 'u', 's1'));
ok('not signed in or no data: stay', !isOwnRemoval({ userId: 'u', socketId: 's1' }, null, 's1') && !isOwnRemoval(null, 'u', 's1'));
ok('my socket not connected yet: an id-named removal is not mine', !isOwnRemoval({ userId: 'u', socketId: 's1' }, 'u', undefined));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
