import type { ScormVersion } from './lmsRules';

/**
 * The launch page and settings file of a Cue course package (adv-scorm-lms),
 * pure. The player itself is static (backend/assets/lms/player.js and
 * player.css, copied into every package); this file writes index.html around
 * it and course.js with the course's settings. Everything from the creator
 * (title, chapters, quiz) is escaped here and only ever drawn with
 * textContent by the player.
 */

export const MAX_CHAPTERS = 200;
export const MAX_QUESTIONS = 50;
export const MAX_OPTIONS = 10;
const MAX_TEXT = 200;

export interface QuizQuestion { question: string; multi: boolean; options: Array<{ id: string; label: string }>; correct: string[] }
export interface CourseConfig {
  title: string;
  version: ScormVersion;
  passPercent: number;
  durationSec: number;
  chapters: Array<{ start: number; title: string }>;
  quiz: { passPercent: number; questions: QuizQuestion[] } | null;
}

const text = (s: unknown): string => (typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, MAX_TEXT) : '');

/** Chapters inside the video, in order, at most MAX_CHAPTERS, each with a title. */
export function cleanChapters(raw: ReadonlyArray<{ start: number; title: string }>, durationSec: number): CourseConfig['chapters'] {
  return raw
    .filter((c) => Number.isFinite(c.start) && c.start >= 0 && (durationSec <= 0 || c.start < durationSec) && text(c.title))
    .map((c) => ({ start: Math.round(c.start * 1000) / 1000, title: text(c.title) }))
    .sort((a, b) => a.start - b.start)
    .slice(0, MAX_CHAPTERS);
}

/** Questions with a right answer and two options or more; option ids renumbered so nothing of the poll's ids leaves Cue. */
export function cleanQuiz(raw: ReadonlyArray<{ question: string; multi: boolean; options: Array<{ id: string; label: string }>; correct: string[] }>): QuizQuestion[] {
  const out: QuizQuestion[] = [];
  for (const q of raw) {
    const options = q.options.slice(0, MAX_OPTIONS).filter((o) => text(o.label));
    const ids = new Map(options.map((o, i) => [o.id, `o${i + 1}`]));
    const correct = q.correct.map((c) => ids.get(c)).filter((c): c is string => Boolean(c));
    if (!text(q.question) || options.length < 2 || correct.length === 0) continue;
    out.push({ question: text(q.question), multi: q.multi, options: options.map((o) => ({ id: ids.get(o.id) as string, label: text(o.label) })), correct: q.multi ? correct : correct.slice(0, 1) });
    if (out.length >= MAX_QUESTIONS) break;
  }
  return out;
}

/** JSON that is safe inside a script file and an HTML page. */
export const safeJson = (v: unknown): string => JSON.stringify(v).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

export const courseScript = (c: CourseConfig): string => `window.CUE_COURSE = ${safeJson(c)};\n`;

export const htmlEscape = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export interface PageInput {
  title: string;
  /** 'video.mp4' inside the package, or the streamed link. */
  videoSrc: string;
  captions: { file: string; lang: string } | null;
  quiz: boolean;
}

/** Media may come from the package, and for a streamed video from Cue's link and where it redirects (storage). */
function csp(videoSrc: string): string {
  const remote = /^https?:/i.test(videoSrc) ? ` ${videoSrc.startsWith('http:') ? 'http: ' : ''}https:` : '';
  return `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self' blob:${remote}; base-uri 'none'; form-action 'none'`;
}

export function indexHtml(p: PageInput): string {
  const title = htmlEscape(p.title);
  const track = p.captions ? `\n          <track kind="captions" src="${htmlEscape(p.captions.file)}" srclang="${htmlEscape(p.captions.lang)}" label="Captions" default>` : '';
  const quiz = p.quiz ? '\n        <button id="cue-quiz-open" class="cue-main-btn" type="button" hidden>Take the quiz</button>' : '';
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="${csp(p.videoSrc)}">
  <meta name="referrer" content="no-referrer">
  <title>${title}</title>
  <link rel="stylesheet" href="player.css">
</head>
<body>
  <main>
    <h1 id="cue-title">${title}</h1>
    <div class="cue-layout">
      <section aria-label="Video">
        <video id="cue-video" controls playsinline preload="metadata" src="${htmlEscape(p.videoSrc)}">${track}
        </video>
        <div class="cue-progress">
          <div class="cue-bar" aria-hidden="true"><div id="cue-bar-fill"></div></div>
          <p id="cue-status" aria-live="polite"></p>
        </div>${quiz}
        <form id="cue-quiz" hidden>
          <button id="cue-quiz-submit" class="cue-main-btn" type="submit">Check answers</button>
          <p id="cue-quiz-result" aria-live="polite"></p>
        </form>
      </section>
      <nav id="cue-chapters-box" class="cue-panel" aria-label="Chapters">
        <h2>Chapters</h2>
        <ol id="cue-chapters"></ol>
      </nav>
    </div>
  </main>
  <script src="course.js"></script>
  <script src="player.js"></script>
</body>
</html>
`;
}
