import { dueLabel, type ItemIn, type NotesIn } from './proposals';

/**
 * The words the agent sends to a tool, built from the notes. Pure.
 * Linear reads Markdown; Slack reads its own mrkdwn, where &, < and > must be
 * escaped and links are <url|text>.
 */

export interface MeetingRef { name: string; day: string; link: string }

export function issueDescription(item: ItemIn, m: MeetingRef): string {
  const lines = [`From the meeting **${m.name}** on ${m.day}.`, ''];
  if (item.owner) lines.push(`Owner: ${item.owner}`);
  if (item.due) lines.push(`Due: ${dueLabel(item.due)}${item.dueText ? ` (said "${item.dueText}")` : ''}`);
  if (item.owner || item.due) lines.push('');
  lines.push(`[Open the meeting in Cue](${m.link})`);
  return lines.join('\n');
}

export const slackEscape = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const SECTION_MAX = 2900;

/** Splits text into Slack section blocks (each under Slack's 3000-character limit), on line breaks. */
export function sections(text: string): unknown[] {
  const out: string[] = [];
  let cur = '';
  for (const line of text.split('\n')) {
    const piece = line.length > SECTION_MAX ? `${line.slice(0, SECTION_MAX - 1)}…` : line;
    if (cur && cur.length + piece.length + 1 > SECTION_MAX) { out.push(cur); cur = ''; }
    cur = cur ? `${cur}\n${piece}` : piece;
  }
  if (cur.trim()) out.push(cur);
  return out.slice(0, 40).map((t) => ({ type: 'section', text: { type: 'mrkdwn', text: t } }));
}

export function recapText(notes: NotesIn, m: MeetingRef): string {
  const e = slackEscape;
  const lines = [`*${e(m.name)}* · ${e(m.day)}`];
  if (notes.summary.trim()) lines.push('', e(notes.summary.trim()));
  if (notes.decisions.length) lines.push('', '*Decisions*', ...notes.decisions.map((d) => `• ${e(d.text)}`));
  if (notes.actions.length) {
    lines.push('', '*Action items*');
    for (const a of notes.actions) {
      const who = [a.owner, a.due ? `due ${dueLabel(a.due)}` : ''].filter(Boolean).join(', ');
      lines.push(`• ${e(a.text)}${who ? ` (${e(who)})` : ''}${a.done ? ' (done)' : ''}`);
    }
  }
  if (!notes.summary.trim() && !notes.decisions.length && !notes.actions.length) lines.push('', 'No notes from this meeting yet.');
  lines.push('', `<${m.link}|Open the meeting in Cue>`);
  return lines.join('\n');
}

export function recapMessage(notes: NotesIn, m: MeetingRef): { text: string; blocks: unknown[] } {
  const text = recapText(notes, m);
  return { text: `Recap: ${m.name}`, blocks: sections(text) };
}
