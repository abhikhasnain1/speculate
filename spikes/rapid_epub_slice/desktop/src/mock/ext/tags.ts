// Tag registry mock (S4): GET/POST /v2/tags, PATCH/DELETE /v2/tags/:name, POST /v2/tags/:name/restore.
// Mirrors engine/wisp_slice/v2/tags.py: names are unique ignoring case, rename onto another tag merges, delete is
// soft (restorable with its affected items), usage counts per kind. Items keep their own `tags` arrays in the core mock.
import type { MockEngine, MockResponse } from '../engine';
import type { ExtContext } from './index';

type Kind = 'source' | 'collection' | 'db' | 'text' | 'project';
const KINDS: Kind[] = ['source', 'collection', 'db', 'text', 'project'];
const COLOR = /^#[0-9a-fA-F]{6}$/;

interface Tagged {
  id: string;
  tags: string[];
}
interface TrashedTag {
  name: string;
  color: string | null;
  items: { kind: Kind; id: string }[];
  restored: boolean;
}
interface State {
  /** Registered names (display case) and their colour; lowercase key. */
  entries: Map<string, { name: string; color: string | null; created_at: string }>;
  trashed: TrashedTag[];
  seeded: boolean;
}

function state(engine: MockEngine): State {
  const ext = engine.ext as Record<string, unknown>;
  let s = ext['tags'] as State | undefined;
  if (!s) {
    s = { entries: new Map(), trashed: [], seeded: false };
    ext['tags'] = s;
  }
  return s;
}

function records(engine: MockEngine, kind: Kind): Tagged[] {
  const list: unknown =
    kind === 'source'
      ? engine.sources
      : kind === 'collection'
        ? engine.collections
        : kind === 'db'
          ? engine.databases
          : kind === 'text'
            ? engine.texts
            : engine.projects;
  return list as Tagged[];
}

/** Registers every tag already used by a record (once), so the registry starts consistent with the seed. */
function sync(engine: MockEngine): State {
  const s = state(engine);
  for (const kind of KINDS)
    for (const rec of records(engine, kind))
      for (const t of rec.tags) {
        const k = t.toLowerCase();
        if (!s.entries.has(k))
          s.entries.set(k, { name: t, color: null, created_at: engine.stamp() });
      }
  return s;
}

function view(engine: MockEngine, s: State, key: string) {
  const e = s.entries.get(key)!;
  const counts: Record<string, number> = {};
  let total = 0;
  for (const kind of KINDS) {
    const n = records(engine, kind).filter((r) =>
      r.tags.some((t) => t.toLowerCase() === key),
    ).length;
    counts[kind] = n;
    total += n;
  }
  return { name: e.name, color: e.color, created_at: e.created_at, counts, total };
}

function clean(name: unknown): string | null {
  if (typeof name !== 'string') return null;
  const n = name.split(/\s+/).filter(Boolean).join(' ');
  return n.length >= 1 && n.length <= 40 && !n.includes('/') ? n : null;
}

/** Replace (or with next=null remove) a tag on every record. Returns who changed. */
function rewrite(
  engine: MockEngine,
  old: string,
  next: string | null,
): { kind: Kind; id: string }[] {
  const out: { kind: Kind; id: string }[] = [];
  for (const kind of KINDS)
    for (const rec of records(engine, kind)) {
      if (!rec.tags.some((t) => t.toLowerCase() === old.toLowerCase())) continue;
      const seen = new Set<string>();
      const tags: string[] = [];
      for (const t of rec.tags) {
        const v = t.toLowerCase() === old.toLowerCase() ? next : t;
        if (v !== null && !seen.has(v.toLowerCase())) {
          seen.add(v.toLowerCase());
          tags.push(v);
        }
      }
      rec.tags.splice(0, rec.tags.length, ...tags);
      out.push({ kind, id: rec.id });
    }
  return out;
}

export function handle(engine: MockEngine, ctx: ExtContext): MockResponse | null {
  if (ctx.seg[0] !== 'tags') return null;
  const s = sync(engine);
  const { method, body } = ctx;
  const name =
    ctx.seg.length > 1
      ? decodeURIComponent(
          ctx.seg
            .slice(1)
            .filter((p) => p !== 'restore')
            .join('/'),
        )
      : '';
  const restore = ctx.seg[ctx.seg.length - 1] === 'restore' && ctx.seg.length > 2;

  if (ctx.seg.length === 1 && method === 'GET') {
    const tags = [...s.entries.keys()]
      .sort((a, b) => a.localeCompare(b))
      .map((k) => view(engine, s, k));
    return engine.ok({ tags });
  }
  if (ctx.seg.length === 1 && method === 'POST') {
    const n = clean(body['name']);
    if (n === null)
      return engine.err('invalid_tag_name', 'A tag name is 1–40 characters with no slash.', 422, {
        field: 'name',
      });
    const color = body['color'] ?? null;
    if (color !== null && (typeof color !== 'string' || !COLOR.test(color)))
      return engine.bad('color must be null or a #RRGGBB hex colour.', 'color');
    if (s.entries.has(n.toLowerCase()))
      return engine.err('tag_exists', 'A tag with that name already exists.', 409, { name: n });
    s.entries.set(n.toLowerCase(), {
      name: n,
      color: color ? String(color).toUpperCase() : null,
      created_at: engine.stamp(),
    });
    return engine.ok({ tag: view(engine, s, n.toLowerCase()) }, 201);
  }
  if (restore && method === 'POST') {
    const idx = [...s.trashed]
      .reverse()
      .findIndex((t) => !t.restored && t.name.toLowerCase() === name.toLowerCase());
    if (idx === -1)
      return engine.err(
        'tag_not_in_trash',
        'That tag was not deleted (or was already restored).',
        404,
        {
          name,
        },
      );
    const t = s.trashed[s.trashed.length - 1 - idx]!;
    const existing = s.entries.get(t.name.toLowerCase());
    const display = existing?.name ?? t.name;
    if (!existing)
      s.entries.set(t.name.toLowerCase(), {
        name: t.name,
        color: t.color,
        created_at: engine.stamp(),
      });
    const restored: { kind: Kind; id: string }[] = [];
    for (const item of t.items) {
      const rec = records(engine, item.kind).find((r) => r.id === item.id);
      if (!rec) continue;
      if (!rec.tags.some((x) => x.toLowerCase() === display.toLowerCase())) rec.tags.push(display);
      restored.push(item);
    }
    t.restored = true;
    return engine.ok({
      tag: view(engine, s, display.toLowerCase()),
      restored,
      restored_ids: restored.map((r) => r.id),
      merged: existing !== undefined,
    });
  }
  if (ctx.seg.length >= 2 && method === 'PATCH') {
    const e = s.entries.get(name.toLowerCase());
    if (!e) return engine.nf('tag', name);
    let merged = false;
    let affected: { kind: Kind; id: string }[] = [];
    if ('color' in body) {
      const c = body['color'];
      if (c !== null && (typeof c !== 'string' || !COLOR.test(c)))
        return engine.bad('color must be null or a #RRGGBB hex colour.', 'color');
      e.color = c === null ? null : String(c).toUpperCase();
    }
    let key = name.toLowerCase();
    if ('name' in body) {
      const next = clean(body['name']);
      if (next === null)
        return engine.err('invalid_tag_name', 'A tag name is 1–40 characters with no slash.', 422, {
          field: 'name',
        });
      if (next !== e.name) {
        const other = s.entries.get(next.toLowerCase());
        if (other && next.toLowerCase() !== key) {
          merged = true;
          affected = rewrite(engine, e.name, other.name);
          if (other.color === null && e.color !== null && !('color' in body)) other.color = e.color;
          s.entries.delete(key);
          key = next.toLowerCase();
        } else {
          affected = rewrite(engine, e.name, next);
          s.entries.delete(key);
          s.entries.set(next.toLowerCase(), { ...e, name: next });
          key = next.toLowerCase();
        }
      }
    }
    return engine.ok({ tag: view(engine, s, key), merged, affected });
  }
  if (ctx.seg.length >= 2 && method === 'DELETE') {
    const e = s.entries.get(name.toLowerCase());
    if (!e) return engine.nf('tag', name);
    const affected = rewrite(engine, e.name, null);
    s.trashed.push({ name: e.name, color: e.color, items: affected, restored: false });
    s.entries.delete(name.toLowerCase());
    return engine.ok({
      name: e.name,
      color: e.color,
      deleted: true,
      affected,
      affected_ids: affected.map((a) => a.id),
    });
  }
  return null;
}
