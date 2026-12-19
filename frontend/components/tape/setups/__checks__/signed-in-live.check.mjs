// Run (from frontend/): node --experimental-strip-types components/tape/setups/__checks__/signed-in-live.check.mjs
// A signed-in YouTube/Twitch destination on a server without that platform's app keys says so up front,
// in live wording, in the Setups editor and the Go live panel; a saved signed-in destination stays visible.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (p) => fs.readFileSync(path.join(here, '..', '..', '..', '..', p), 'utf8');
let pass = 0;
let fail = 0;
const t = (name, ok, detail) => { if (ok) pass++; else { fail++; console.log(`FAIL ${name}${detail === undefined ? '' : `  ${JSON.stringify(detail)}`}`); } };

// api.ts imports the app's API client (path aliases), so its toDraft is read, not run.
const api = read('components/tape/setups/api.ts');
t('a saved signed-in destination opens signed in with its account kept', /mode: d\.signedIn \? 'account' as const : 'key' as const, accountId: d\.accountId, \.\.\.\(d\.signedIn \? \{ savedAccount: d\.account \?\? null \} : \{\}\)/.test(api));

const editor = read('components/tape/setups/SignedInDestination.tsx');
t('editor does not show the publishing message for live', !/status\?\.message/.test(editor));
t('editor uses the live wording, coming soon (never server wording)', /comingSoonLine\(`Going live on/.test(editor) && /A stream key works now/.test(editor) && !/on this server/.test(editor));
t('editor shows the saved channel when not set up', /Saved channel:/.test(editor));
const panel = read('components/studio/modals/LiveStreamPanel.tsx');
t('Go live shows the reason instead of "Signed in as"', /if \(dest\.signedIn\.notSetUp\) return/.test(panel));
t('Go live starts it off and keeps it off', /enabled: !d\.signedIn\?\.notSetUp/.test(panel) && /Boolean\(dest\.signedIn\?\.notSetUp\)/.test(panel));

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
