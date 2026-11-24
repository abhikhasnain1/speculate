// F20: a collection's row says how many texts it holds, in the line that is always visible.
import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CollectionsScreen } from '../../../src/features/collections/CollectionsScreen';
import { setup } from './harness';

let restore: () => void = () => undefined;
afterEach(() => restore());

describe('Collections rows', () => {
  it('show the member count at the start of the subtitle', async () => {
    const ctx = setup(<CollectionsScreen />);
    restore = ctx.restore;
    await screen.findByText('Weather and Water', { selector: '.sp-row__title' });
    for (const c of ctx.engine.collections) {
      const row = screen
        .getByText(c.name, { selector: '.sp-row__title' })
        .closest<HTMLElement>('[role=gridcell]')!;
      const sub = row.querySelector('.sp-row__sub')!.textContent ?? '';
      expect(sub.length).toBeGreaterThan(0);
      expect(sub).toMatch(/^(No texts yet|\d+ texts? · )/);
    }
  });
});
