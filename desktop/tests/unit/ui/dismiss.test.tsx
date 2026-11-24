import './dom';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Dialog, Menu, Popover, Sheet, keepOpen } from '../../../src/ui';

const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 20))));

describe('dismissal policy', () => {
  it('keepOpen cancels the Radix event', () => {
    const e = new Event('x', { cancelable: true });
    keepOpen(e);
    expect(e.defaultPrevented).toBe(true);
  });

  it('a Dialog closes with Escape, and not with a click outside', async () => {
    const onOpenChange = vi.fn();
    render(
      <div>
        <button>behind</button>
        <Dialog open onOpenChange={onOpenChange} title="Edit">
          <input aria-label="Name" />
        </Dialog>
      </div>,
    );
    await screen.findByRole('dialog', { name: 'Edit' });
    await settle();
    await userEvent.click(document.querySelector('.sp-overlay')!);
    expect(onOpenChange).not.toHaveBeenCalled();
    await userEvent.keyboard('{Escape}');
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('a non-modal Sheet (the Effects drawer) leaves Escape to the canvas', async () => {
    const onOpenChange = vi.fn();
    render(
      <Sheet open onOpenChange={onOpenChange} title="Effects" modal={false}>
        body
      </Sheet>,
    );
    await screen.findByRole('dialog', { name: 'Effects' });
    await settle();
    await userEvent.keyboard('{Escape}');
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it.each([true])(
    'a Sheet (modal: %s) closes with Escape, and not with a click outside',
    async (modal) => {
      const onOpenChange = vi.fn();
      render(
        <div>
          <button>behind</button>
          <Sheet open onOpenChange={onOpenChange} title="Jobs" modal={modal}>
            body
          </Sheet>
        </div>,
      );
      await screen.findByRole('dialog', { name: 'Jobs' });
      await settle();
      fireEvent.pointerDown(document.body);
      expect(onOpenChange).not.toHaveBeenCalled();
      await userEvent.keyboard('{Escape}');
      expect(onOpenChange).toHaveBeenCalledWith(false);
    },
  );

  it.each(['Dialog', 'Sheet'])(
    'a dirty %s asks "Discard changes?" first; Keep editing leaves it open, Discard closes it',
    async (kind) => {
      const onOpenChange = vi.fn();
      const Surface = kind === 'Dialog' ? Dialog : Sheet;
      render(
        <Surface open onOpenChange={onOpenChange} title="Edit" dirty>
          <input aria-label="Name" />
        </Surface>,
      );
      await screen.findByRole('dialog', { name: 'Edit' });
      await settle();
      await userEvent.keyboard('{Escape}');
      expect(onOpenChange).not.toHaveBeenCalled();
      await screen.findByRole('dialog', { name: 'Discard changes?' });
      // Escape closes only the topmost layer: the question, not the surface
      await userEvent.keyboard('{Escape}');
      await settle();
      expect(screen.queryByRole('dialog', { name: 'Discard changes?' })).toBeNull();
      expect(onOpenChange).not.toHaveBeenCalled();
      await userEvent.keyboard('{Escape}');
      await userEvent.click(await screen.findByRole('button', { name: 'Discard' }));
      expect(onOpenChange).toHaveBeenCalledWith(false);
    },
  );

  it.each(['Dialog', 'Sheet'])('a busy %s ignores Escape', async (kind) => {
    const onOpenChange = vi.fn();
    const Surface = kind === 'Dialog' ? Dialog : Sheet;
    render(
      <Surface open onOpenChange={onOpenChange} title="Edit" dirty busy>
        body
      </Surface>,
    );
    await screen.findByRole('dialog', { name: 'Edit' });
    await settle();
    await userEvent.keyboard('{Escape}');
    await settle();
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: 'Discard changes?' })).toBeNull();
  });

  it('a Sheet that holds no unsaved work closes with Escape, but not with an outside click', async () => {
    const onOpenChange = vi.fn();
    render(
      <div>
        <button>behind</button>
        <Sheet open onOpenChange={onOpenChange} title="Jobs">
          <button>inside</button>
        </Sheet>
      </div>,
    );
    await screen.findByRole('dialog', { name: 'Jobs' });
    await settle();
    fireEvent.pointerDown(document.body);
    expect(onOpenChange).not.toHaveBeenCalled();
    screen.getByRole('button', { name: 'inside' }).focus();
    await userEvent.keyboard('{Escape}');
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('a Select-like popover inside a Dialog still closes with Escape without closing the Dialog', async () => {
    const onDialog = vi.fn();
    const onPop = vi.fn();
    render(
      <Dialog open onOpenChange={onDialog} title="Edit">
        <Popover trigger={<button>Pick</button>} open onOpenChange={onPop} label="Picker">
          inside
        </Popover>
      </Dialog>,
    );
    await screen.findByRole('dialog', { name: 'Edit' });
    await settle();
    await userEvent.keyboard('{Escape}');
    expect(onPop).toHaveBeenCalledWith(false);
    expect(onDialog).not.toHaveBeenCalled();
  });

  it('popovers and menus keep normal behaviour: Escape closes them', async () => {
    const onPop = vi.fn();
    render(
      <Popover trigger={<button>Pick</button>} open onOpenChange={onPop} label="Picker">
        inside
      </Popover>,
    );
    await settle();
    await userEvent.keyboard('{Escape}');
    expect(onPop).toHaveBeenCalledWith(false);

    render(
      <Menu actions={[{ id: 'a', label: 'Do it' }]} onAction={() => undefined}>
        <button>Open menu</button>
      </Menu>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Open menu' }));
    expect(await screen.findByRole('menuitem', { name: 'Do it' })).toBeTruthy();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('menuitem', { name: 'Do it' })).toBeNull();
  });
});
