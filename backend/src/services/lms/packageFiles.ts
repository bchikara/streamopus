import path from 'path';
import { readFile, writeFile } from 'fs/promises';
import { ZipFileWriter } from '../../utils/zipWriter';
import { buildManifest } from '../../utils/scormManifest';
import { validateScorm } from '../../utils/scormValidate';
import { cleanChapters, cleanQuiz, courseScript, indexHtml, type CourseConfig } from '../../utils/scormPlayer';
import { QUIZ_PASS_PERCENT, type ScormVersion } from '../../utils/lmsRules';
import type { LmsSource } from './source';

/**
 * The files of one package and its zip (adv-scorm-lms), with no database or
 * storage: build.ts hands in the captions and how to fetch the video, and the
 * runtime check (__checks__/scorm-runtime.check.ts) does the same with local files.
 */

export const PLAYER_DIR = path.resolve(__dirname, '../../../assets/lms');

export interface PackageFiles { dir: string; files: Array<{ name: string; local: string }> }
export interface PackagePlan { version: ScormVersion; title: string; passPercent: number; quiz: boolean; videoSrc: string | null }
export interface PackageInputs { captionsVtt: string | null; fetchVideo: (to: string) => Promise<void> }

/**
 * Writes the package's files into `dir` and returns them in manifest order
 * (launch page first). `videoSrc` null puts the video inside (fetched by
 * `fetchVideo`); otherwise it is the streamed link.
 */
export async function writePackageFiles(source: LmsSource, plan: PackagePlan, dir: string, io: PackageInputs): Promise<PackageFiles> {
  const questions = plan.quiz ? cleanQuiz(source.quiz) : [];
  const course: CourseConfig = {
    title: plan.title, version: plan.version, passPercent: plan.passPercent, durationSec: source.video.durationSec,
    chapters: cleanChapters(source.chapters, source.video.durationSec), quiz: questions.length ? { passPercent: QUIZ_PASS_PERCENT, questions } : null,
  };
  const vtt = io.captionsVtt;
  const files: Array<{ name: string; local: string }> = [];
  const put = async (name: string, body: string | Buffer) => { const local = path.join(dir, name); await writeFile(local, body); files.push({ name, local }); };
  await put('index.html', indexHtml({ title: plan.title, videoSrc: plan.videoSrc ?? 'video.mp4', captions: vtt ? { file: 'captions.vtt', lang: 'en' } : null, quiz: Boolean(course.quiz) }));
  await put('course.js', courseScript(course));
  await put('player.js', await readFile(path.join(PLAYER_DIR, 'player.js')));
  await put('player.css', await readFile(path.join(PLAYER_DIR, 'player.css')));
  if (vtt) await put('captions.vtt', vtt);
  if (plan.videoSrc === null) {
    const local = path.join(dir, 'video.mp4');
    await io.fetchVideo(local);
    files.push({ name: 'video.mp4', local });
  }
  return { dir, files };
}

/** Zips the files with their manifest at `zipPath`; throws when the manifest would not pass the SCORM checks. */
export async function zipPackage(p: PackageFiles, identifier: string, plan: PackagePlan, quizInside: boolean, zipPath: string): Promise<number> {
  const names = p.files.map((f) => f.name);
  const manifest = buildManifest({ version: plan.version, identifier, title: plan.title, files: names, passPercent: plan.passPercent, ...(quizInside && plan.version === 'scorm12' ? { masteryPercent: QUIZ_PASS_PERCENT } : {}) });
  const check = validateScorm(manifest, plan.version, names);
  if (!check.ok) throw new Error(`Manifest failed its checks: ${check.errors.join(' ')}`);
  const zip = await ZipFileWriter.create(zipPath);
  try {
    await zip.addBuffer('imsmanifest.xml', Buffer.from(manifest, 'utf8'));
    for (const f of p.files) await zip.addFile(f.name, f.local);
    return await zip.close();
  } catch (e) { await zip.abort(); throw e; }
}
