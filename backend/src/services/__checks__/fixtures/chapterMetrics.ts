/**
 * Chapter quality numbers against a take's known topic changes, used by the
 * chapter-quality check:
 * - recall: share of real changes with a chapter start within TOLERANCE_SEC;
 * - meanErrorSec: how far those starts are from the change, on average;
 * - falseStarts: chapter starts (after the first) more than FALSE_SEC from any change;
 * - genericTitles: share of titles that say nothing about the part
 *   ("Part 3", one common word, a vague pronoun phrase);
 * - duplicateTitles: titles used twice in the list.
 */

import { isGenericTitle } from '../../chapterTitler';

export const TOLERANCE_SEC = 15;
const FALSE_SEC = 30;

export interface ChapterLike { startSec: number; title: string }
export interface ChapterMetrics { recall: number; meanErrorSec: number; falseStarts: number; genericTitles: number; duplicateTitles: number }

export function chapterMetrics(chapters: ChapterLike[], changes: number[]): ChapterMetrics {
  const starts = chapters.slice(1).map((c) => c.startSec);
  const errors: number[] = [];
  for (const ch of changes) {
    const near = starts.reduce((best, s) => Math.min(best, Math.abs(s - ch)), Infinity);
    if (near <= TOLERANCE_SEC) errors.push(near);
  }
  const falseStarts = starts.filter((s) => !changes.some((c) => Math.abs(c - s) <= FALSE_SEC)).length;
  const titles = chapters.map((c) => c.title.toLowerCase().trim());
  const duplicateTitles = titles.filter((t, i) => titles.indexOf(t) !== i).length;
  return {
    recall: changes.length ? errors.length / changes.length : 1,
    meanErrorSec: errors.length ? errors.reduce((a, b) => a + b, 0) / errors.length : 0,
    falseStarts,
    genericTitles: chapters.length ? chapters.filter((c) => isGenericTitle(c.title)).length / chapters.length : 0,
    duplicateTitles,
  };
}
