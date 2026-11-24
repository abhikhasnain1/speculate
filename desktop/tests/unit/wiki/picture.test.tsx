import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BlockView } from '../../../src/features/wiki/MarkdownView';
import { parseBlocks } from '../../../src/features/wiki/markdown';

// A stand-in for the bundled folder, so these tests do not depend on which pictures the articles ship.
vi.mock('../../../src/features/wiki/images', () => ({
  wikiImageUrl: (src: string) =>
    ({
      'images/still.webp': '/s.webp',
      'images/move-anim.webp': '/m.webp',
      'images/move.gif': '/m.gif',
    })[src] ?? null,
  isAnimatedImage: (n: string) => n.endsWith('.gif') || n.endsWith('-anim.webp'),
}));

const view = (md: string) =>
  render(
    <div>
      {parseBlocks(md).map((b, i) => (
        <BlockView key={i} block={b} slug="x" />
      ))}
    </div>,
  );

const setReduced = (on: boolean) => {
  window.matchMedia = ((q: string) => ({
    matches: on && q.includes('prefers-reduced-motion'),
    media: q,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    onchange: null,
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
};

afterEach(() => {
  delete (window as { matchMedia?: unknown }).matchMedia;
  document.documentElement.removeAttribute('data-motion');
});

describe('wiki pictures', () => {
  it('a still has no animation controls and opens full size, Escape returning focus', async () => {
    const user = userEvent.setup();
    view('![A still picture](images/still.webp)');
    expect(screen.queryByRole('button', { name: /animation/ })).toBeNull();
    const opener = screen.getByRole('button', { name: 'Open full size: A still picture' });
    await user.click(opener);
    expect(await screen.findByRole('dialog')).toBeTruthy();
    expect(screen.getAllByRole('img', { name: 'A still picture' }).length).toBeGreaterThan(0);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });

  it.each(['images/move-anim.webp', 'images/move.gif'])(
    '%s plays by default and can be paused',
    async (src) => {
      setReduced(false);
      const user = userEvent.setup();
      const { container } = view(`![A moving picture](${src})`);
      expect(container.querySelector('img')).not.toBeNull();
      await user.click(screen.getByRole('button', { name: 'Pause animation' }));
      expect(container.querySelector('img')).toBeNull();
      expect(container.querySelector('canvas[data-still]')).not.toBeNull();
      expect(screen.getByRole('button', { name: 'Play animation' })).toBeTruthy();
    },
  );

  it('shows the first frame with a Play control when reduced motion is on, then plays on request', async () => {
    setReduced(true);
    const user = userEvent.setup();
    const { container } = view('![A moving picture](images/move-anim.webp)');
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('canvas[data-still]')!.getAttribute('aria-label')).toBe(
      'A moving picture',
    );
    await user.click(screen.getByRole('button', { name: 'Play animation' }));
    expect(container.querySelector('img')).not.toBeNull();
  });

  it('honours the in-app reduced motion switch too', () => {
    document.documentElement.setAttribute('data-motion', 'reduced');
    const { container } = view('![A moving picture](images/move-anim.webp)');
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('canvas[data-still]')).not.toBeNull();
  });

  it('the viewer shows the same stopped state and offers Play', async () => {
    setReduced(true);
    const user = userEvent.setup();
    view('![A moving picture](images/move-anim.webp)');
    await user.click(screen.getByRole('button', { name: 'Open full size: A moving picture' }));
    const dlg = await screen.findByRole('dialog');
    expect(dlg.querySelector('img')).toBeNull();
    expect(dlg.querySelector('canvas[data-still]')).not.toBeNull();
    expect(dlg.textContent).toContain('Play animation');
  });
});
