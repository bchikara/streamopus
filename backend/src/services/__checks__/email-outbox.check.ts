// Standalone check for the development email outbox (services/emailOutbox.ts, EMAIL_MODE in config/env.ts,
// sendEmail in services/emailService.ts).
//
//   run (from backend/):  npx tsx src/services/__checks__/email-outbox.check.ts
//
// Asserts that EMAIL_MODE=outbox writes each message (to, subject, text, html, calendar file) as a JSON
// file and sends nothing, that the mode defaults to send outside tests and to outbox under NODE_ENV=test,
// that a bad value fails at boot, and that sending mode refuses reserved test domains before SMTP.
// Never sends mail: the env is forced to outbox before emailService is loaded, and sending mode is only
// ever handed reserved addresses, which it refuses before making a transport.

import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { isReservedTestAddress, readOutbox, writeOutbox } from '../emailOutbox';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-outbox-'));

// The outbox itself.
const ics = 'BEGIN:VCALENDAR\r\nMETHOD:REQUEST\r\nEND:VCALENDAR\r\n';
writeOutbox(dir, { to: 'a@example.test', subject: 'First', html: '<p>1</p>', text: '1', icalEvent: { filename: 'invite.ics', method: 'REQUEST', content: ics } }, 1000);
writeOutbox(dir, { to: 'B@example.test', subject: 'Second', html: '<p>2</p>' }, 2000);
const all = readOutbox(dir);
check(all.length === 2 && all[0].subject === 'First' && all[1].subject === 'Second', 'messages read back oldest first', all.map((m) => m.subject));
check(all[0].icalEvent?.content === ics && all[0].icalEvent.method === 'REQUEST' && all[0].text === '1', 'calendar file and text kept as sent');
check(readOutbox(dir, 'b@EXAMPLE.test').length === 1, 'filter by address, any case');
check(!fs.readdirSync(dir).some((f) => f.endsWith('.tmp')), 'no half-written files left');
check(readOutbox(path.join(dir, 'missing')).length === 0, 'a missing outbox reads as empty');

// Reserved addresses.
for (const a of ['sam@example.test', 'x@guest.cue.invalid', 'y@example.com', 'z@sub.example.org', 'h@test.local', 'q@localhost']) check(isReservedTestAddress(a), `${a} is reserved`);
for (const a of ['sam@gmail.com', 'me@testing.io', 'a@example.co', 'b@mytest.com']) check(!isReservedTestAddress(a), `${a} is a real address`);

// The mode, read in a fresh process each time (env is fixed at load). Values only: nothing in .env is printed.
const modeOf = (vars: Record<string, string | undefined>): { out: string; status: number | null } => {
  const r = spawnSync(process.execPath, ['--import', 'tsx', '-e', "import('./src/config/env.ts').then((m) => process.stdout.write('MODE=' + (m.env ?? m.default.env).EMAIL_MODE)).catch((e) => { process.stdout.write('ERR:' + String(e.message).slice(0, 80)); process.exit(2); })"], {
    cwd: path.resolve(__dirname, '../../..'), encoding: 'utf8', env: { ...process.env, DOTENV_CONFIG_QUIET: 'true', ...vars },
  });
  const out = r.stdout.match(/(MODE=|ERR:).*$/m)?.[0] ?? '';
  return { out: out.replace(/^MODE=/, ''), status: r.status };
};
check(modeOf({ EMAIL_MODE: '', NODE_ENV: 'development' }).out === 'send', 'unset keeps sending outside tests');
check(modeOf({ EMAIL_MODE: '', NODE_ENV: 'test' }).out === 'outbox', 'NODE_ENV=test never sends');
check(modeOf({ EMAIL_MODE: 'outbox', NODE_ENV: 'development' }).out === 'outbox', 'EMAIL_MODE=outbox turns sending off');
const bad = modeOf({ EMAIL_MODE: 'smtp' });
check(bad.status !== 0 && bad.out.startsWith('ERR:') && bad.out.includes('EMAIL_MODE'), 'a bad value fails at boot', bad.out);

async function main(): Promise<void> {
  // sendEmail in outbox mode: set before emailService (and env) load.
  const outDir = path.join(dir, 'service');
  process.env.EMAIL_MODE = 'outbox';
  process.env.EMAIL_OUTBOX_DIR = outDir;
  const { sendEmail } = await import('../emailService');
  const r = await sendEmail({ kind: 'session_invite', to: 'guest@example.test', subject: 'Invite', html: '<b>hi</b>', text: 'hi', icalEvent: { filename: 'invite.ics', method: 'CANCEL', content: ics } });
  const saved = readOutbox(outDir);
  check(r.success && saved.length === 1 && saved[0].id === r.messageId, 'sendEmail in outbox mode writes one message and reports its id', r);
  check(saved[0]?.to === 'guest@example.test' && saved[0].subject === 'Invite' && saved[0].icalEvent?.method === 'CANCEL', 'what was written is what was asked');

  // Sending mode refuses reserved addresses before any transport (fresh process, so the mode is read anew).
  const refuse = spawnSync(process.execPath, ['--import', 'tsx', '-e', "import('./src/services/emailService.ts').then((m) => (m.sendEmail ?? m.default.sendEmail)({ kind: 'session_invite', to: 'nobody@example.test', subject: 's', html: 'h' })).then(() => process.stdout.write('SENT')).catch((e) => process.stdout.write('REFUSED:' + e.message))"], {
    cwd: path.resolve(__dirname, '../../..'), encoding: 'utf8', env: { ...process.env, DOTENV_CONFIG_QUIET: 'true', EMAIL_MODE: 'send', NODE_ENV: 'development', LOG_LEVEL: 'error' },
  });
  check(refuse.stdout.includes('REFUSED:') && !refuse.stdout.includes('SENT'), 'sending mode refuses a reserved test address', refuse.stdout.slice(-120));

  fs.rmSync(dir, { recursive: true, force: true });
  process.stdout.write(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
}

void main();
