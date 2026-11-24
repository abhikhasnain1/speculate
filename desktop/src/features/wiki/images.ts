import { imageFile } from './markdown';

// Pictures for the articles are bundled with the app from ./images (nothing is fetched). An article may only name a
// file that is in this folder, as `images/<name>.png`; see `imageFile` in markdown.ts.
const files = import.meta.glob<string>('./images/*.{png,webp,jpg,gif}', {
  query: '?url',
  import: 'default',
  eager: true,
});

const byName = new Map<string, string>(
  Object.entries(files).map(([path, url]) => [path.slice('./images/'.length), url]),
);

/** The bundled URL for an article's picture target, or null when it is not a bundled picture. */
export function wikiImageUrl(src: string): string | null {
  const name = imageFile(src);
  return name ? (byName.get(name) ?? null) : null;
}

/** The names of the bundled pictures, for tests. */
export const BUNDLED_IMAGES: readonly string[] = [...byName.keys()];

/**
 * Whether a bundled picture is an animation: every `.gif`, and every `.webp` named `<name>-anim.webp`. The name is the
 * only signal (the tests check an animated WebP really carries the name), so the renderer never has to read the file.
 */
export function isAnimatedImage(name: string): boolean {
  return name.endsWith('.gif') || name.endsWith('-anim.webp');
}

/**
 * The size budget for the whole folder, in bytes. 60-90 stills at about 1600 px as lossy WebP run 100-250 KB each
 * (roughly 8-20 MB) and 15-25 short animations at about 960 px run 0.5-1 MB each (roughly 8-25 MB); 40 MB holds that
 * with room, and is about 11% of the ~360 MB installer.
 */
export const WIKI_IMAGES_BUDGET_BYTES = 40 * 1024 * 1024;
