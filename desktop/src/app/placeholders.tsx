import { useSources } from '../api/queries';
import { EmptyState } from '../ui';
import { ScreenFrame } from '../shell/ScreenFrame';

/** Shown for a route until its feature screen exists (`src/features/<area>/routes/<id>.tsx`). */
export function Placeholder({ id, title, note }: { id: string; title: string; note?: string }) {
  return (
    <ScreenFrame header={{ title }}>
      <section data-testid={`screen-${id}`} aria-label={title}>
        <EmptyState
          compact
          title={`${title} is on its way`}
          description={`Placeholder screen.${note ? ` ${note}` : ''}`}
          illustration="pages"
        />
      </section>
    </ScreenFrame>
  );
}

/** Proves the API wiring end to end: lists the source count through the typed client and TanStack Query. */
export function SourcesProbe() {
  const { data, error, isPending } = useSources();
  return (
    <ScreenFrame header={{ title: 'Sources' }}>
      <section data-testid="screen-sources" aria-label="Sources" style={{ padding: '0 24px' }}>
        {isPending ? <p>Loading...</p> : null}
        {error ? (
          <p role="alert" data-testid="sources-error">
            {error.message}
          </p>
        ) : null}
        {data ? (
          <>
            <p data-testid="source-count">{data.length}</p>
            <ul>
              {data.map((s) => (
                <li key={s.id}>{s.title}</li>
              ))}
            </ul>
          </>
        ) : null}
      </section>
    </ScreenFrame>
  );
}

export { EngineStatusBadge } from '../shell/EngineBanner';
