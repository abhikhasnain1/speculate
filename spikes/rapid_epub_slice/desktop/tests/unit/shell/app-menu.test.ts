// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { APP_MENU, visibleEntries } from '../../../src/shell/appMenu';
import { stepZoom } from '../../../src/shell/prefs';
import { buildMenuTemplate, isMenuCommand, isSafeColor } from '../../../electron/menu';

describe('app menu entries', () => {
  it('a browser sees no desktop-only commands and every section keeps a heading', () => {
    const e = visibleEntries({ desktop: false, packaged: false });
    expect(e.some((x) => x.desktopOnly)).toBe(false);
    expect(e.filter((x) => x.heading).map((x) => x.heading)).toEqual(['File', 'View', 'Help']);
    expect(e[0]!.separatorBefore).toBeFalsy();
  });
  it('the desktop app adds Edit and Window; developer tools only in a source run', () => {
    const packaged = visibleEntries({ desktop: true, packaged: true });
    const source = visibleEntries({ desktop: true, packaged: false });
    expect(packaged.map((x) => x.heading).filter(Boolean)).toEqual([
      'File',
      'Edit',
      'View',
      'Window',
      'Help',
    ]);
    expect(packaged.some((x) => x.id === 'toggleDevTools')).toBe(false);
    expect(source.some((x) => x.id === 'toggleDevTools')).toBe(true);
  });
  it('Help lists the Wiki (F1) above Keyboard shortcuts', () => {
    const e = visibleEntries({ desktop: false, packaged: false }).map((x) => x.id);
    const help = e.slice(e.indexOf('nav.wiki'));
    expect(help.slice(0, 2)).toEqual(['nav.wiki', 'help.shortcuts']);
    expect(
      visibleEntries({ desktop: false, packaged: false }).find((x) => x.id === 'nav.wiki'),
    ).toMatchObject({
      heading: 'Help',
      commandId: 'nav.wiki',
    });
  });
  it('every native entry is a command the main process accepts', () => {
    for (const e of APP_MENU) if (e.native) expect(isMenuCommand(e.native)).toBe(true);
    expect(isMenuCommand('rm -rf')).toBe(false);
  });
});

describe('interface size steps', () => {
  it('steps up and down inside the allowed sizes and resets to 100%', () => {
    expect(stepZoom(1, 1)).toBe(1.1);
    expect(stepZoom(1.5, 1)).toBe(1.5);
    expect(stepZoom(0.9, -1)).toBe(0.9);
    expect(stepZoom(1.25, 0)).toBe(1);
  });
});

describe('native menu template (hidden, keeps the accelerators)', () => {
  const labels = (t: ReturnType<typeof buildMenuTemplate>) =>
    t.map((i) => (i.role as string | undefined) ?? i.label);
  it('has File, Edit, View and Window; no native zoom roles; dev tools only unpackaged', () => {
    const win = buildMenuTemplate({ packaged: true, mac: false });
    expect(labels(win)).toEqual(['File', 'editMenu', 'View', 'windowMenu']);
    const view = (t: typeof win) =>
      (t.find((i) => i.label === 'View')!.submenu as { role: string }[]).map((i) => i.role);
    expect(view(win)).toContain('reload');
    expect(view(win)).not.toContain('toggleDevTools');
    expect(view(win).some((r) => /zoom/i.test(r ?? ''))).toBe(false);
    expect(view(buildMenuTemplate({ packaged: false, mac: false }))).toContain('toggleDevTools');
  });
  it('accepts only plain colours for the window controls', () => {
    expect(isSafeColor('#1f1c19')).toBe(true);
    expect(isSafeColor('rgb(31, 28, 25)')).toBe(true);
    expect(isSafeColor('url(x)')).toBe(false);
    expect(isSafeColor(5)).toBe(false);
  });
});
