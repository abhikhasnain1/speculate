import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';

// Forward uncaught renderer errors to the main-process log (Electron only).
window.addEventListener('error', (e) =>
  window.speculate?.log('error', `${e.message} (${e.filename}:${e.lineno})`),
);
window.addEventListener('unhandledrejection', (e) =>
  window.speculate?.log('error', `unhandled rejection: ${String(e.reason)}`),
);

async function boot(): Promise<void> {
  // Mock mode in a plain browser: MSW service worker. In Electron the main process runs the mock instead.
  if (import.meta.env.VITE_SPECULATE_MOCK === '1' && !window.speculate) {
    const { startBrowserMock } = await import('./mock/browser');
    await startBrowserMock();
  }
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void boot();
