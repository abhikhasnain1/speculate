// Data folder, backup and restore, and licence notices (S9b). Mirrors engine/wisp_slice/v2/data.py and notices.py:
// GET /v2/data, POST /v2/data/backup, POST /v2/data/restore, GET /v2/notices, GET /v2/notices/:id.
// The mock never touches the disk: a "backup" is remembered by path so a later restore of the same path succeeds.
import type { MockEngine, MockResponse } from '../engine';
import type { ExtContext } from './index';

export const MOCK_DATA_FOLDER = 'C:/Users/mock/AppData/Local/Speculate/data-v2';
const LATEST_SCHEMA = 6;

interface Backup {
  created_at: string;
  schema_version: number;
  file_count: number;
}
interface State {
  backups: Map<string, Backup>;
  restores: number;
}

function state(engine: MockEngine): State {
  const ext = engine.ext as Record<string, unknown>;
  let s = ext['settingsData'] as State | undefined;
  if (!s) {
    s = { backups: new Map(), restores: 0 };
    ext['settingsData'] = s;
  }
  return s;
}

function zipPath(engine: MockEngine, value: unknown): string | MockResponse {
  if (typeof value !== 'string' || !/^(?:[A-Za-z]:[\\/]|[/])/.test(value) || !/\.zip$/i.test(value))
    return engine.err('invalid_path', 'Give the full path of a .zip file.', 400, null);
  return value;
}

export function handle(engine: MockEngine, ctx: ExtContext): MockResponse | null {
  const [head, second] = ctx.seg;
  if (head === 'notices' && ctx.method === 'GET') {
    if (second === undefined) return engine.ok({ available: false, components: [] });
    return engine.nf('notice', second);
  }
  if (head !== 'data') return null;
  const s = state(engine);
  if (ctx.seg.length === 1 && ctx.method === 'GET') {
    return engine.ok({
      path: MOCK_DATA_FOLDER,
      exists: true,
      schema_version: LATEST_SCHEMA,
      latest_schema_version: LATEST_SCHEMA,
      size_bytes: 1_048_576,
      file_count: 12,
      backup_version: 1,
    });
  }
  if (ctx.method !== 'POST') return null;
  if (second === 'backup') {
    const p = zipPath(engine, ctx.body['path']);
    if (typeof p !== 'string') return p;
    if (s.backups.has(p) && ctx.body['overwrite'] !== true)
      return engine.err('backup_exists', 'A file with that name already exists.', 409, { path: p });
    const rec: Backup = {
      created_at: new Date().toISOString(),
      schema_version: LATEST_SCHEMA,
      file_count: 12,
    };
    s.backups.set(p, rec);
    return engine.ok({ path: p, size_bytes: 1_048_576, ...rec });
  }
  if (second === 'restore') {
    const p = zipPath(engine, ctx.body['path']);
    if (typeof p !== 'string') return p;
    const rec = s.backups.get(p);
    if (!rec) return engine.nf('backup', p);
    const summary = {
      backup_path: p,
      backup_version: 1,
      schema_version: rec.schema_version,
      created_at: rec.created_at,
      file_count: rec.file_count,
      total_bytes: 1_048_576,
      needs_migration: rec.schema_version < LATEST_SCHEMA,
    };
    if (ctx.body['dry_run'] === true) return engine.ok({ ...summary, restored: false });
    if (ctx.body['confirm'] !== true)
      return engine.err(
        'restore_not_confirmed',
        'Restoring replaces the current library. Send confirm: true.',
        400,
        null,
      );
    s.restores += 1;
    return engine.ok({
      ...summary,
      restored: true,
      previous_path: `${MOCK_DATA_FOLDER}.before-restore-${s.restores}`,
      path: MOCK_DATA_FOLDER,
    });
  }
  return null;
}
