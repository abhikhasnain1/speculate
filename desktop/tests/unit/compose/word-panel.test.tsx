import '../ui/dom';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { WordPanel } from '../../../src/features/compose/ui/WordPanel';
import { ViewControls } from '../../../src/features/compose/ui/ViewControls';

const box = { left: 100, top: 200, right: 160, bottom: 228 };
const bounds = { left: 0, top: 80, right: 900, bottom: 600 };
const forms = ['lantern', 'harbour', 'orchard'];

function panel(over: Partial<React.ComponentProps<typeof WordPanel>> = {}) {
  const fns = {
    onStep: vi.fn(),
    onRevert: vi.fn(),
    onSource: vi.fn(),
    onTreat: vi.fn(),
    onBreak: vi.fn(),
  };
  render(
    <WordPanel
      anchor={box}
      bounds={bounds}
      word="harbour"
      pos="NOUN"
      forms={forms}
      cycle={null}
      original="tide"
      {...fns}
      {...over}
    />,
  );
  return fns;
}

describe('the word panel', () => {
  it('merges the strip and the menu: candidates, previous and next, revert, source, Treat as and a new page', async () => {
    const f = panel();
    const bar = screen.getByRole('toolbar', { name: 'Word options' });
    expect(bar.querySelector('[role="group"]')?.getAttribute('aria-label')).toBe(
      'Candidates for this word',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Next candidate' }));
    await userEvent.click(screen.getByRole('button', { name: 'Previous candidate' }));
    expect(f.onStep.mock.calls).toEqual([[1], [-1]]);
    await userEvent.click(screen.getByRole('button', { name: 'Revert word to “tide”' }));
    await userEvent.click(screen.getByRole('button', { name: 'Show source passage' }));
    await userEvent.click(screen.getByRole('button', { name: 'Treat as…' }));
    await userEvent.click(screen.getByRole('button', { name: 'Start a new page here' }));
    expect(f.onRevert).toHaveBeenCalledOnce();
    expect(f.onSource).toHaveBeenCalledOnce();
    expect(f.onTreat).toHaveBeenCalledOnce();
    expect(f.onBreak).toHaveBeenCalledOnce();
  });

  it('every action is an icon with a name for its tooltip; none is a text button', () => {
    panel();
    const buttons = screen.getAllByRole('button');
    expect(buttons.length).toBe(6);
    for (const b of buttons) {
      expect(b.getAttribute('aria-label')).toBeTruthy();
      expect(b.querySelector('svg')).toBeTruthy();
    }
  });

  it('revert and source wait for a swapped word, and say why', () => {
    const f = panel({ original: null });
    const revert = screen.getByRole('button', { name: 'Revert word' });
    expect(revert.getAttribute('aria-disabled')).toBe('true');
    revert.click();
    expect(f.onRevert).not.toHaveBeenCalled();
    expect(
      screen.getByRole('button', { name: 'Show source passage' }).getAttribute('aria-disabled'),
    ).toBe('true');
  });

  it('Treat as is unavailable on a swapped word, with the reason', () => {
    panel({ treatDisabledReason: 'A swapped word keeps the part of speech it was swapped as' });
    expect(screen.getByRole('button', { name: 'Treat as…' }).getAttribute('aria-disabled')).toBe(
      'true',
    );
  });

  it('steps out of the way while a dialog is open, and while the word is scrolled out of the sheet', () => {
    const { unmount } = render(
      <WordPanel
        anchor={box}
        bounds={bounds}
        word="harbour"
        pos="NOUN"
        forms={forms}
        cycle={null}
        original={null}
        hidden
        onStep={() => undefined}
        onRevert={() => undefined}
        onSource={() => undefined}
        onTreat={() => undefined}
        onBreak={() => undefined}
      />,
    );
    expect(screen.getByTestId('compose-word-panel').hidden).toBe(true);
    unmount();
    panel({ anchor: { left: 10, top: 20, right: 50, bottom: 40 } });
    expect(screen.getByTestId('compose-word-panel').hidden).toBe(true);
  });

  it('a click on the panel does not take focus from the sheet', () => {
    panel();
    const bar = screen.getByTestId('compose-word-panel');
    const ev = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    bar.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
  });
});

describe('the paper and zoom controls', () => {
  const base = {
    zoom: 1,
    onZoom: vi.fn(),
    onStep: vi.fn(),
    onFit: vi.fn(),
    paper: null,
    onPaper: vi.fn(),
  };
  it('types a percentage: Enter applies it, Escape and nonsense leave the zoom alone', async () => {
    const onZoom = vi.fn();
    render(<ViewControls {...base} onZoom={onZoom} />);
    const box = screen.getByRole('textbox', { name: 'Zoom percentage' }) as HTMLInputElement;
    expect(box.value).toBe('100%');
    await userEvent.clear(box);
    await userEvent.type(box, '250{Enter}');
    expect(onZoom).toHaveBeenLastCalledWith(2.5);
    await userEvent.clear(box);
    await userEvent.type(box, '9999{Enter}');
    expect(onZoom).toHaveBeenLastCalledWith(8);
    onZoom.mockClear();
    await userEvent.clear(box);
    await userEvent.type(box, 'abc{Enter}');
    expect(onZoom).not.toHaveBeenCalled();
    expect(box.value).toBe('100%');
  });
  it('has zoom buttons and Fit width, with the ends disabled', async () => {
    const onFit = vi.fn();
    const onStep = vi.fn();
    const { rerender } = render(<ViewControls {...base} onFit={onFit} onStep={onStep} />);
    await userEvent.click(screen.getByRole('button', { name: 'Fit width' }));
    await userEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    await userEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    expect(onFit).toHaveBeenCalledOnce();
    expect(onStep.mock.calls).toEqual([[1], [-1]]);
    rerender(<ViewControls {...base} zoom={8} />);
    expect(screen.getByRole('button', { name: 'Zoom in' }).getAttribute('aria-disabled')).toBe(
      'true',
    );
    rerender(<ViewControls {...base} zoom={0.25} />);
    expect(screen.getByRole('button', { name: 'Zoom out' }).getAttribute('aria-disabled')).toBe(
      'true',
    );
  });
  it('lists every paper with its size, and flips the orientation of the chosen one', async () => {
    const onPaper = vi.fn();
    render(
      <ViewControls {...base} onPaper={onPaper} paper={{ size: 'a5', orientation: 'portrait' }} />,
    );
    expect(screen.getByRole('combobox', { name: 'Paper size' }).textContent).toContain(
      'A5 · 148 × 210 mm',
    );
    await userEvent.click(screen.getByRole('button', { name: /Portrait/ }));
    expect(onPaper).toHaveBeenCalledWith({ size: 'a5', orientation: 'landscape' });
  });
  it('shows a landscape sheet with its sides swapped, and an older composition as Window width', () => {
    const { rerender } = render(
      <ViewControls {...base} paper={{ size: 'a4', orientation: 'landscape' }} />,
    );
    expect(screen.getByRole('combobox', { name: 'Paper size' }).textContent).toContain(
      'A4 · 297 × 210 mm',
    );
    rerender(<ViewControls {...base} paper={null} />);
    expect(screen.getByRole('combobox', { name: 'Paper size' }).textContent).toContain(
      'Window width',
    );
  });
});
