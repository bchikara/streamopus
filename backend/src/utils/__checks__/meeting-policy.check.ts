/**
 * Meeting policy rules (utils/meetingPolicy.ts), pure: defaults equal what
 * Cue did before policies, stored values are cleaned, patches are checked,
 * the audit diff, retention, who is transcribed, the assistant ceiling and
 * the notice lines.
 *
 *   run: npx tsx src/utils/__checks__/meeting-policy.check.ts
 */
import {
  assistantChangeAllowed, clampAssistant, DEFAULT_POLICY, diffPolicy, noticeLines, policyOf, readPolicyPatch, retentionCutoff,
  retentionShortened, transcribeVerdict, type MeetingPolicy,
} from '../meetingPolicy';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

const D = policyOf(undefined);
check(JSON.stringify(D) === JSON.stringify(DEFAULT_POLICY), 'nothing stored = the defaults');
check(D.transcribe === 'everyone' && D.assistant === 'everyone' && D.memory && D.aiWriting && D.autopilot && D.shareByLink && D.retentionDays === null && D.guests === 'transcribe', 'defaults keep what Cue did before policies');
check(policyOf({ transcribe: 'nope', retentionDays: 12, memory: 'yes', tools: { linear: false } }).transcribe === 'everyone', 'bad stored value falls back');
check(policyOf({ retentionDays: 12 }).retentionDays === null, 'retention outside the choices falls back');
check(policyOf({ tools: { linear: false } }).tools.linear === false && policyOf({ tools: { linear: false } }).tools.slack === true, 'tools per tool');

const p = readPolicyPatch({ transcribe: 'admins', retentionDays: 30, tools: { slack: false } }, D) as MeetingPolicy;
check(typeof p === 'object' && p.transcribe === 'admins' && p.retentionDays === 30 && p.tools.slack === false && p.tools.linear === true, 'a patch changes only what it names', p);
check(D.tools.slack === true, 'the current policy is not changed in place');
check(typeof readPolicyPatch({}, D) === 'string', 'empty patch refused');
check(typeof readPolicyPatch(null, D) === 'string', 'no body refused');
check(typeof readPolicyPatch([], D) === 'string', 'array refused');
check(typeof readPolicyPatch({ memroy: false }, D) === 'string', 'unknown key refused (a typo never reads as saved)');
check(typeof readPolicyPatch({ retentionDays: 45 }, D) === 'string', 'retention outside the choices refused');
check(typeof readPolicyPatch({ memory: 'false' }, D) === 'string', 'a string for a switch refused');
check(typeof readPolicyPatch({ tools: { trello: false } }, D) === 'string', 'a tool the policy does not know refused');
check((readPolicyPatch({ tools: { jira: false, 'google-calendar': false } }, D) as MeetingPolicy).tools.jira === false && D.tools.jira === true, 'Jira and Google Calendar are policy tools, default on');
check(typeof readPolicyPatch({ assistant: 'guests' }, D) === 'string', 'bad assistant value refused');
check((readPolicyPatch({ retentionDays: null }, { ...D, retentionDays: 90 }) as MeetingPolicy).retentionDays === null, 'retention back to keep');

const diff = diffPolicy(D, p);
check(diff.length === 3 && diff.some((c) => c.key === 'transcribe' && c.from === 'everyone' && c.to === 'admins') && diff.some((c) => c.key === 'retentionDays' && c.from === 'keep' && c.to === '30') && diff.some((c) => c.key === 'tools.slack' && c.to === 'false'), 'diff names each change', diff);
check(diffPolicy(D, D).length === 0, 'no change, no diff');

check(retentionShortened(D, { ...D, retentionDays: 90 }), 'keep -> 90 days is shorter');
check(retentionShortened({ ...D, retentionDays: 365 }, { ...D, retentionDays: 30 }), '365 -> 30 is shorter');
check(!retentionShortened({ ...D, retentionDays: 30 }, { ...D, retentionDays: 365 }), '30 -> 365 is not');
check(!retentionShortened({ ...D, retentionDays: 30 }, D), '30 -> keep is not');
const now = Date.UTC(2026, 10, 30);
check(retentionCutoff(D, now) === null, 'keep: no cutoff');
check(retentionCutoff({ retentionDays: 30 }, now)?.getTime() === now - 30 * 86400000, '30 days cutoff');

check(transcribeVerdict(D, { hostIsAdmin: false, speakerIsMember: false }) === 'ok', 'defaults: everyone transcribed');
check(transcribeVerdict({ ...D, transcribe: 'off' }, { hostIsAdmin: true, speakerIsMember: true }) === 'policy-off', 'off: nobody');
check(transcribeVerdict({ ...D, transcribe: 'admins' }, { hostIsAdmin: false, speakerIsMember: true }) === 'host-not-allowed', 'admins only: editor host refused');
check(transcribeVerdict({ ...D, transcribe: 'admins' }, { hostIsAdmin: true, speakerIsMember: true }) === 'ok', 'admins only: admin host ok');
check(transcribeVerdict({ ...D, guests: 'skip' }, { hostIsAdmin: true, speakerIsMember: false }) === 'guest-skipped', 'outside guests skipped');
check(transcribeVerdict({ ...D, guests: 'skip' }, { hostIsAdmin: true, speakerIsMember: true }) === 'ok', 'members still transcribed');

const on = { enabled: true, who: 'everyone' as const };
check(JSON.stringify(clampAssistant(D, on)) === JSON.stringify(on), 'policy everyone: host settings stand');
check(clampAssistant({ assistant: 'off' }, on).enabled === false, 'policy off: off whatever the host set');
check(clampAssistant({ assistant: 'host' }, on).who === 'host', 'policy host: host only');
check(assistantChangeAllowed({ assistant: 'off' }, on) !== null && assistantChangeAllowed({ assistant: 'off' }, { enabled: false, who: 'host' }) === null, 'policy off: turning on refused, off allowed');
check(assistantChangeAllowed({ assistant: 'host' }, on) !== null && assistantChangeAllowed({ assistant: 'host' }, { enabled: true, who: 'host' }) === null, 'policy host: everyone refused, host allowed');

const lines = noticeLines({ ...D, retentionDays: 90 }, { transcribed: true, assistantOn: true, guest: true });
check(lines.some((l) => l.includes('assistant is on')) && lines.some((l) => l.includes('not used to train')) && lines.some((l) => l.includes('90 days')) && lines.some((l) => l.includes('guest')), 'notice: assistant, training, retention, guest', lines);
const quiet = noticeLines({ ...D, memory: false, aiWriting: false }, { transcribed: false, assistantOn: false, guest: false });
check(quiet[0].includes('not transcribed') && !quiet.some((l) => l.includes('assistant')) && !quiet.some((l) => l.includes('memory')) && quiet.some((l) => l.includes('No AI service')), 'notice when little is on', quiet);

process.stdout.write(`meeting-policy: ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
