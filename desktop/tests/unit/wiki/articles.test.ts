import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ARTICLES,
  findArticle,
  neighbours,
  searchArticles,
  sections,
} from '../../../src/features/wiki/articles';
import { wikiCommands } from '../../../src/features/wiki/commands';
import {
  BUNDLED_IMAGES,
  WIKI_IMAGES_BUDGET_BYTES,
  isAnimatedImage,
} from '../../../src/features/wiki/images';
import {
  collectImages,
  collectLinks,
  imageFile,
  resolveLink,
} from '../../../src/features/wiki/markdown';
import { SHELL_SHORTCUTS, shortcutsMarkdown } from '../../../src/features/wiki/shortcutsArticle';
import { matchRoute } from '../../../src/app/routes';
import { SCREEN_SHORTCUTS } from '../../../src/shell/shortcutCatalog';

const dir = path.resolve(__dirname, '../../../src/features/wiki/articles');

describe('wiki articles', () => {
  it('bundles every Markdown file, each with a title, section and summary', () => {
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.md'));
    expect(ARTICLES.map((a) => a.slug).sort()).toEqual(
      files.map((f) => f.replace(/\.md$/, '')).sort(),
    );
    for (const a of ARTICLES) {
      expect(a.meta.title, a.slug).not.toBe('');
      expect(a.meta.section, a.slug).not.toBe('');
      expect(a.meta.summary, a.slug).not.toBe('');
      expect(a.blocks.length, a.slug).toBeGreaterThan(0);
    }
    expect(new Set(ARTICLES.map((a) => a.meta.title)).size).toBe(ARTICLES.length);
  });

  it('makes every article reachable: a route, a palette command, a list entry and a place in the reading order', () => {
    const commands = wikiCommands();
    const listed = sections().flatMap((s) => s.items.map((a) => a.slug));
    for (const a of ARTICLES) {
      expect(matchRoute(`/wiki/${a.slug}`)?.params.slug, a.slug).toBe(a.slug);
      expect(findArticle(a.slug)).toBe(a);
      expect(
        commands.some((c) => c.id === `wiki.${a.slug}`),
        a.slug,
      ).toBe(true);
      expect(listed).toContain(a.slug);
    }
    expect(matchRoute('/wiki')?.def.id).toBe('wiki');
    expect(commands[0]).toMatchObject({ id: 'nav.wiki', title: 'Open Wiki', shortcut: 'F1' });
    // walking "next" from the first article visits all of them
    let cur = ARTICLES[0]!;
    const seen = [cur.slug];
    while (neighbours(cur.slug).next) {
      cur = neighbours(cur.slug).next!;
      seen.push(cur.slug);
    }
    expect(seen).toEqual(ARTICLES.map((a) => a.slug));
  });

  it('only links to places that exist', () => {
    for (const a of ARTICLES) {
      for (const href of collectLinks(a.blocks)) {
        const t = resolveLink(href);
        if (t.kind === 'external') continue;
        expect(t.kind, `${a.slug}: ${href}`).toBe('app');
        if (t.kind !== 'app') continue;
        expect(matchRoute(t.path), `${a.slug}: ${href}`).not.toBeNull();
        const m = /^\/wiki\/([^/]+)$/.exec(t.path);
        if (m) {
          const target = findArticle(m[1]);
          expect(target, `${a.slug}: ${href}`).toBeDefined();
          if (t.at)
            expect(
              target!.blocks.some((b) => b.t === 'h' && b.id === t.at),
              `${a.slug}: ${href}`,
            ).toBe(true);
        }
      }
    }
  });

  it('uses only bundled pictures, each with alt text, and bundles nothing unused', () => {
    const imagesDir = path.resolve(__dirname, '../../../src/features/wiki/images');
    const onDisk = fs.readdirSync(imagesDir).filter((f) => /\.(png|webp|jpg|gif)$/.test(f));
    expect([...BUNDLED_IMAGES].sort()).toEqual(onDisk.sort());
    const used = new Set<string>();
    for (const a of ARTICLES) {
      for (const src of collectImages(a.blocks)) {
        const name = imageFile(src);
        expect(name, `${a.slug}: ${src}`).not.toBeNull();
        expect(BUNDLED_IMAGES, `${a.slug}: ${src}`).toContain(name);
        used.add(name!);
      }
      for (const b of a.blocks)
        if (b.t === 'fig') expect(b.alt.length, `${a.slug}: ${b.src}`).toBeGreaterThan(10);
    }
    expect([...used].sort()).toEqual([...BUNDLED_IMAGES].sort());
    const bytes = onDisk.reduce((n, f) => n + fs.statSync(path.join(imagesDir, f)).size, 0);
    // Budget: 40 MB for roughly 150-200 stills (~1600 px WebP) and 20-30 short animations; one file at most 3 MB.
    expect(WIKI_IMAGES_BUDGET_BYTES).toBe(40 * 1024 * 1024);
    expect(bytes).toBeLessThan(WIKI_IMAGES_BUDGET_BYTES);
    for (const f of onDisk)
      expect(fs.statSync(path.join(imagesDir, f)).size, f).toBeLessThan(3 * 1024 * 1024);
    expect(onDisk.length).toBeGreaterThanOrEqual(8);
    expect(onDisk.length).toBeLessThanOrEqual(240);
    // An animated WebP (it has an ANIM chunk) must be named -anim.webp so the renderer can offer Play/Pause for it.
    for (const f of onDisk.filter((n) => n.endsWith('.webp'))) {
      const head = fs.readFileSync(path.join(imagesDir, f)).subarray(0, 64).toString('latin1');
      expect(isAnimatedImage(f), f).toBe(head.includes('ANIM'));
    }
  });

  it('searches titles and text', () => {
    expect(searchArticles('').length).toBe(ARTICLES.length);
    expect(searchArticles('ollama').map((a) => a.slug)).toContain('databases');
    expect(searchArticles('Getting started')[0]?.slug).toBe('getting-started');
    expect(searchArticles('zzzzqqq')).toEqual([]);
  });

  it('generates the shortcuts article from the real tables', () => {
    const md = shortcutsMarkdown();
    for (const e of SCREEN_SHORTCUTS) expect(md).toContain(e.title.replace(/\|/g, '\\|'));
    expect(md).toContain('Go to Sources');
    const article = findArticle('keyboard-shortcuts')!;
    expect(article.haystack).toContain('toggle focus mode');
  });

  it('lists only shell shortcuts that Shell.tsx really registers', () => {
    const shell = fs.readFileSync(path.resolve(__dirname, '../../../src/shell/Shell.tsx'), 'utf8');
    for (const s of SHELL_SHORTCUTS) {
      if (s.shortcut === 'F1') continue; // registered by the Wiki's own command list
      expect(shell, s.shortcut).toContain(`shortcut: '${s.shortcut.replace(/\\/g, '\\\\')}'`);
    }
  });
});
