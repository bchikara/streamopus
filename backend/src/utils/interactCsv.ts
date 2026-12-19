import { ballotCorrect, tallyPoll, type Poll } from './polls';
import { orderQuestions, type Question } from './questions';

/**
 * The session's polls and questions as CSV for the host after the show
 * (Slido and Zoom webinar reports). RFC 4180 quoting, CRLF rows, a BOM so
 * Excel reads UTF-8, and spreadsheet formula injection defused (OWASP "CSV
 * injection"): a cell that starts with = + - @ tab or CR gets a leading quote.
 */

export type Cell = string | number | boolean | null | undefined;

export function csvCell(value: Cell): string {
  if (value === null || value === undefined) return '';
  let s = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: Cell[][]): string {
  return `﻿${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

const iso = (ms: number | null): string => (ms ? new Date(ms).toISOString() : '');

export function questionsCsv(questions: Question[], pinned: string | null): string {
  const rows: Cell[][] = [['Question', 'Asked by', 'Asked at', 'Upvotes', 'Status', 'Answered', 'Answered at']];
  for (const q of orderQuestions(questions, pinned)) {
    rows.push([q.text, q.anonymous ? 'Anonymous' : q.name, iso(q.at), q.upvoters.length, q.status, q.answered ? 'yes' : 'no', iso(q.answeredAt)]);
  }
  return toCsv(rows);
}

/** One row per answer (or per word of a word cloud) with its count, plus who got a quiz right. */
export function pollsCsv(polls: Poll[], names: Record<string, string>): string {
  const rows: Cell[][] = [['Poll', 'Kind', 'Status', 'Voters', 'Answer', 'Votes', 'Percent', 'Right answer']];
  for (const p of polls) {
    const r = tallyPoll(p);
    const base = [p.question, p.kind, p.status, r.voters];
    if (p.kind === 'words') for (const w of r.words) rows.push([...base, w.text, w.count, '', '']);
    else for (const o of r.options) rows.push([...base, o.label, o.votes, o.pct, p.quiz ? (o.correct ? 'yes' : 'no') : '']);
    if (p.quiz) {
      const right = Object.entries(p.votes).filter(([, b]) => ballotCorrect(p, b)).map(([u]) => names[u] || 'Someone');
      rows.push([...base, 'Answered right', right.length, '', right.join('; ')]);
    }
  }
  return toCsv(rows);
}
