import { env } from '../config/env';

/**
 * Protocol allowlist for every ffmpeg and ffprobe run that reads a file
 * (security review 2026-11-25, M6). Without it ffmpeg opens whatever an input
 * names: `concat:`, `subfile,`, `data:`, `http://169.254.169.254/` or a file
 * named inside a playlist. With it an input may only be a local file or a pipe,
 * plus https (and its tls/tcp layers) when the input itself is a storage
 * address. Plain http is allowed only outside production (a local test bucket).
 *
 * Every spawn of ffmpeg/ffprobe goes through `ffArgs`; the security-review
 * check scans the code so a new call cannot skip it.
 */

const LOCAL = 'file,pipe';
const REMOTE = 'file,pipe,https,tls,tcp';
const REMOTE_DEV = 'file,pipe,http,https,tls,tcp';

export type FfTool = 'ffmpeg' | 'ffprobe';

/** The protocols one input may use. */
export function protocolsFor(input: string, production = env.NODE_ENV === 'production'): string {
  if (/^https:\/\//i.test(input)) return REMOTE;
  if (/^http:\/\//i.test(input)) return production ? LOCAL : REMOTE_DEV;
  return LOCAL;
}

const has = (args: readonly string[], flag: string): boolean => args.includes(flag);

/**
 * The same arguments with `-protocol_whitelist` in front of each input.
 * ffmpeg: before every `-i` (it is a per-input option). ffprobe: once, at the
 * start, for its one input (always the last argument here). Arguments that
 * already name a whitelist are left as they are.
 */
export function ffArgs(tool: FfTool, args: readonly string[], production = env.NODE_ENV === 'production'): string[] {
  if (has(args, '-protocol_whitelist')) return [...args];
  if (tool === 'ffprobe') {
    const input = args.length ? String(args[args.length - 1]) : '';
    return ['-protocol_whitelist', protocolsFor(input, production), ...args];
  }
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '-i' && i + 1 < args.length) out.push('-protocol_whitelist', protocolsFor(String(args[i + 1]), production));
    out.push(args[i]);
  }
  return out;
}

/** For fluent-ffmpeg's `.inputOptions()` and `ffprobe(file, options, cb)`. */
export const whitelistOption = (input: string): string[] => ['-protocol_whitelist', protocolsFor(input)];
