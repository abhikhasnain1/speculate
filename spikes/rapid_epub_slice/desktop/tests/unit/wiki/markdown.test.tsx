import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BlockView } from '../../../src/features/wiki/MarkdownView';
import { BUNDLED_IMAGES } from '../../../src/features/wiki/images';
import {
  collectImages,
  collectLinks,
  imageFile,
  parseBlocks,
  parseFrontMatter,
  parseInline,
  resolveLink,
  slugify,
} from '../../../src/features/wiki/markdown';

const view = (md: string) =>
  render(
    <div>
      {parseBlocks(md).map((b, i) => (
        <BlockView key={i} block={b} slug="x" />
      ))}
    </div>,
  );

describe('wiki markdown', () => {
  it('reads front matter', () => {
    const { meta, body } = parseFrontMatter(
      '---\ntitle: A\nsection: S\norder: 3\nsummary: hi\n---\nBody',
    );
    expect(meta).toMatchObject({ title: 'A', section: 'S', order: 3, summary: 'hi' });
    expect(body).toBe('Body');
  });

  it('parses headings with unique anchors, lists, tables and code', () => {
    const blocks = parseBlocks(
      '## One\n\ntext\n\n## One\n\n- a\n- b\n\n1. x\n2. y\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n```\ncode <b>\n```',
    );
    expect(blocks.filter((b) => b.t === 'h').map((b) => (b as { id: string }).id)).toEqual([
      'one',
      'one-2',
    ]);
    expect(blocks.map((b) => b.t)).toEqual(['h', 'p', 'h', 'ul', 'ol', 'table', 'code']);
    expect(slugify('Where it works!')).toBe('where-it-works');
  });

  it('parses inline marks', () => {
    expect(parseInline('a **b** *c* `d` [[Mod+K]]').map((n) => n.t)).toEqual([
      'text',
      'strong',
      'text',
      'em',
      'text',
      'code',
      'text',
      'kbd',
    ]);
    expect(parseInline('a * b * c')).toEqual([{ t: 'text', v: 'a * b * c' }]);
    expect(parseInline('\\*not em\\*')).toEqual([{ t: 'text', v: '*not em*' }]);
  });

  it('escapes HTML: markup in the source stays visible text', () => {
    const { container } = view(
      'Hello <script>alert(1)</script> <img src=x onerror=alert(1)> **<b>bold</b>**\n\n```\n<div>raw</div>\n```',
    );
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('pre div, p div, b')).toBeNull();
    expect(container.textContent).toContain('<script>alert(1)</script>');
    expect(container.textContent).toContain('<div>raw</div>');
  });

  it('turns app links into hash anchors and drops everything else', () => {
    view(
      '[Observe](/observe) [Article](/wiki/groups#saving) [Web](https://example.com) [Bad](javascript:alert(1)) [Proto](//evil.example)',
    );
    expect(screen.getByRole('link', { name: 'Observe' }).getAttribute('href')).toBe('#/observe');
    expect(screen.getByRole('link', { name: 'Article' }).getAttribute('href')).toBe(
      '#/wiki/groups?at=saving',
    );
    expect(screen.queryByRole('link', { name: 'Web' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Bad' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Proto' })).toBeNull();
    expect(screen.getByText('Web')).toBeTruthy();
  });

  it('resolves links', () => {
    expect(resolveLink('/wiki/x#y')).toEqual({ kind: 'app', path: '/wiki/x', at: 'y' });
    expect(resolveLink('#/observe')).toEqual({ kind: 'app', path: '/observe' });
    expect(resolveLink('http://a.b').kind).toBe('external');
    expect(resolveLink('javascript:x').kind).toBe('none');
    expect(collectLinks(parseBlocks('see [a](/x) and *[b](/y)*'))).toEqual(['/x', '/y']);
  });

  describe('pictures', () => {
    it('parses a lone picture as a figure and an inline one in place', () => {
      const [fig] = parseBlocks('![The map](images/map.png)');
      expect(fig).toEqual({ t: 'fig', alt: 'The map', src: 'images/map.png' });
      const [p] = parseBlocks('See ![dot](images/dot.png) here.');
      expect(p).toMatchObject({ t: 'p' });
      expect(collectImages([p!])).toEqual(['images/dot.png']);
      // a link is still a link, and a lone ! is just text
      expect(parseInline('wow! [a](/wiki/x)').map((n) => n.t)).toEqual(['text', 'link']);
    });

    it('accepts only images/<name>.png-style targets', () => {
      expect(imageFile('images/the-map_1.png')).toBe('the-map_1.png');
      expect(imageFile('images/a.webp')).toBe('a.webp');
      expect(imageFile('images/a-anim.webp')).toBe('a-anim.webp');
      expect(imageFile('images/a.gif')).toBe('a.gif');
      for (const bad of [
        'https://example.com/a.png',
        'http://example.com/images/a.png',
        '//example.com/a.png',
        'file:///C:/a.png',
        'C:\\a.png',
        'data:image/png;base64,AAAA',
        'javascript:alert(1)',
        '/images/a.png',
        'images/../a.png',
        'images/..png',
        'images/sub/a.png',
        'images/a.svg',
        'images/a.png?x=1',
        'images/A.png',
        '../images/a.png',
        '',
      ])
        expect(imageFile(bad), bad).toBeNull();
    });

    it('renders a bundled picture as a lazy image with its alt text as the caption', () => {
      const name = BUNDLED_IMAGES.find((n) => !n.endsWith('-anim.webp'))!;
      const { container } = view(`![Alt for the picture](images/${name})`);
      const img = container.querySelector('img')!;
      expect(img.getAttribute('alt')).toBe('Alt for the picture');
      expect(img.getAttribute('loading')).toBe('lazy');
      expect(img.getAttribute('src')).toBeTruthy();
      expect(img.getAttribute('src')).not.toMatch(/^https?:/);
      expect(container.querySelector('figcaption')?.textContent).toBe('Alt for the picture');
    });

    it('opens a picture full size on click and on Enter, closes on Escape and returns focus', async () => {
      const user = userEvent.setup();
      const name = BUNDLED_IMAGES.find((n) => n.endsWith('.png') || n.endsWith('.webp'))!;
      view(`![Alt for the picture](images/${name})`);
      const opener = screen.getByRole('button', { name: 'Open full size: Alt for the picture' });
      await user.click(opener);
      const dlg = await screen.findByRole('dialog');
      expect(
        within(dlg).getByRole('img', { name: 'Alt for the picture' }).getAttribute('src'),
      ).toBeTruthy();
      await user.keyboard('{Escape}');
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(document.activeElement).toBe(opener);
      await user.keyboard('{Enter}');
      expect(await screen.findByRole('dialog')).toBeTruthy();
    });

    it('shows a target that is not bundled as its alt text and loads nothing', () => {
      const { container } = view(
        [
          '![web picture](https://example.com/a.png)',
          '![data picture](data:image/png;base64,AAAA)',
          '![file picture](file:///C:/a.png)',
          '![missing picture](images/not-bundled.png)',
          'Inline ![inline web](https://example.com/b.png) too.',
        ].join('\n\n'),
      );
      expect(container.querySelectorAll('img')).toHaveLength(0);
      expect(container.innerHTML).not.toContain('example.com');
      expect(screen.getByText('web picture')).toBeTruthy();
      expect(screen.getByText('data picture')).toBeTruthy();
      expect(screen.getByText('file picture')).toBeTruthy();
      expect(screen.getByText('missing picture')).toBeTruthy();
      expect(container.textContent).toContain('Inline inline web too.');
    });
  });
});
