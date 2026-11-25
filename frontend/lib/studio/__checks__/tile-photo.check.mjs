// Run: node --experimental-strip-types lib/studio/__checks__/tile-photo.check.mjs
// Participant metadata (role + tile photo) as tiles read it: only Cue's served
// photo path or a Google/GitHub profile photo is ever loaded; anything else,
// or metadata that is not JSON, gives initials.
const M = await import('../participantMeta.ts');
let fail = 0;
const t = (name, ok) => { if (!ok) fail++; process.stdout.write((ok ? 'ok   ' : 'FAIL ') + name + '\n'); };

const own = '/api/user/avatar/0f8fad5b-d9cb-469f-a165-70867728950e.jpg';
const meta = (o) => JSON.stringify(o);

t('role and photo read', M.readRole(meta({ role: 'guest', photo: own })) === 'guest' && M.readPhoto(meta({ role: 'guest', photo: own })) === own);
t('no photo: initials', M.readPhoto(meta({ role: 'host' })) === null);
t('old metadata (role only) still gives the role', M.readRole(meta({ role: 'producer' })) === 'producer');
t('unknown role is none', M.readRole(meta({ role: 'admin' })) === null);
t('not JSON: nothing', M.readRole('producer') === null && M.readPhoto('{bad') === null);
t('empty: nothing', M.readPhoto(undefined) === null && M.readPhoto('') === null && M.readRole(null) === null);
t('an array is not metadata', M.readPhoto('[1,2]') === null);
t('google photo passes', M.readPhoto(meta({ photo: 'https://lh3.googleusercontent.com/a/x=s96-c' })) === 'https://lh3.googleusercontent.com/a/x=s96-c');
t('github photo passes', M.safeTilePhoto('https://avatars.githubusercontent.com/u/1?v=4') === 'https://avatars.githubusercontent.com/u/1?v=4');
t('a signed bucket link is refused', M.readPhoto(meta({ photo: 'https://acct.r2.cloudflarestorage.com/b/uploads/avatars/x.jpg?X-Amz-Signature=1' })) === null);
t('another host is refused', M.safeTilePhoto('https://example.com/me.png') === null);
t('a lookalike host is refused', M.safeTilePhoto('https://avatars.githubusercontent.com.evil.example/u/1') === null);
t('http is refused', M.safeTilePhoto('http://avatars.githubusercontent.com/u/1') === null);
t('javascript and data are refused', M.safeTilePhoto('javascript:alert(1)') === null && M.safeTilePhoto('data:image/png;base64,AAAA') === null);
t('a path outside the photo folder is refused', M.safeTilePhoto('/api/user/avatar/../../profile') === null && M.safeTilePhoto('/api/setups/assets/x.png') === null);
t('a non-string photo is refused', M.safeTilePhoto(42) === null && M.readPhoto(meta({ photo: { src: own } })) === null);

process.stdout.write(`${fail ? 'FAILED' : 'ALL PASS'}\n`);
process.exit(fail ? 1 : 0);
