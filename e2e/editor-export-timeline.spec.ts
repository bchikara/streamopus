import fs from 'node:fs';
import { test, expect } from './support/test';
import type { Locator, Page } from '@playwright/test';
import { signIn } from './support/helpers';
import { api, editorUp, findVideoTake, removeEditsNamed } from './support/editor';

/**
 * Timeline export for other editors (export sheet > Timeline; backend services/export/timelineJob.ts,
 * timelineModel.ts, writeFcpxml.ts, writeXmeml.ts):
 * - a two-cut edit (0-4 s and 10-13 s of a two-person take) exported "For Final Cut (FCPXML)": the row is
 *   ready with the .fcpxml and the media list; the FCPXML is version 1.10, the sequence and its gap are
 *   7 s, each camera and voice is its own lane with two clips of 4 s and 3 s, the second starting 10 s into
 *   its file; every clip's asset exists and every asset points next to the timeline;
 * - the media list names each file with a 7-day link;
 * - "For Premiere/Resolve (XML)": xmeml 4, sequence duration in frames, clip items matching.
 * The edit is named "E2E timeline export" and deleted at the end with its exports.
 */

const NAME = 'E2E timeline export';
const TAKE = process.env.E2E_VIDEO_TAKE ?? findVideoTake();
const MAKE_MS = 120_000;
test.use({ actionTimeout: 20_000 });

interface Row { id: string; status: string; kind: string; format: string; files?: Array<{ name: string }> }
const exportsOf = async (page: Page, editId: string): Promise<Row[]> => ((await api(page, 'GET', `/api/edits/${editId}/exports`)).body as unknown as { exports: Row[] }).exports;
const sheet = (page: Page) => page.getByRole('dialog', { name: 'Export' });

async function save(page: Page, button: Locator, name: string): Promise<string> {
  const [got] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), button.click()]);
  const to = test.info().outputPath(name);
  await got.saveAs(to);
  return to;
}

/** Seconds of an FCPXML time ("0s", "4s", "1001/30000s"). */
function seconds(t: string | undefined): number {
  const m = /^(\d+)(?:\/(\d+))?s$/.exec(t ?? '');
  expect(m, `time ${t}`).not.toBeNull();
  return Number(m![1]) / Number(m![2] ?? 1);
}
const attrsOf = (tag: string): Record<string, string> => Object.fromEntries([...tag.matchAll(/([\w:-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
const tags = (xml: string, name: string): Array<Record<string, string>> => [...xml.matchAll(new RegExp(`<${name}\\s[^>]*>`, 'g'))].map((m) => attrsOf(m[0]));

async function exportTimeline(page: Page, editId: string, label: string): Promise<Locator> {
  await page.getByTestId('export-open').click();
  await expect(sheet(page)).toBeVisible();
  await sheet(page).getByRole('radio', { name: /Timeline/ }).click();
  await sheet(page).getByRole('radiogroup', { name: 'Timeline file' }).getByRole('radio', { name: label }).click();
  await expect(sheet(page).getByTestId('export-timeline-media')).not.toBeChecked();
  const before = (await exportsOf(page, editId)).length;
  await sheet(page).getByTestId('export-start').click();
  // Wait for the new row: until it shows, the first row is the export made before this one.
  await expect(sheet(page).getByTestId('export-row')).toHaveCount(before + 1);
  const row = sheet(page).getByTestId('export-row').first();
  await expect(row).toHaveAttribute('data-kind', 'timeline');
  await expect(row).toHaveAttribute('data-status', 'ready', { timeout: MAKE_MS });
  expect((await exportsOf(page, editId))[0].files?.length).toBe(2);
  return row;
}

test('timeline export: FCPXML of a two-cut edit, with the media list, and Premiere XML', async ({ page }) => {
  test.setTimeout(400_000);
  test.skip(!TAKE, 'the test account has no two-person video take');
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page);
  await removeEditsNamed(page, TAKE, NAME);
  const made = await api(page, 'POST', '/api/edits', { recordingId: TAKE, name: NAME });
  expect(made.status).toBe(201);
  const edit = made.body!.edit!;
  try {
    const put = await api(page, 'PUT', `/api/edits/${edit.id}`, { rev: edit.rev, doc: { ...edit.doc, clips: [{ id: 'c1', start: 0, end: 4 }, { id: 'c2', start: 10, end: 13 }] } });
    expect(put.status).toBe(200);
    await page.goto(`/dashboard/edit/${edit.id}`);
    await editorUp(page);

    const row = await exportTimeline(page, edit.id, 'For Final Cut (FCPXML)');
    const xml = fs.readFileSync(await save(page, row.getByTestId('export-download'), 'timeline.fcpxml'), 'utf8');
    expect(xml).toMatch(/^<\?xml version="1.0" encoding="UTF-8"\?>\n<!DOCTYPE fcpxml>\n<fcpxml version="1.10">/);
    expect(xml.trim().endsWith('</fcpxml>')).toBe(true);
    const [format] = tags(xml, 'format');
    const frame = seconds(format.frameDuration);
    const [sequence] = tags(xml, 'sequence');
    const [gap] = tags(xml, 'gap');
    expect(Math.abs(seconds(sequence.duration) - 7)).toBeLessThanOrEqual(frame);
    expect(gap.duration).toBe(sequence.duration);
    const assets = new Map(tags(xml, 'asset').map((a) => [a.id, a]));
    const sources = tags(xml, 'media-rep');
    expect(sources.length).toBe(assets.size);
    for (const s of sources) expect(s.src.startsWith('./')).toBe(true);
    const clips = tags(xml, 'asset-clip');
    const lanes = new Map<string, Array<Record<string, string>>>();
    for (const c of clips) {
      expect(assets.has(c.ref)).toBe(true);
      lanes.set(c.lane, [...(lanes.get(c.lane) ?? []), c]);
    }
    // Two cameras and two voices, each cut the same way.
    expect([...lanes.keys()].filter((l) => Number(l) > 0).length).toBeGreaterThanOrEqual(2);
    expect([...lanes.keys()].filter((l) => Number(l) < 0).length).toBeGreaterThanOrEqual(2);
    for (const [lane, list] of lanes) {
      expect(list.length, `lane ${lane}`).toBe(2);
      expect(Math.abs(seconds(list[0].offset))).toBe(0);
      expect(Math.abs(seconds(list[0].duration) - 4)).toBeLessThanOrEqual(frame);
      expect(Math.abs(seconds(list[1].offset) - 4)).toBeLessThanOrEqual(frame);
      expect(Math.abs(seconds(list[1].duration) - 3)).toBeLessThanOrEqual(frame);
      expect(Math.abs(seconds(list[1].start) - 10)).toBeLessThanOrEqual(frame);
      expect(seconds(list[1].offset) + seconds(list[1].duration)).toBeLessThanOrEqual(seconds(sequence.duration) + 1e-9);
    }

    const files = row.getByTestId('export-timeline-file');
    await expect(files).toHaveCount(1);
    const list = fs.readFileSync(await save(page, files.first().getByRole('button', { name: /Download/ }), 'media.txt'), 'utf8');
    expect(list).toContain('Final Cut Pro');
    const named = [...list.matchAll(/^- (.+)$/gm)].map((m) => m[1]);
    expect(named.length).toBe(assets.size);
    // Signed links: https on R2, http on the MinIO that CI and a local spare stack stand in with.
    expect((list.match(/^ {2}https?:\/\//gm) ?? []).length).toBe(assets.size);
    await page.screenshot({ path: test.info().outputPath('timeline-export.png') });
    await page.keyboard.press('Escape');

    const xmlRow = await exportTimeline(page, edit.id, 'For Premiere/Resolve (XML)');
    const xmeml = fs.readFileSync(await save(page, xmlRow.getByTestId('export-download'), 'timeline.xml'), 'utf8');
    expect(xmeml).toContain('<xmeml version="4">');
    const timebase = Number(/<timebase>(\d+)<\/timebase>/.exec(xmeml)![1]);
    const ntsc = /<ntsc>TRUE<\/ntsc>/.test(xmeml);
    const fps = ntsc ? (timebase * 1000) / 1001 : timebase;
    const total = Number(/<sequence id="sequence-1">\s*<name>[^<]*<\/name>\s*<duration>(\d+)<\/duration>/.exec(xmeml)![1]);
    expect(Math.abs(total - Math.round(7 * fps))).toBeLessThanOrEqual(1);
    const items = [...xmeml.matchAll(/<clipitem id="[^"]+">([\s\S]*?)<\/clipitem>/g)].map((m) => ({
      start: Number(/<start>(\d+)<\/start>/.exec(m[1])![1]), end: Number(/<end>(\d+)<\/end>/.exec(m[1])![1]),
      in: Number(/<in>(\d+)<\/in>/.exec(m[1])![1]), out: Number(/<out>(\d+)<\/out>/.exec(m[1])![1]),
    }));
    expect(items.length).toBe(clips.length);
    for (const it of items) {
      expect(it.end - it.start).toBe(it.out - it.in);
      expect(it.end).toBeLessThanOrEqual(total);
    }
  } finally {
    for (const e of await exportsOf(page, edit.id).catch(() => [])) await api(page, 'DELETE', `/api/exports/${e.id}`);
    await removeEditsNamed(page, TAKE, NAME);
  }
});
