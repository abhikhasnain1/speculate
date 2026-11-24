import type { Page } from '@playwright/test';

export interface Seed {
  textId: string;
  variantId: string;
  groupId: string;
}

/** Ids from the mock's seed: "Salt on the Windowsill" with its "Rain pass" variant bound to the rain group. */
export async function seedIds(page: Page): Promise<Seed> {
  return page.evaluate(async () => {
    const j = async (u: string) => (await fetch(u)).json();
    const texts = (await j('/v2/texts')).texts as { id: string; title: string }[];
    const t = texts.find((x) => x.title.startsWith('Salt'))!;
    const d = (await j(`/v2/texts/${t.id}`)).text as {
      variants: { id: string; name: string; group_id: string }[];
    };
    const v = d.variants.find((x) => x.name === 'Rain pass')!;
    return { textId: t.id, variantId: v.id, groupId: v.group_id };
  });
}

export async function openCompose(page: Page, query = ''): Promise<Seed> {
  await page.goto('/#/texts');
  await page.waitForSelector('[data-testid="shell"], main, #root >> nth=0');
  await page.waitForTimeout(500);
  const ids = await seedIds(page);
  await page.goto(`/#/compose/${ids.textId}${query || `?variant=${ids.variantId}`}`);
  await page.waitForSelector('[data-testid="compose-sheet"] .ProseMirror');
  return ids;
}

export async function setTheme(page: Page, theme: 'light' | 'night'): Promise<void> {
  await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
  await page.waitForTimeout(450); // let colour transitions finish
}

/** Viewport centre of a word in the sheet's first paragraph that contains it. */
export async function wordPoint(page: Page, word: string): Promise<{ x: number; y: number }> {
  return page.evaluate((w) => {
    const walker = document.createTreeWalker(
      document.querySelector('.ProseMirror')!,
      NodeFilter.SHOW_TEXT,
    );
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const t = n as Text;
      const i = t.data.indexOf(w);
      if (i !== -1) {
        const r = document.createRange();
        r.setStart(t, i);
        r.setEnd(t, i + w.length);
        const b = r.getBoundingClientRect();
        return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
      }
    }
    throw new Error('word not found: ' + w);
  }, word);
}
