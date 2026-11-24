import './welcome.css';
import { Button, EmptyState, ErrorState, Icon, Skeleton } from '../../ui';
import type { IconName } from '../../ui';
import { navigate } from '../../app/router';
import { ScreenFrame, prefsStore, usePrefs } from '../../shell';
import { errorMessage } from '../../shell/errors';
import { KIND_LABEL, routeFor, useRecents, useRecordRecent } from '../../shell/api';
import { wikiPath } from '../wiki/articles';
import { SampleCard } from './SampleCard';
import { IMPORT_FORMATS } from './sample';

const KIND_ICON: Record<string, IconName> = {
  source: 'sources',
  collection: 'collections',
  db: 'databases',
  group: 'layers',
  text: 'texts',
  variant: 'texts',
  zine: 'zines',
  project: 'projects',
};

function FirstRun() {
  return (
    <div className="sp-welcome__hero" data-testid="welcome-first-run">
      <h1 className="t-hero">Speculate</h1>
      <p className="sp-welcome__lead t-18">
        Read across your library. Make poems and zines from it.
      </p>
      <div className="sp-welcome__choices">
        <SampleCard />
        <article className="sp-welcome__choice" aria-labelledby="w-own">
          <span className="sp-welcome__ownicon" aria-hidden="true">
            <Icon name="sources" size={40} />
          </span>
          <h2 id="w-own" className="t-title">
            Start with your own texts
          </h2>
          <p className="t-meta">{IMPORT_FORMATS}</p>
          <p className="sp-welcome__choicetext">Bring in books and writing you already have.</p>
          <div className="sp-welcome__choiceaction">
            <Button
              variant="primary"
              size="lg"
              icon="upload"
              onClick={() => navigate('/sources?import=1')}
              data-testid="welcome-import"
            >
              Import
            </Button>
          </div>
        </article>
      </div>
      <div className="sp-welcome__quiet">
        <Button variant="ghost" onClick={() => navigate(wikiPath('getting-started'))}>
          How it works
        </Button>
        {/* The intro stays until the user opens the sample, imports something or sends it away; it can always be brought back. */}
        <Button
          variant="ghost"
          onClick={() => prefsStore.set({ firstRun: false })}
          data-testid="welcome-dismiss"
        >
          Skip the intro
        </Button>
      </div>
    </div>
  );
}

function Returning() {
  const recents = useRecents(8);
  const record = useRecordRecent();
  return (
    <div className="sp-welcome__home" data-testid="welcome-returning">
      <h1 className="t-hero">Welcome back</h1>
      <section aria-labelledby="w-continue" className="sp-welcome__section">
        <h2 id="w-continue" className="t-title">
          Continue
        </h2>
        {recents.isPending ? (
          <div role="status" aria-label="Loading recent items" className="sp-welcome__loading">
            <Skeleton height={64} radius={12} />
            <Skeleton height={64} radius={12} />
            <Skeleton height={64} radius={12} />
            <span className="sp-sr-only">Loading…</span>
          </div>
        ) : recents.isError ? (
          <ErrorState
            compact
            title="Your recent items did not load"
            message={errorMessage(recents.error, 'The engine did not answer.')}
            retrying={recents.isFetching}
            onRetry={() => void recents.refetch()}
          />
        ) : recents.data && recents.data.length > 0 ? (
          <ul className="sp-welcome__cards">
            {recents.data.map((r) => (
              <li key={`${r.kind}:${r.id}`}>
                <button
                  type="button"
                  className="sp-welcome__card"
                  onClick={() => {
                    navigate(routeFor(r.kind, r.id, r.parent));
                    record.mutate({ kind: r.kind, id: r.id });
                  }}
                >
                  <span className="sp-welcome__thumb" aria-hidden="true">
                    <Icon name={KIND_ICON[r.kind] ?? 'file'} size={28} />
                  </span>
                  <span className="sp-welcome__cardname">{r.name}</span>
                  <span className="t-meta">{(KIND_LABEL[r.kind] ?? r.kind).replace(/s$/, '')}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState
            compact
            title="Nothing opened yet"
            description="Things you open show up here."
            illustration="tray"
            actions={
              <Button variant="primary" icon="upload" onClick={() => navigate('/sources?import=1')}>
                Import
              </Button>
            }
          />
        )}
      </section>
    </div>
  );
}

export function WelcomeScreen() {
  const firstRun = usePrefs((p) => p.firstRun);
  return (
    <ScreenFrame documentName="Welcome">
      <section data-testid="screen-welcome" aria-label="Welcome" className="sp-welcome">
        {firstRun ? <FirstRun /> : <Returning />}
      </section>
    </ScreenFrame>
  );
}
