import '../ui/dom';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { CandidateStrip } from '../../../src/features/compose/ui/CandidateStrip';
import { TreatAsDialog } from '../../../src/features/compose/ui/TreatAsDialog';
import { readRenderContext } from '../../../src/features/compose/ui/useRenderContext';
import type { LastCycle } from '../../../src/features/compose/session/useComposeSession';

const forms = ['lantern', 'harbour', 'orchard', 'marsh', 'road'];
const cycleAt = (position: number, count: number, form: string): LastCycle =>
  ({
    start: 0,
    end: form.length,
    before: 'x',
    after: form,
    candidate: { position, count, form, original: 'x', pos: 'NOUN' },
    source: null,
    change: {} as LastCycle['change'],
    direction: 1,
    boundNow: false,
  }) as LastCycle;

describe('the candidate strip', () => {
  it('shows the server position and count, with the neighbours of the server form', () => {
    render(
      <CandidateStrip
        word="orchard"
        pos="NOUN"
        forms={forms}
        cycle={cycleAt(2, 9, 'orchard')}
        onStep={() => undefined}
      />,
    );
    expect(screen.getByText(/3 of 9 nouns/)).toBeTruthy();
    expect(screen.getByText('harbour')).toBeTruthy();
    expect(screen.getByText('marsh')).toBeTruthy();
  });

  it('finds the neighbours of an already swapped word without a cycle', () => {
    render(
      <CandidateStrip word="road" pos="NOUN" forms={forms} cycle={null} onStep={() => undefined} />,
    );
    expect(screen.getByText(/5 of 5 nouns/)).toBeTruthy();
    expect(screen.getByText('marsh')).toBeTruthy();
    expect(screen.getByText('lantern')).toBeTruthy(); // wraps round
  });

  it('says how many are available for a word that is not swapped yet', () => {
    render(
      <CandidateStrip word="tide" pos="NOUN" forms={forms} cycle={null} onStep={() => undefined} />,
    );
    expect(screen.getByText(/5 nouns available/)).toBeTruthy();
  });
});

describe('Treat as', () => {
  it('always offers Cancel, and the automatic tag only as a live option when there is an override', async () => {
    const onPick = vi.fn();
    const onOpenChange = vi.fn();
    const props = {
      open: true,
      word: 'light',
      current: 'VERB',
      automatic: 'NOUN',
      onOpenChange,
      onPick,
    };
    const { rerender } = render(<TreatAsDialog {...props} hasOverride />);
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /Use the automatic tag \(noun\)/ }));
    expect(onPick).toHaveBeenCalledWith(null);
    rerender(<TreatAsDialog {...props} hasOverride={false} />);
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: /Use the automatic tag/ }).getAttribute('aria-disabled'),
    ).toBe('true');
  });
});

describe('the render context', () => {
  it('reads the ground from the sheet token, in whichever theme is on screen', () => {
    const root = document.documentElement;
    root.style.setProperty('--sheet', '#ffffff');
    expect(readRenderContext()).toEqual({ ground: '#ffffff', blend: 'multiply' });
    root.style.setProperty('--sheet', '#222018');
    expect(readRenderContext()).toEqual({ ground: '#222018', blend: 'screen' });
    root.style.removeProperty('--sheet');
  });
});

describe('the passages panel when the group fails to load', () => {
  it('shows an error with Retry instead of a skeleton', async () => {
    const { PassagesPanel } = await import('../../../src/features/compose/ui/PassagesPanel');
    const { LIGHT_CONTEXT } = await import('../../../src/features/compose/effects/types');
    const { MARK_DEFAULTS, PASSAGE_DEFAULTS } =
      await import('../../../src/features/compose/effects/types');
    void MARK_DEFAULTS;
    const onRetry = vi.fn();
    render(
      <PassagesPanel
        group={undefined}
        loading={false}
        error
        onRetry={onRetry}
        lexicon={undefined}
        marks={[]}
        changes={[]}
        hover={null}
        effect={PASSAGE_DEFAULTS}
        context={LIGHT_CONTEXT}
        focus={null}
        onChooseGroup={() => undefined}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalled();
  });
});
