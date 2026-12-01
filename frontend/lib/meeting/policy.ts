/**
 * Workspace meeting rules as the screens show them (backend
 * utils/meetingPolicy.ts holds the rules and enforces them; this only words
 * them). Pure, so __checks__/meeting-policy-view.check.mjs runs it alone.
 */

export type TranscribeRule = 'everyone' | 'admins' | 'off';
export type AssistantRule = 'everyone' | 'host' | 'off';
export type GuestRule = 'transcribe' | 'skip';

export interface MeetingPolicy {
  transcribe: TranscribeRule;
  guests: GuestRule;
  assistant: AssistantRule;
  memory: boolean;
  aiWriting: boolean;
  tools: Record<'linear' | 'slack' | 'jira' | 'asana' | 'notion' | 'google-calendar', boolean>;
  autopilot: boolean;
  shareByLink: boolean;
  retentionDays: number | null;
}

export interface PolicyChange { key: string; from: string; to: string }
export interface AuditRow { id: string; at: string; by: string; changes: PolicyChange[] }
export interface PolicyPage { policy: MeetingPolicy; defaults: MeetingPolicy; canManage: boolean; personal: boolean; audit: AuditRow[] }

/** What the live meeting GET says about the rules in this room, for this person. */
export interface LivePolicy {
  transcribe: boolean;
  guestsSkipped: boolean;
  you: { transcribed: boolean; reason: string | null; outside: boolean; guest: boolean };
  assistant: AssistantRule;
  assistantOn: boolean;
  memory: boolean;
  aiWriting: boolean;
  retentionDays: number | null;
  notice: string[];
}

export const TRANSCRIBE_CHOICES: ReadonlyArray<[TranscribeRule, string]> = [['everyone', 'Every meeting'], ['admins', 'Owners and admins only'], ['off', 'Off']];
export const ASSISTANT_CHOICES: ReadonlyArray<[AssistantRule, string]> = [['everyone', 'Anyone signed in'], ['host', 'Host only'], ['off', 'Off']];
export const GUEST_CHOICES: ReadonlyArray<[GuestRule, string]> = [['transcribe', 'Transcribed'], ['skip', 'Not transcribed']];
export const RETENTION_CHOICES: ReadonlyArray<number | null> = [null, 30, 90, 180, 365, 730];

export function retentionLabel(days: number | null): string {
  if (days === null) return 'Until deleted';
  if (days % 365 === 0) return days === 365 ? '1 year' : `${days / 365} years`;
  return `${days} days`;
}

/** Whether moving from `a` to `b` deletes meetings now (the admin confirms first). */
export function retentionShortens(a: number | null, b: number | null): boolean {
  if (b === null) return false;
  return a === null || b < a;
}

const RULE_NAME: Record<string, string> = {
  transcribe: 'Transcription', guests: 'Outside guests', assistant: 'Assistant', memory: 'Meeting memory', aiWriting: 'AI writing',
  autopilot: 'Autopilot', shareByLink: 'Share by link', retentionDays: 'Keep meetings', 'tools.linear': 'Linear', 'tools.slack': 'Slack', 'tools.jira': 'Jira', 'tools.asana': 'Asana', 'tools.notion': 'Notion', 'tools.google-calendar': 'Google Calendar',
};

const VALUE_NAME: Record<string, string> = {
  everyone: 'every meeting', admins: 'owners and admins only', off: 'off', host: 'host only', transcribe: 'transcribed', skip: 'not transcribed',
  true: 'on', false: 'off', keep: 'until deleted',
};

function valueName(key: string, v: string): string {
  if (key === 'retentionDays' && v !== 'keep') return retentionLabel(Number(v));
  if (key === 'assistant' && v === 'everyone') return 'anyone signed in';
  return VALUE_NAME[v] ?? v;
}

/** One audit change in plain words: "AI writing: on → off". */
export function changeLine(c: PolicyChange): string {
  return `${RULE_NAME[c.key] ?? c.key}: ${valueName(c.key, c.from)} → ${valueName(c.key, c.to)}`;
}

/** The lasting chip in a meeting's top bar. */
export function chipText(p: { paused: boolean; live: LivePolicy | null }): string {
  if (p.live && !p.live.transcribe) return 'Not transcribed — transcription is off in this workspace';
  if (p.paused) return 'Transcription paused by the host — no audio or video is saved';
  return 'Transcribing this meeting — no audio or video is saved';
}

/** The person's own line next to the chip, or null when they are transcribed as usual. */
export function selfLine(p: { optedOut: boolean; live: LivePolicy | null }): string | null {
  if (p.live && p.live.transcribe && !p.live.you.transcribed) return 'You are not transcribed here';
  if (p.optedOut) return 'You are not transcribed';
  return null;
}
