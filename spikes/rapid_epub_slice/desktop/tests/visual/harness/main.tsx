import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { ICON_BUTTON_PX, ICON_NAMES, Icon, IconButton, applyTheme } from '../../../src/ui';
import type { IconButtonSize } from '../../../src/ui';

const KitPage = lazy(() => import('../../../src/kit/KitPage'));
const SIZES: IconButtonSize[] = ['sm', 'md', 'lg'];

/** Every icon in every icon-button size on a transparent ground, so alpha can be measured. */
function IconGrid() {
  return (
    <div
      id="icon-grid"
      style={{ padding: 8, display: 'grid', gap: 8, width: 'max-content', color: '#000' }}
    >
      {SIZES.map((size) => (
        <div key={size} style={{ display: 'flex', flexWrap: 'wrap', gap: 8, width: 1200 }}>
          {ICON_NAMES.map((name) => (
            <span
              key={name}
              style={{
                width: ICON_BUTTON_PX[size],
                height: ICON_BUTTON_PX[size],
                display: 'block',
              }}
            >
              <IconButton
                icon={name}
                label={name}
                size={size}
                data-icon-test={`${name}|${size}`}
                style={{ color: '#000', background: 'transparent' }}
              />
            </span>
          ))}
        </div>
      ))}
      {/* Control: the old Godot behaviour (icon pinned top-left). The test must see this one as off-centre. */}
      <button
        data-icon-test="__control|md"
        aria-label="control"
        style={{
          position: 'relative',
          width: 32,
          height: 32,
          padding: 0,
          border: 0,
          background: 'transparent',
          color: '#000',
        }}
      >
        <Icon name="settings" size={20} style={{ position: 'absolute', left: 0, top: 0 }} />
      </button>
    </div>
  );
}

const params = new URLSearchParams(location.search);
const theme = params.get('theme') === 'night' ? 'night' : 'light';
applyTheme(theme);
const view = location.hash.replace('#', '') || 'kit';
if (view === 'icons') {
  document.documentElement.style.background = 'transparent';
  document.body.style.background = 'transparent';
}

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    {view === 'icons' ? (
      <IconGrid />
    ) : (
      <Suspense fallback={null}>
        <KitPage />
      </Suspense>
    )}
  </StrictMode>,
);
