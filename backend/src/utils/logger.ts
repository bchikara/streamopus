const IS_PROD = process.env.NODE_ENV === 'production';
const IS_DEBUG = process.env.DEBUG === 'true' || process.env.NODE_ENV === 'development';

type LogLevel = 'debug' | 'info' | 'warn' | 'error';

interface LogMeta {
  [key: string]: unknown;
}

function format(level: LogLevel, message: string, meta?: LogMeta | Error): string {
  const ts = new Date().toISOString();
  const base = `[${ts}] [${level.toUpperCase()}] ${message}`;
  if (!meta) return base;
  if (meta instanceof Error) return `${base} — ${meta.message}\n${meta.stack}`;
  const serialized = JSON.stringify(meta);
  return `${base} ${serialized}`;
}

export const logger = {
  debug(message: string, meta?: LogMeta): void {
    if (IS_DEBUG) process.stdout.write(format('debug', message, meta) + '\n');
  },

  info(message: string, meta?: LogMeta): void {
    process.stdout.write(format('info', message, meta) + '\n');
  },

  warn(message: string, meta?: LogMeta | Error): void {
    process.stderr.write(format('warn', message, meta) + '\n');
  },

  error(message: string, error?: Error | LogMeta): void {
    process.stderr.write(format('error', message, error) + '\n');
  },
};
