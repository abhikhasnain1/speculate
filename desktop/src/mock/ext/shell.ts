// Mock for the shell's search and recents endpoints (S2.5). State: engine.ext['shell'].
import type { MockEngine, MockResponse } from '../engine';
import type { ExtContext } from './index';

interface RecentRec {
  kind: string;
  id: string;
  name: string;
  opened_at: string;
  parent: Record<string, string> | null;
}
interface ShellExt {
  recents: RecentRec[];
}

function state(engine: MockEngine): ShellExt {
  const e = engine.ext as Record<string, ShellExt | undefined>;
  return (e['shell'] ??= { recents: [] });
}

interface Entity {
  kind: string;
  id: string;
  title: string;
  subtitle?: string;
  tags: string[];
  parent?: Record<string, string>;
}

function entities(engine: MockEngine): Entity[] {
  const out: Entity[] = [];
  for (const s of engine.sources)
    out.push({
      kind: 'source',
      id: s.id,
      title: s.title,
      subtitle: s.authors.join(', '),
      tags: s.tags,
    });
  for (const c of engine.collections)
    out.push({ kind: 'collection', id: c.id, title: c.name, tags: c.tags });
  for (const d of engine.databases)
    out.push({ kind: 'db', id: d.id, title: d.title, tags: d.tags });
  for (const t of engine.texts)
    out.push({
      kind: 'text',
      id: t.id,
      title: t.title,
      subtitle: t.authors.join(', '),
      tags: t.tags,
    });
  for (const g of engine.groups)
    out.push({
      kind: 'group',
      id: g.id,
      title: g.name,
      tags: [],
      parent: { kind: 'db', id: g.db_id, db_id: g.db_id },
    });
  for (const p of engine.projects)
    out.push({ kind: 'project', id: p.id, title: p.name, tags: p.tags });
  for (const z of engine.zines.zines ?? [])
    out.push({ kind: 'zine', id: z.id, title: z.title, tags: [] });
  return out;
}

export function handle(engine: MockEngine, ctx: ExtContext): MockResponse | null {
  if (ctx.seg[0] === 'search' && ctx.method === 'GET') {
    const q = (ctx.query['q'] ?? '').trim().toLowerCase();
    const kinds = (ctx.query['kinds'] ?? '').split(',').filter(Boolean);
    const results = entities(engine)
      .filter((e) => kinds.length === 0 || kinds.includes(e.kind))
      .map((e) => {
        const matched: string[] = [];
        if (e.title.toLowerCase().includes(q)) matched.push('title');
        if (e.subtitle?.toLowerCase().includes(q)) matched.push('author');
        if (e.tags.some((t) => t.toLowerCase().includes(q))) matched.push('tag');
        return { e, matched };
      })
      .filter((x) => q !== '' && x.matched.length > 0)
      .map(({ e, matched }) => ({
        kind: e.kind,
        id: e.id,
        title: e.title,
        subtitle: e.subtitle ?? null,
        matched,
        score: matched.includes('title') ? 100 : 50,
        snippet: null,
        parent: e.parent ?? null,
      }))
      .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
    return engine.ok({
      q: ctx.query['q'] ?? '',
      results,
      total: results.length,
      passages: [],
      semantic: { used: false },
    });
  }
  if (ctx.seg[0] === 'recents') {
    const st = state(engine);
    if (ctx.method === 'GET') {
      const limit = Number(ctx.query['limit'] ?? '20') || 20;
      return engine.ok({ recents: st.recents.slice(0, limit) });
    }
    if (ctx.method === 'POST') {
      const kind = String(ctx.body['kind'] ?? '');
      const id = String(ctx.body['id'] ?? '');
      const hit = entities(engine).find((e) => e.kind === kind && e.id === id);
      if (!hit) return engine.nf(kind || 'item', id);
      const rec = {
        kind,
        id,
        name: hit.title,
        opened_at: new Date().toISOString(),
        parent: hit.parent ?? null,
      };
      st.recents = [rec, ...st.recents.filter((r) => !(r.kind === kind && r.id === id))].slice(
        0,
        50,
      );
      return engine.ok({ recent: rec });
    }
    if (ctx.method === 'DELETE') {
      const n = st.recents.length;
      st.recents = [];
      return engine.ok({ cleared: n });
    }
  }
  return null;
}
