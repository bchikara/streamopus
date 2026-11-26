// Settings > Notifications lists every kind the server can send (backend
// models/Notification.ts NOTIFICATION_KINDS), each once, the review comment
// kinds (mention, reply) included, and the bell has an icon for each.
// Reads the sources as text: lib/notifications/api.ts imports app aliases.
//
//   run (from frontend/):  node lib/notifications/__checks__/settings-kinds.check.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const front = path.resolve(here, '../../..');
const read = (p) => fs.readFileSync(path.resolve(front, p), 'utf8');

let n = 0;
let fail = 0;
const t = (name, ok, extra) => {
  n++;
  if (!ok) fail++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra !== undefined && !ok ? `  ${JSON.stringify(extra)}` : ''}\n`);
};

const model = read('../backend/src/models/Notification.ts');
const block = /NOTIFICATION_KINDS = \[([\s\S]*?)\] as const/.exec(model)?.[1] ?? '';
const server = [...block.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
t('the server kinds were read', server.length >= 12, server);

const api = read('lib/notifications/api.ts');
const labels = /KIND_LABELS[^=]*=\s*\[([\s\S]*?)\];/.exec(api)?.[1] ?? '';
const listed = [...labels.matchAll(/kind: '([a-z_]+)'/g)].map((m) => m[1]);
const missing = server.filter((k) => !listed.includes(k));
t('every server kind has a row in Settings > Notifications', missing.length === 0, missing);
t('no row is listed twice', new Set(listed).size === listed.length, listed);
t('no row for a kind the server does not send', listed.every((k) => server.includes(k)), listed.filter((k) => !server.includes(k)));
t('mentions and replies to review comments are there', listed.includes('comment_mention') && listed.includes('comment_reply'));
t('take ready and upload did not finish are there', listed.includes('take_ready') && listed.includes('upload_unfinished'));

const typeBlock = /export type NotificationKind =([\s\S]*?);/.exec(api)?.[1] ?? '';
const typed = [...typeBlock.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
t('the frontend kind type matches the server', server.every((k) => typed.includes(k)) && typed.length === server.length, { typed, server });

const bell = read('components/tape/app/NotificationBell.tsx');
const icons = /const ICONS[^=]*=\s*\{([\s\S]*?)\};/.exec(bell)?.[1] ?? '';
const noIcon = server.filter((k) => !new RegExp(`\\b${k}:`).test(icons));
t('the bell has an icon for every kind', noIcon.length === 0, noIcon);

process.stdout.write(`\n${n - fail}/${n} passed\n`);
process.exit(fail ? 1 : 0);
