// R12 D5: "Add context" reads the style the composition really draws in (Compose base + frame layer) and only
// writes when a change is needed, so a Compose cite_sub is never overwritten and the Compose link is kept.
import { beforeEach, describe, expect, it } from 'vitest';
import { blankPage, newCompositionFrame } from '../../../src/features/zines/model';
import type { CompositionFrame, ZineV2 } from '../../../src/features/zines/model';
import { useDoc } from '../../../src/features/zines/store';
import { addContextFor, showsCitations } from '../../../src/features/zines/studio/ContextControls';

const variantWith = (style?: string) =>
  ({
    format: { block: { effects: style ? { marks: { style } } : {} } },
  }) as never;
const comp = (): CompositionFrame => ({
  ...newCompositionFrame({ x: 0.1, y: 0.1, w: 0.4, h: 0.5 }),
  id: 'c1',
  variant_id: 'v1',
});

function load(frame: CompositionFrame) {
  useDoc.getState().load({
    id: 'z',
    title: 't',
    description: '',
    format: 'reader',
    page_size: 'A6',
    custom_mm: null,
    revision: 0,
    version: 2,
    riso: { enabled: false, inks: [], paper: '#fff' },
    created_at: '',
    updated_at: '',
    page_count: 2,
    export_count: 0,
    finished_size_mm: { w_mm: 105, h_mm: 148 },
    pages: [{ ...blankPage('p0'), frames: [frame] }, blankPage('p1')],
  } as unknown as ZineV2);
}
const frameNow = () =>
  useDoc.getState().pages[0]!.frames.find((f) => f.id === 'c1') as CompositionFrame;

describe('addContextFor', () => {
  beforeEach(() => undefined);
  it('leaves a composition whose Compose style is cite_sub alone', () => {
    load(comp());
    expect(showsCitations(variantWith('cite_sub'), comp())).toBe(true);
    addContextFor(frameNow(), 'beside', variantWith('cite_sub'));
    expect(frameNow().effects).toEqual(comp().effects);
    expect(useDoc.getState().pages[0]!.frames.some((f) => f.type === 'comp_context')).toBe(true);
  });
  it('keeps a frame cite_sup as it is', () => {
    const c = { ...comp(), effects: { marks: { style: 'cite_sup' } } } as CompositionFrame;
    load(c);
    addContextFor(c, 'beside', variantWith('cite_sub'));
    expect(frameNow().effects).toEqual(c.effects);
  });
  it('turns citation numbers on when nothing draws them', () => {
    load(comp());
    addContextFor(comp(), 'beside', variantWith());
    expect((frameNow().effects.marks as { style?: string }).style).toBe('cite_sup');
  });
  it('selects the Context that is already on that page instead of stacking another', () => {
    const count = () =>
      useDoc
        .getState()
        .pages.flatMap((p) => p.frames)
        .filter((x) => x.type === 'comp_context').length;
    const c = comp();
    useDoc.getState().load({
      ...useDoc.getState().zine!,
      pages: [
        blankPage('p0'),
        { ...blankPage('p1'), frames: [c] },
        blankPage('p2'),
        blankPage('p3'),
      ],
    } as never);
    addContextFor(c, 'facing', variantWith());
    expect(count()).toBe(1);
    const first = useDoc.getState().pages[2]!.frames.find((x) => x.type === 'comp_context')!;
    useDoc.getState().select([], 1);
    addContextFor(c, 'facing', variantWith());
    expect(count()).toBe(1);
    expect(useDoc.getState().selection).toEqual([first.id]);
    expect(useDoc.getState().pageIndex).toBe(2);
    // beside is a different page, so it still adds
    addContextFor(c, 'beside', variantWith());
    expect(count()).toBe(2);
    addContextFor(c, 'beside', variantWith());
    expect(count()).toBe(2);
  });
});
