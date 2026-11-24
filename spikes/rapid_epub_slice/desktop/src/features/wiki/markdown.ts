/**
 * A tiny, safe Markdown reader for the Wiki. It produces a plain data tree (never HTML), so the renderer builds React
 * elements and everything is escaped by React. Supported: `##`/`###` headings, paragraphs, flat `-` and `1.` lists,
 * pipe tables, fenced code, `>` notes, **bold**, *italic*, `code`, `[[Ctrl+K]]` key caps, `[text](/route)` links and
 * `![alt](images/name.png)` pictures (bundled files only, see `imageFile`). Anything else is plain text. Raw HTML is
 * not recognised: `<b>` stays the characters `<b>`.
 */
export type Inline =
  | { t: 'text'; v: string }
  | { t: 'code'; v: string }
  | { t: 'kbd'; v: string }
  | { t: 'strong'; c: Inline[] }
  | { t: 'em'; c: Inline[] }
  | { t: 'link'; href: string; c: Inline[] }
  /** A picture. `src` is only the text written in the article; `imageFile` decides whether it is bundled. */
  | { t: 'img'; alt: string; src: string };

export type Block =
  | { t: 'h'; level: 2 | 3; id: string; c: Inline[] }
  | { t: 'p'; c: Inline[] }
  | { t: 'ul' | 'ol'; items: Inline[][] }
  | { t: 'table'; head: Inline[][]; rows: Inline[][][] }
  | { t: 'code'; v: string }
  | { t: 'note'; c: Inline[] }
  /** A paragraph that holds only a picture: shown as a figure with its alt text as the caption. */
  | { t: 'fig'; alt: string; src: string };

export interface FrontMatter {
  title: string;
  section: string;
  order: number;
  summary: string;
  /** Set on generated articles (the shortcuts list). */
  generated?: string;
}

export function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'section'
  );
}

export function plainText(inlines: readonly Inline[]): string {
  return inlines
    .map((i) =>
      i.t === 'text' || i.t === 'code' || i.t === 'kbd'
        ? i.v
        : i.t === 'img'
          ? i.alt
          : plainText(i.c),
    )
    .join('');
}

export type LinkTarget =
  | { kind: 'app'; path: string; at?: string }
  | { kind: 'external'; href: string }
  | { kind: 'none' };

/** Where a link goes. Only in-app paths navigate; web addresses are shown as text, anything else is dropped. */
export function resolveLink(href: string): LinkTarget {
  const h = href.trim();
  if (/^https?:\/\//i.test(h)) return { kind: 'external', href: h };
  const path = h.startsWith('#/') ? h.slice(1) : h;
  if (!path.startsWith('/') || path.startsWith('//') || /[\s\\<>"]/.test(path))
    return { kind: 'none' };
  const hashAt = path.indexOf('#');
  if (hashAt >= 0) return { kind: 'app', path: path.slice(0, hashAt), at: path.slice(hashAt + 1) };
  return { kind: 'app', path };
}

/**
 * The file name a picture target may name: exactly `images/<name>.png` (.webp, .jpg or .gif), where the name is lower-case
 * letters, digits, dots, dashes and underscores, with no `..`. Anything else (a web address, a file path, a data URL,
 * a folder climb) gives null, and the renderer shows the alt text instead. Nothing is ever fetched from a target.
 */
export function imageFile(src: string): string | null {
  const m = /^images\/([a-z0-9][a-z0-9_.-]*\.(?:png|webp|jpg|gif))$/.exec(src.trim());
  return m && !m[1]!.includes('..') ? m[1]! : null;
}

export function parseFrontMatter(raw: string): { meta: FrontMatter; body: string } {
  const text = raw.replace(/\r\n?/g, '\n');
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  const fields: Record<string, string> = {};
  if (m) {
    for (const line of m[1]!.split('\n')) {
      const i = line.indexOf(':');
      if (i > 0) fields[line.slice(0, i).trim()] = line.slice(i + 1).trim();
    }
  }
  return {
    meta: {
      title: fields.title ?? '',
      section: fields.section ?? '',
      order: Number(fields.order ?? 0) || 0,
      summary: fields.summary ?? '',
      generated: fields.generated,
    },
    body: m ? text.slice(m[0].length) : text,
  };
}

// ---- inline ---------------------------------------------------------------------------------------------------

const SPECIALS = '\\`*[';

export function parseInline(src: string, allowLinks = true): Inline[] {
  const out: Inline[] = [];
  let buf = '';
  const flush = () => {
    if (buf) out.push({ t: 'text', v: buf });
    buf = '';
  };
  let i = 0;
  while (i < src.length) {
    const ch = src[i]!;
    if (ch === '\\' && i + 1 < src.length && SPECIALS.includes(src[i + 1]!)) {
      buf += src[i + 1];
      i += 2;
      continue;
    }
    if (ch === '`') {
      const end = src.indexOf('`', i + 1);
      if (end > i + 1) {
        flush();
        out.push({ t: 'code', v: src.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }
    if (ch === '!' && src[i + 1] === '[') {
      const close = src.indexOf('](', i + 2);
      const end = close > 0 ? src.indexOf(')', close + 2) : -1;
      if (close > i + 1 && end > close) {
        flush();
        out.push({
          t: 'img',
          alt: plainText(parseInline(src.slice(i + 2, close), false)),
          src: src.slice(close + 2, end).trim(),
        });
        i = end + 1;
        continue;
      }
    }
    if (ch === '[' && src[i + 1] === '[') {
      const end = src.indexOf(']]', i + 2);
      if (end > i + 2) {
        flush();
        out.push({ t: 'kbd', v: src.slice(i + 2, end).trim() });
        i = end + 2;
        continue;
      }
    }
    if (ch === '*' && src[i + 1] === '*') {
      const end = src.indexOf('**', i + 2);
      if (end > i + 2) {
        flush();
        out.push({ t: 'strong', c: parseInline(src.slice(i + 2, end), allowLinks) });
        i = end + 2;
        continue;
      }
    }
    if (ch === '*' && src[i + 1] !== ' ' && src[i + 1] !== '*') {
      const end = src.indexOf('*', i + 1);
      if (end > i + 1 && src[end - 1] !== ' ') {
        flush();
        out.push({ t: 'em', c: parseInline(src.slice(i + 1, end), allowLinks) });
        i = end + 1;
        continue;
      }
    }
    if (ch === '[' && allowLinks) {
      const close = src.indexOf('](', i + 1);
      const end = close > 0 ? src.indexOf(')', close + 2) : -1;
      if (close > i + 1 && end > close) {
        flush();
        out.push({
          t: 'link',
          href: src.slice(close + 2, end).trim(),
          c: parseInline(src.slice(i + 1, close), false),
        });
        i = end + 1;
        continue;
      }
    }
    buf += ch;
    i++;
  }
  flush();
  return out;
}

// ---- blocks ---------------------------------------------------------------------------------------------------

function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells: string[] = [];
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && s[i + 1] === '|') {
      cur += '|';
      i++;
    } else if (s[i] === '|') {
      cells.push(cur.trim());
      cur = '';
    } else cur += s[i];
  }
  cells.push(cur.trim());
  return cells;
}

const isTableSep = (l: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l);
const isBullet = (l: string) => /^\s{0,3}[-*]\s+/.test(l);
const isNumbered = (l: string) => /^\s{0,3}\d+[.)]\s+/.test(l);

export function parseBlocks(body: string): Block[] {
  const lines = body.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  const used = new Map<string, number>();
  const uniqueId = (text: string) => {
    const base = slugify(text);
    const n = used.get(base) ?? 0;
    used.set(base, n + 1);
    return n === 0 ? base : `${base}-${n + 1}`;
  };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.trim() === '') {
      i++;
      continue;
    }
    if (line.startsWith('```')) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.startsWith('```')) code.push(lines[i++]!);
      i++;
      blocks.push({ t: 'code', v: code.join('\n') });
      continue;
    }
    const h = /^(#{2,3})\s+(.+?)\s*#*\s*$/.exec(line);
    if (h) {
      const c = parseInline(h[2]!);
      blocks.push({ t: 'h', level: h[1]!.length as 2 | 3, id: uniqueId(plainText(c)), c });
      i++;
      continue;
    }
    if (line.startsWith('|') && i + 1 < lines.length && isTableSep(lines[i + 1]!)) {
      const head = splitRow(line).map((c) => parseInline(c));
      i += 2;
      const rows: Inline[][][] = [];
      while (i < lines.length && lines[i]!.trim().startsWith('|')) {
        rows.push(splitRow(lines[i]!).map((c) => parseInline(c)));
        i++;
      }
      blocks.push({ t: 'table', head, rows });
      continue;
    }
    if (isBullet(line) || isNumbered(line)) {
      const ordered = isNumbered(line);
      const items: string[] = [];
      while (i < lines.length && (ordered ? isNumbered(lines[i]!) : isBullet(lines[i]!))) {
        items.push(lines[i]!.replace(/^\s{0,3}(?:[-*]|\d+[.)])\s+/, ''));
        i++;
        while (i < lines.length && /^\s{2,}\S/.test(lines[i]!) && !isBullet(lines[i]!)) {
          items[items.length - 1] += ` ${lines[i]!.trim()}`;
          i++;
        }
      }
      blocks.push({ t: ordered ? 'ol' : 'ul', items: items.map((s) => parseInline(s)) });
      continue;
    }
    if (line.startsWith('>')) {
      const parts: string[] = [];
      while (i < lines.length && lines[i]!.startsWith('>'))
        parts.push(lines[i++]!.replace(/^>\s?/, ''));
      blocks.push({ t: 'note', c: parseInline(parts.join(' ')) });
      continue;
    }
    const para: string[] = [];
    while (
      i < lines.length &&
      lines[i]!.trim() !== '' &&
      !lines[i]!.startsWith('```') &&
      !/^#{2,3}\s/.test(lines[i]!) &&
      !isBullet(lines[i]!) &&
      !isNumbered(lines[i]!) &&
      !lines[i]!.startsWith('>') &&
      !lines[i]!.startsWith('|')
    )
      para.push(lines[i++]!.trim());
    if (para.length === 0) para.push(lines[i++]!.trim());
    const inl = parseInline(para.join(' '));
    const only = inl.length === 1 ? inl[0]! : undefined;
    blocks.push(
      only?.t === 'img' ? { t: 'fig', alt: only.alt, src: only.src } : { t: 'p', c: inl },
    );
  }
  return blocks;
}

/** Every link in a block list, for tests that check links resolve. */
export function collectLinks(blocks: readonly Block[]): string[] {
  const hrefs: string[] = [];
  const walk = (inl: readonly Inline[]) => {
    for (const x of inl) {
      if (x.t === 'link') hrefs.push(x.href);
      if (x.t === 'strong' || x.t === 'em' || x.t === 'link') walk(x.c);
    }
  };
  for (const b of blocks) {
    if (b.t === 'h' || b.t === 'p' || b.t === 'note') walk(b.c);
    else if (b.t === 'ul' || b.t === 'ol') b.items.forEach(walk);
    else if (b.t === 'table') [b.head, ...b.rows].forEach((r) => r.forEach(walk));
  }
  return hrefs;
}

/** Every picture target in a block list, for tests that check each one is a bundled file. */
export function collectImages(blocks: readonly Block[]): string[] {
  const srcs: string[] = [];
  const walk = (inl: readonly Inline[]) => {
    for (const x of inl) {
      if (x.t === 'img') srcs.push(x.src);
      if (x.t === 'strong' || x.t === 'em' || x.t === 'link') walk(x.c);
    }
  };
  for (const b of blocks) {
    if (b.t === 'fig') srcs.push(b.src);
    else if (b.t === 'h' || b.t === 'p' || b.t === 'note') walk(b.c);
    else if (b.t === 'ul' || b.t === 'ol') b.items.forEach(walk);
    else if (b.t === 'table') [b.head, ...b.rows].forEach((r) => r.forEach(walk));
  }
  return srcs;
}
