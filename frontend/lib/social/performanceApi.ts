import { getData } from '@/lib/net/loadError';
import { API_BASE_URL } from '@/lib/api-config';
import type { MetricValues } from './insightsApi';

/** Content performance across platforms (backend services/social/metrics/performance.ts, REST /api/social/performance). */

export interface PerfRow {
  id: string; platform: string; title: string; url?: string; publishedAt: string; kind: 'export' | 'clip'; show: string; showId?: string; accountName: string;
  lengthSec?: number; hook?: string; topic?: string; values: MetricValues; retention?: number; partial: boolean; hour: number; weekday: number;
}
export interface Rollup { key: string; label: string; posts: number; totals: MetricValues; avgRetention: number | null }
export interface WorkedSignal { dimension: 'length' | 'hook' | 'topic' | 'time'; group: string; lift: number; posts: number }
export interface WhatWorked { enough: boolean; posts: number; needed: number; signals: WorkedSignal[]; lines: string[] }
export interface Performance {
  range: { from: string; to: string }; timeZone: string; role: string; canExport: boolean;
  rows: PerfRow[]; platforms: Rollup[]; shows: Rollup[]; top: PerfRow[]; worked: WhatWorked; lastReadAt: string | null;
}

export const loadPerformance = (from: string, to: string): Promise<Performance> =>
  getData(`/api/social/performance?from=${from}&to=${to}`, (b) => (Array.isArray(b.rows) ? (b as unknown as Performance) : undefined));

/** Downloads the CSV of the range (editors and up; the server refuses viewers). Resolves to an error line or null. */
export async function downloadPerformanceCsv(from: string, to: string): Promise<string | null> {
  try {
    const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
    const r = await fetch(`${API_BASE_URL}/api/social/performance.csv?from=${from}&to=${to}`, { credentials: 'include', headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!r.ok) {
      const j = (await r.json().catch(() => ({}))) as { message?: string };
      return j.message || 'The CSV could not be made. Try again.';
    }
    const url = URL.createObjectURL(await r.blob());
    const a = document.createElement('a');
    a.href = url;
    a.download = `cue-performance-${from}-to-${to}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
    return null;
  } catch {
    return 'Cue could not be reached. Check your connection.';
  }
}

/** "1:05" from seconds, "—" when unknown. */
export const lengthLabel = (sec?: number): string => (sec === undefined ? '—' : `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`);
export const pct = (x?: number | null): string => (x === undefined || x === null ? '—' : `${Math.round(x * 100)}%`);
