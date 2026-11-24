// Wiki e2e (mock mode, Vite dev server from playwright.config.ts): open it from the sidebar, search, follow an
// internal link, and check that the page has one scroll region and fits at 960 px.
import { expect, test } from '@playwright/test';

test('opens from the sidebar, searches, follows an internal link and uses F1', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/#/settings');
  await page.getByTestId('shell').waitFor();
  await page.getByRole('link', { name: 'Wiki' }).first().click();
  await expect(page.getByTestId('screen-wiki')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Getting started' })).toBeVisible();

  // search narrows the list to articles that mention the words
  await page.getByRole('searchbox', { name: 'Search the Wiki' }).fill('ollama');
  const list = page.getByRole('navigation', { name: 'Wiki articles' });
  await expect(list.getByRole('link', { name: 'Databases and embedding' })).toBeVisible();
  await expect(list.getByRole('link', { name: 'Zines' })).toHaveCount(0);
  await page.getByRole('searchbox', { name: 'Search the Wiki' }).fill('zzzzqqq');
  await expect(page.getByText('No article mentions that.')).toBeVisible();
  await page.getByRole('searchbox', { name: 'Search the Wiki' }).fill('');

  // an internal article link
  await page
    .getByRole('article')
    .getByRole('link', { name: 'Sources', exact: false })
    .first()
    .click();
  await expect(page).toHaveURL(/#\/wiki\/sources/);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Sources and importing' }),
  ).toBeVisible();

  // prev/next at the bottom
  await page.getByRole('link', { name: /Next/ }).click();
  await expect(page).toHaveURL(/#\/wiki\/collections/);

  // a link to a screen of the app navigates in the app
  await page.goto('/#/wiki/observe');
  await expect(page.getByRole('heading', { level: 1, name: 'Observe' })).toBeVisible();
  await page.goto('/#/wiki/troubleshooting');
  await page.getByRole('link', { name: 'Databases and embedding' }).last().click();
  await expect(page).toHaveURL(/#\/wiki\/databases/);

  // F1 opens the Wiki from anywhere
  await page.goto('/#/settings');
  await page.getByTestId('shell').waitFor();
  await page.keyboard.press('F1');
  await expect(page.getByTestId('screen-wiki')).toBeVisible();
});

test('a heading anchor scrolls to its section and is linkable', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.goto('/#/wiki/observe');
  await expect(page.getByTestId('screen-wiki')).toBeVisible();
  await page.getByRole('heading', { name: 'Compare' }).hover();
  await page.getByRole('heading', { name: 'Compare' }).getByRole('link').click();
  await expect(page).toHaveURL(/#\/wiki\/observe\?at=compare/);
  const top = await page.evaluate(
    () => document.getElementById('compare')!.getBoundingClientRect().top,
  );
  expect(top).toBeLessThan(300);
});

test('fits at 960 px with one scroll region', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 700 });
  await page.goto('/#/wiki/keyboard-shortcuts');
  await expect(page.getByTestId('screen-wiki')).toBeVisible();
  const r = await page.evaluate(() => {
    const wiki = document.querySelector('[data-testid="screen-wiki"]')!;
    // scroll regions around or inside the Wiki (the sidebar's own scroller is not part of it)
    const scrollers = Array.from(document.querySelectorAll<HTMLElement>('body *')).filter((el) => {
      if (!el.contains(wiki) && !wiki.contains(el)) return false;
      const s = getComputedStyle(el);
      return (
        (s.overflowY === 'auto' || s.overflowY === 'scroll') &&
        el.scrollHeight > el.clientHeight + 1 &&
        el.getBoundingClientRect().width > 0
      );
    });
    return {
      scrollers: scrollers.map((e) => e.className),
      pageOverflowX: document.documentElement.scrollWidth > window.innerWidth,
    };
  });
  expect(r.scrollers).toHaveLength(1);
  expect(r.pageOverflowX).toBe(false);
});

test('the article list stays inside its column and never overlaps the article at 960 px', async ({
  page,
}) => {
  await page.setViewportSize({ width: 960, height: 700 });
  await page.goto('/#/wiki/databases');
  await expect(page.getByTestId('screen-wiki')).toBeVisible();
  const r = await page.evaluate(() => {
    const nav = document.querySelector('.sp-wiki__nav')!.getBoundingClientRect();
    const article = document.querySelector('.sp-wiki__article')!.getBoundingClientRect();
    const inside = Array.from(document.querySelectorAll('.sp-wiki__nav input, .sp-wiki__nav a')).map(
      (el) => el.getBoundingClientRect().right,
    );
    return { navRight: nav.right, articleLeft: article.left, widest: Math.max(...inside) };
  });
  expect(r.widest).toBeLessThanOrEqual(r.navRight + 1);
  expect(r.widest).toBeLessThan(r.articleLeft);
});

test('pictures load lazily, keep their alt text and never overflow the article', async ({
  page,
}) => {
  for (const width of [960, 1280]) {
    await page.setViewportSize({ width, height: 700 });
    await page.goto('/#/wiki/passage-preview');
    await expect(page.getByTestId('screen-wiki')).toBeVisible();
    const img = page.getByRole('article').getByRole('img').first();
    await expect(img).toHaveAttribute('loading', 'lazy');
    await expect(img).toHaveAttribute('alt', /passage preview/i);
    await img.scrollIntoViewIfNeeded();
    await expect
      .poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0))
      .toBe(true);
    const fit = await page.evaluate(() => {
      const article = document.querySelector('article')!;
      const im = article.querySelector('img')!;
      return {
        imgRight: im.getBoundingClientRect().right,
        articleRight: article.getBoundingClientRect().right,
        pageOverflowX: document.documentElement.scrollWidth > window.innerWidth,
      };
    });
    expect(fit.imgRight).toBeLessThanOrEqual(fit.articleRight + 1);
    expect(fit.pageOverflowX).toBe(false);
  }
});

test('a picture opens full size from the keyboard, Escape closes it and focus returns', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1100, height: 720 });
  await page.goto('/#/wiki/observe');
  const opener = page.getByRole('button', { name: /^Open full size:/ }).first();
  await opener.scrollIntoViewIfNeeded();
  await opener.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const img = dialog.getByRole('img').first();
  await expect(img).toBeVisible();
  expect(await img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
});
