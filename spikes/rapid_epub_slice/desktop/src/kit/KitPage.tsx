import { useEffect, useState } from 'react';
import '../ui';
import './kit.css';
import { IconButton, Segmented, ThemeScope, Toaster, applyMotion } from '../ui';
import { ModeContext } from './kit-parts';
import type { KitMode } from './kit-parts';
import { ColourSection, IconSection, TypeSection } from './foundations';
import {
  ButtonsSection,
  FeedbackSection,
  InputsSection,
  OverlaysSection,
  TagsSection,
} from './components';
import { LibrarySection, StudioSection } from './library-studio';

const NAV = [
  ['colour', 'Colour'],
  ['type', 'Type'],
  ['icons', 'Icons'],
  ['buttons', 'Buttons'],
  ['tags', 'Badges and tags'],
  ['inputs', 'Inputs'],
  ['overlays', 'Menus and overlays'],
  ['feedback', 'Feedback and layout'],
  ['library', 'The library'],
  ['studio', 'The studio'],
] as const;

/** The design-system gallery: every component, in both themes. Reached at `#/kit`. */
export default function KitPage() {
  const [mode, setMode] = useState<KitMode>('pair');
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    applyMotion(reduced);
    return () => applyMotion(false);
  }, [reduced]);

  const chrome = mode === 'night' ? 'night' : 'light';
  return (
    <ModeContext.Provider value={mode}>
      <ThemeScope theme={chrome} className="kit" data-testid="kit">
        <header className="kit-top">
          <div className="kit-top__brand">
            <span className="kit-mark" aria-hidden="true">
              <i />
              <i />
            </span>
            <span className="kit-top__name">Speculate</span>
            <span className="kit-top__kit">design kit</span>
          </div>
          <div className="kit-top__tools">
            <Segmented
              label="Theme view"
              size="sm"
              value={mode}
              onValueChange={setMode}
              options={[
                { value: 'pair', label: 'Both', icon: 'layers' },
                { value: 'light', label: 'Paper', icon: 'sun' },
                { value: 'night', label: 'Night', icon: 'moon' },
              ]}
            />
            <IconButton
              icon="sparkles"
              label={reduced ? 'Motion reduced. Turn motion on' : 'Reduce motion'}
              pressed={reduced}
              onClick={() => setReduced((r) => !r)}
            />
          </div>
        </header>

        <div className="kit-body">
          <nav className="kit-nav" aria-label="Kit sections">
            {NAV.map(([id, label], i) => (
              <a
                key={id}
                href={`#/kit`}
                onClick={(e) => (
                  e.preventDefault(),
                  document
                    .getElementById(id)
                    ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                )}
              >
                <span>{String(i + 1).padStart(2, '0')}</span>
                {label}
              </a>
            ))}
          </nav>

          <main className="kit-main">
            <section className="kit-hero" aria-labelledby="kit-hero-h">
              <i className="kit-op kit-op--pink" />
              <i className="kit-op kit-op--blue" />
              <i className="kit-op kit-op--yellow" />
              <p className="kit-eyebrow">Design system</p>
              <h1 id="kit-hero-h" className="t-hero kit-hero__title">
                Paper, ink,
                <br />
                one loud pink.
              </h1>
              <p className="kit-hero__lede">
                A paper-and-ink studio with risograph accents. Calm, dense chrome for the library;
                expressive colour where the work happens. Everything here is real: click it, tab
                through it, resize it.
              </p>
            </section>

            <ColourSection />
            <TypeSection />
            <IconSection />
            <ButtonsSection />
            <TagsSection />
            <InputsSection />
            <OverlaysSection />
            <FeedbackSection />
            <LibrarySection />
            <StudioSection />
            <footer className="kit-foot t-meta">
              Sentence case. One verb per action. Undo over confirm. Never colour alone.
            </footer>
          </main>
        </div>
        <Toaster />
      </ThemeScope>
    </ModeContext.Provider>
  );
}
