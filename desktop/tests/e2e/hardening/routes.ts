// Every route of the app with real ids from the in-page mock, for the hardening sweeps (layout, axe, names, shots).
import type { Page } from '@playwright/test';

export interface RouteCase {
  id: string;
  hash: string;
  /** Selector that exists once the screen has rendered its content. */
  ready: string;
  /** Print routes are not interactive screens: only axe runs on them. */
  print?: boolean;
}

export async function resolveRoutes(page: Page): Promise<RouteCase[]> {
  const ids = await page.evaluate(async () => {
    const j = async (u: string) => (await fetch(u)).json();
    const texts = (await j('/v2/texts')).texts as { id: string; title: string }[];
    const t = texts.find((x) => x.title.startsWith('Salt')) ?? texts[0]!;
    const d = (await j(`/v2/texts/${t.id}`)).text as { variants: { id: string; name: string }[] };
    const dbs = (await j('/v2/databases')).databases as { id: string; title: string }[];
    let zines = (await j('/v2/zines?v=2')).zines as { id: string }[];
    if (!zines?.length) {
      const r = await fetch('/v2/zines', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          title: 'Sweep zine',
          format: 'reader',
          page_size: 'A6',
          version: 2,
        }),
      });
      zines = [(await r.json()).zine];
    }
    return {
      text: t.id,
      variant: d.variants.find((v) => v.name === 'Rain pass')?.id ?? d.variants[0]?.id ?? '',
      db: (dbs.find((x) => x.title === 'Weather and Water') ?? dbs[0]!).id,
      zine: zines[0]!.id,
    };
  });
  return [
    { id: 'welcome', hash: '/', ready: '[data-testid^="welcome"]' },
    { id: 'sources', hash: '/sources', ready: '[data-testid="screen-sources"]' },
    { id: 'collections', hash: '/collections', ready: '[data-testid="screen-collections"]' },
    { id: 'databases', hash: '/databases', ready: '[data-testid="screen-databases"]' },
    { id: 'texts', hash: '/texts', ready: '[data-testid="screen-texts"]' },
    {
      id: 'compose',
      hash: `/compose/${ids.text}?variant=${ids.variant}`,
      ready: '[data-testid="compose-sheet"] .ProseMirror',
    },
    { id: 'compose-home', hash: '/compose', ready: '[data-testid="compose-home"]' },
    { id: 'groups', hash: '/groups', ready: '[data-testid="screen-groups"]' },
    { id: 'observe', hash: '/observe', ready: '[data-testid="observe-screen"]' },
    {
      id: 'observe-db',
      hash: `/observe/${ids.db}`,
      ready: '[data-testid="observe-screen"]',
    },
    {
      id: 'zines',
      hash: '/zines',
      ready: '[data-testid="screen-zines"], [data-testid="zines-library"]',
    },
    { id: 'zine', hash: `/zines/${ids.zine}`, ready: '.studio-page' },
    { id: 'projects', hash: '/projects', ready: '[data-testid="screen-projects"]' },
    { id: 'trash', hash: '/trash', ready: '[data-testid="screen-trash"]' },
    { id: 'settings', hash: '/settings', ready: '[data-testid="screen-settings"]' },
    { id: 'search', hash: '/search?q=salt', ready: '[data-testid="screen-search"]' },
    { id: 'print-zine', hash: `/print/zine/${ids.zine}`, ready: 'body', print: true },
  ];
}
