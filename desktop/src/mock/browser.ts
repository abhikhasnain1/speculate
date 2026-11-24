// MSW service worker for a plain browser (dev:mock opened in Chrome). Electron's mock mode runs MSW in the main process.
import { setupWorker } from 'msw/browser';
import { createMock } from './handlers';

export async function startBrowserMock(): Promise<void> {
  // `?mockLayoutMs=3000` makes the similarity layout take that long, so tests can watch the "Arranging passages" status.
  const ms = Number(new URLSearchParams(window.location.search).get('mockLayoutMs'));
  // `?mockPoints=20000` gives every map that many synthetic points (performance checks).
  const points = Number(new URLSearchParams(window.location.search).get('mockPoints'));
  // `?mockOllama=off` starts with Ollama not running (the Ollama-off messages).
  const ollamaOff = new URLSearchParams(window.location.search).get('mockOllama') === 'off';
  // `?mockEmpty=1` starts with an empty library (a first run).
  const empty = new URLSearchParams(window.location.search).get('mockEmpty') === '1';
  const { handlers } = createMock({
    ...(empty ? { empty: true } : {}),
    ...(ollamaOff ? { ollamaOk: false } : {}),
    ...(Number.isFinite(ms) && ms > 0 ? { layoutMs: ms } : {}),
    ...(Number.isFinite(points) && points > 0 ? { mapPoints: Math.min(points, 50000) } : {}),
  });
  await setupWorker(...handlers).start({
    onUnhandledFrame: 'bypass',
    quiet: true,
    serviceWorker: { url: '/mockServiceWorker.js' },
  });
}
