/**
 * Workspace meeting policy (tracker mtg-admin-privacy), the rules only (no
 * database): what an owner or admin allows for meetings held in their
 * workspace, and how each rule narrows what a host and the people in a
 * meeting may do. services/meetingPolicy.ts loads and stores it; every
 * meeting route asks it. Checked by __checks__/meeting-policy.check.ts.
 *
 * The defaults are what Cue did before policies existed, so a workspace that
 * never opens the page sees no change. A policy is a ceiling: the host still
 * switches the assistant, pauses the transcript, shares by link and so on,
 * only within what the policy allows. Changes apply from then on; only a
 * shorter retention reaches back (the purge deletes what is now too old).
 */

export type TranscribeRule = 'everyone' | 'admins' | 'off';
export type AssistantRule = 'everyone' | 'host' | 'off';
export type GuestRule = 'transcribe' | 'skip';
export type PolicyTool = 'linear' | 'slack' | 'jira' | 'asana' | 'notion' | 'google-calendar';
export const POLICY_TOOLS: readonly PolicyTool[] = ['linear', 'slack', 'jira', 'asana', 'notion', 'google-calendar'];
const ALL_TOOLS_ON: Record<PolicyTool, boolean> = { linear: true, slack: true, jira: true, asana: true, notion: true, 'google-calendar': true };

export interface MeetingPolicy {
  /** Whose meetings may be transcribed: any host, only hosts who are owners or admins, or none. */
  transcribe: TranscribeRule;
  /** People who are not in the workspace (join-link guests, outside accounts): transcribed or not. */
  guests: GuestRule;
  /** The live assistant at most: anyone signed in may ask, only the host, or off. */
  assistant: AssistantRule;
  /** Meeting memory may be kept for the people in the workspace's meetings. */
  memory: boolean;
  /** Meeting text may be sent to the AI provider (notes, drafts, answers, memory facts). Off: rules only. */
  aiWriting: boolean;
  /** Which connected tools the meeting agent may act in for this workspace's meetings. */
  tools: Record<PolicyTool, boolean>;
  /** Whether a person's own autopilot may run on this workspace's meetings. */
  autopilot: boolean;
  /** Whether a host may share a meeting by link with teammates. */
  shareByLink: boolean;
  /** Ended meetings (transcript, notes, follow-up, questions, memory from them, agent actions) are deleted after this many days; null keeps them until deleted. */
  retentionDays: number | null;
}

export const DEFAULT_POLICY: MeetingPolicy = {
  transcribe: 'everyone', guests: 'transcribe', assistant: 'everyone', memory: true, aiWriting: true,
  tools: { ...ALL_TOOLS_ON }, autopilot: true, shareByLink: true, retentionDays: null,
};

export const RETENTION_CHOICES: ReadonlyArray<number | null> = [null, 30, 90, 180, 365, 730];

const TRANSCRIBE: readonly TranscribeRule[] = ['everyone', 'admins', 'off'];
const ASSISTANT: readonly AssistantRule[] = ['everyone', 'host', 'off'];
const GUESTS: readonly GuestRule[] = ['transcribe', 'skip'];

const oneOf = <T extends string>(list: readonly T[], v: unknown, fallback: T): T => (typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : fallback);
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);
const retention = (v: unknown, fallback: number | null): number | null => (RETENTION_CHOICES.includes(v as number | null) ? (v as number | null) : fallback);

/** A stored policy (possibly partial, possibly from before a rule existed) with the defaults filled in. */
export function policyOf(stored: unknown): MeetingPolicy {
  const s = (stored && typeof stored === 'object' ? stored : {}) as Record<string, unknown>;
  const t = (s.tools && typeof s.tools === 'object' ? s.tools : {}) as Record<string, unknown>;
  return {
    transcribe: oneOf(TRANSCRIBE, s.transcribe, DEFAULT_POLICY.transcribe),
    guests: oneOf(GUESTS, s.guests, DEFAULT_POLICY.guests),
    assistant: oneOf(ASSISTANT, s.assistant, DEFAULT_POLICY.assistant),
    memory: bool(s.memory, DEFAULT_POLICY.memory),
    aiWriting: bool(s.aiWriting, DEFAULT_POLICY.aiWriting),
    tools: Object.fromEntries(POLICY_TOOLS.map((k) => [k, bool(t[k], true)])) as Record<PolicyTool, boolean>,
    autopilot: bool(s.autopilot, DEFAULT_POLICY.autopilot),
    shareByLink: bool(s.shareByLink, DEFAULT_POLICY.shareByLink),
    retentionDays: retention(s.retentionDays, DEFAULT_POLICY.retentionDays),
  };
}

/**
 * A change from the admin's page: any subset of the rules. Returns the whole
 * next policy, or the words saying what is wrong. Unknown keys are refused so
 * a typo never reads as "saved".
 */
export function readPolicyPatch(body: unknown, current: MeetingPolicy): MeetingPolicy | string {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'Send the rules to change';
  const b = body as Record<string, unknown>;
  const keys = Object.keys(b);
  if (!keys.length) return 'Send the rules to change';
  const next: MeetingPolicy = { ...current, tools: { ...current.tools } };
  for (const k of keys) {
    const v = b[k];
    if (k === 'transcribe') { if (!TRANSCRIBE.includes(v as TranscribeRule)) return 'transcribe must be everyone, admins or off'; next.transcribe = v as TranscribeRule; continue; }
    if (k === 'guests') { if (!GUESTS.includes(v as GuestRule)) return 'guests must be transcribe or skip'; next.guests = v as GuestRule; continue; }
    if (k === 'assistant') { if (!ASSISTANT.includes(v as AssistantRule)) return 'assistant must be everyone, host or off'; next.assistant = v as AssistantRule; continue; }
    if (k === 'memory' || k === 'aiWriting' || k === 'autopilot' || k === 'shareByLink') {
      if (typeof v !== 'boolean') return `${k} must be true or false`;
      next[k] = v;
      continue;
    }
    if (k === 'retentionDays') { if (!RETENTION_CHOICES.includes(v as number | null)) return 'retentionDays must be null, 30, 90, 180, 365 or 730'; next.retentionDays = v as number | null; continue; }
    if (k === 'tools') {
      if (!v || typeof v !== 'object' || Array.isArray(v)) return `tools must name ${POLICY_TOOLS.join(', ')}`;
      for (const [tool, on] of Object.entries(v as Record<string, unknown>)) {
        if (!POLICY_TOOLS.includes(tool as PolicyTool) || typeof on !== 'boolean') return `tools must name ${POLICY_TOOLS.join(', ')} with true or false`;
        next.tools[tool as PolicyTool] = on;
      }
      continue;
    }
    return `Unknown rule: ${k.slice(0, 40)}`;
  }
  return next;
}

export interface PolicyChange { key: string; from: string; to: string }

const show = (v: unknown): string => (v === null ? 'keep' : String(v));

/** What changed, one row per rule (tools per tool), for the audit. */
export function diffPolicy(a: MeetingPolicy, b: MeetingPolicy): PolicyChange[] {
  const out: PolicyChange[] = [];
  for (const k of ['transcribe', 'guests', 'assistant', 'memory', 'aiWriting', 'autopilot', 'shareByLink', 'retentionDays'] as const) {
    if (a[k] !== b[k]) out.push({ key: k, from: show(a[k]), to: show(b[k]) });
  }
  for (const t of POLICY_TOOLS) if (a.tools[t] !== b.tools[t]) out.push({ key: `tools.${t}`, from: show(a.tools[t]), to: show(b.tools[t]) });
  return out;
}

/** Whether a change makes retention shorter (or starts it), so the purge must run now. */
export function retentionShortened(a: MeetingPolicy, b: MeetingPolicy): boolean {
  if (b.retentionDays === null) return false;
  return a.retentionDays === null || b.retentionDays < a.retentionDays;
}

const DAY_MS = 24 * 3600 * 1000;

/** Meetings that ended before this are past retention; null when the workspace keeps them. */
export function retentionCutoff(p: Pick<MeetingPolicy, 'retentionDays'>, now: number): Date | null {
  return p.retentionDays === null ? null : new Date(now - p.retentionDays * DAY_MS);
}

export type TranscribeVerdict = 'ok' | 'policy-off' | 'host-not-allowed' | 'guest-skipped';

/**
 * May this person's words be transcribed in a meeting of this workspace?
 * `hostIsAdmin`: the meeting's host is an owner or admin there.
 * `speakerIsMember`: the speaker is the host or a member of the workspace.
 */
export function transcribeVerdict(p: MeetingPolicy, f: { hostIsAdmin: boolean; speakerIsMember: boolean }): TranscribeVerdict {
  if (p.transcribe === 'off') return 'policy-off';
  if (p.transcribe === 'admins' && !f.hostIsAdmin) return 'host-not-allowed';
  if (p.guests === 'skip' && !f.speakerIsMember) return 'guest-skipped';
  return 'ok';
}

export interface AssistantSettingsLike { enabled: boolean; who: 'host' | 'everyone' }

/** The host's assistant settings as the policy lets them stand. */
export function clampAssistant(p: Pick<MeetingPolicy, 'assistant'>, s: AssistantSettingsLike): AssistantSettingsLike {
  if (p.assistant === 'off') return { enabled: false, who: s.who };
  if (p.assistant === 'host') return { enabled: s.enabled, who: 'host' };
  return s;
}

/** Whether the host may set these assistant settings; the words why not otherwise. */
export function assistantChangeAllowed(p: Pick<MeetingPolicy, 'assistant'>, next: AssistantSettingsLike): string | null {
  if (p.assistant === 'off' && next.enabled) return 'An admin turned the assistant off for meetings in this workspace.';
  if (p.assistant === 'host' && next.enabled && next.who === 'everyone') return 'An admin lets only the host ask the assistant in this workspace.';
  return null;
}

export const POLICY_MESSAGES = {
  'policy-off': 'An admin turned transcription off for meetings in this workspace.',
  'host-not-allowed': 'In this workspace only meetings hosted by an owner or admin are transcribed.',
  'guest-skipped': 'People outside this workspace are not transcribed in its meetings.',
  aiOff: 'An admin turned AI writing off for meetings in this workspace. The notes from the transcript still work.',
  memoryOff: 'An admin turned meeting memory off in this workspace.',
  shareOff: 'An admin turned sharing meetings by link off in this workspace.',
  toolOff: (name: string) => `An admin turned ${name} off for meetings in this workspace.`,
} as const;

/**
 * The lines everyone in a meeting is told (the arrival card and the join
 * page), from the policy and the meeting's state. Plain words, no rule names.
 */
export function noticeLines(p: MeetingPolicy, s: { transcribed: boolean; assistantOn: boolean; guest: boolean }): string[] {
  const out: string[] = [];
  if (!s.transcribed) out.push('Your words are not transcribed in this meeting.');
  if (s.assistantOn) out.push('The meeting assistant is on: people in the meeting can ask it about what has been said.');
  if (p.memory) out.push('People in the meeting may keep its notes in their private meeting memory. You can ask Cue not to remember what you say.');
  out.push(p.aiWriting ? 'Notes may be written by an AI service. Meeting content is not used to train AI models.' : 'No AI service reads this meeting.');
  if (p.retentionDays !== null) out.push(`The transcript and notes are deleted ${p.retentionDays} days after the meeting.`);
  if (s.guest) out.push('As a guest you do not get a page for this meeting afterwards.');
  return out;
}
