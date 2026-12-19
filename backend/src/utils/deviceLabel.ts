/**
 * "Chrome on macOS" from a User-Agent, for the recent sign-ins list and the
 * new-device email (Google's "Your devices" and GitHub's sessions list name a
 * browser and a system, never the raw string). Rough by design: nothing else
 * from the User-Agent is kept. Pure.
 */

const BROWSERS: Array<[RegExp, string]> = [
  [/Edg(A|iOS)?\//, 'Edge'], [/OPR\/|Opera/, 'Opera'], [/Firefox\/|FxiOS\//, 'Firefox'], [/CriOS\/|Chrome\//, 'Chrome'], [/Safari\//, 'Safari'],
];
const SYSTEMS: Array<[RegExp, string]> = [
  [/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Android/, 'Android'], [/CrOS/, 'ChromeOS'], [/Windows/, 'Windows'], [/Mac OS X|Macintosh/, 'macOS'], [/Linux/, 'Linux'],
];

export function deviceLabel(ua: unknown): string {
  if (typeof ua !== 'string' || !ua) return 'Unknown browser';
  const s = ua.slice(0, 512);
  const browser = BROWSERS.find(([re]) => re.test(s))?.[1];
  const system = SYSTEMS.find(([re]) => re.test(s))?.[1];
  if (!browser && !system) return 'Unknown browser';
  if (!system) return browser as string;
  return `${browser ?? 'A browser'} on ${system}`;
}
