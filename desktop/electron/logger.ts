import fs from 'node:fs';
import path from 'node:path';
import type { LogLevel } from '../src/lib/platform';

export interface LoggerOptions {
  dir: string;
  /** File base name, e.g. "main" -> main.log, main.log.1 ... */
  name: string;
  maxBytes?: number;
  keep?: number;
}

export interface Logger {
  readonly file: string;
  log(level: LogLevel, message: string, source?: string): void;
  debug(message: string): void;
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

const LEVELS: readonly LogLevel[] = ['debug', 'info', 'warn', 'error'];

/** Strip control characters so a renderer cannot forge log lines. */
export function sanitizeLogText(text: string, limit = 4000): string {
  // eslint-disable-next-line no-control-regex
  const flat = String(text).replace(/[\u0000-\u001f\u007f]+/g, ' ');
  return flat.length > limit ? `${flat.slice(0, limit)}...` : flat;
}

/** Size-rotated file logger. Synchronous appends: logs are small and must survive a crash. */
export function createLogger({
  dir,
  name,
  maxBytes = 1024 * 1024,
  keep = 5,
}: LoggerOptions): Logger {
  const file = path.join(dir, `${name}.log`);
  let ready = false;
  const ensure = () => {
    if (ready) return;
    fs.mkdirSync(dir, { recursive: true });
    ready = true;
  };
  const rotate = () => {
    for (let i = keep - 1; i >= 1; i--) {
      const from = `${file}.${i}`;
      if (fs.existsSync(from)) fs.renameSync(from, `${file}.${i + 1}`);
    }
    fs.renameSync(file, `${file}.1`);
    const oldest = `${file}.${keep + 1}`;
    if (fs.existsSync(oldest)) fs.rmSync(oldest, { force: true });
  };
  const write = (level: LogLevel, message: string, source?: string) => {
    try {
      ensure();
      const line = `${new Date().toISOString()} ${level.toUpperCase().padEnd(5)} ${
        source ? `[${source}] ` : ''
      }${sanitizeLogText(message)}\n`;
      if (fs.existsSync(file) && fs.statSync(file).size + line.length > maxBytes) rotate();
      fs.appendFileSync(file, line, 'utf8');
    } catch {
      // Logging must never take the app down.
    }
  };
  return {
    file,
    log: (level, message, source) =>
      write(LEVELS.includes(level) ? level : 'info', message, source),
    debug: (m) => write('debug', m),
    info: (m) => write('info', m),
    warn: (m) => write('warn', m),
    error: (m) => write('error', m),
  };
}

/** Last `lines` lines of a log file, for diagnostics. */
export function tailFile(file: string, lines = 80): string {
  try {
    const text = fs.readFileSync(file, 'utf8');
    return text.split('\n').filter(Boolean).slice(-lines).join('\n');
  } catch {
    return '';
  }
}

export function defaultLogsDir(env: NodeJS.ProcessEnv, appData: string): string {
  if (env.SPECULATE_LOG_DIR) return env.SPECULATE_LOG_DIR;
  const base = env.LOCALAPPDATA && env.LOCALAPPDATA.length > 0 ? env.LOCALAPPDATA : appData;
  return path.join(base, 'Speculate', 'logs');
}
